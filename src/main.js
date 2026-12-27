const { editorLivePreviewField, getFrontMatterInfo, Notice, Plugin, TFile } = require('obsidian');
const { Transaction } = require('@codemirror/state');
const { EditorView } = require('@codemirror/view');
const { planBalance } = require('./frontmatter');

const EXTERNAL_DELAY = 5000;
const CELL = '.cm-table-widget :is(td, th) [contenteditable=true]';

function isLedger(file) {
  return file instanceof TFile && file.parent?.path === LEDGER_FOLDER && file.extension === 'md' &&
    file.path !== 'Debts/Debts.md';
}

// Both strings have the exact same body. Edit only the changed YAML range so
// the newly focused cell survives and Undo still targets the user's own edit.
function propertyChange(current, next) {
  if (current === next) return;
  let from = 0;
  let to = current.length;
  let end = next.length;
  while (current[from] === next[from]) from++;
  while (to > from && end > from && current[to - 1] === next[end - 1]) {
    to--;
    end--;
  }
  return { from, to, insert: next.slice(from, end) };
}

function updateEditor(editor) {
  const current = editor.getValue();
  const { markdown, issue } = planBalance(current, getFrontMatterInfo);
  const changes = propertyChange(current, markdown);
  if (changes) {
    editor.cm.dispatch({
      changes,
      annotations: Transaction.addToHistory.of(false),
    });
  }
  return issue;
}

module.exports = class DebtBalances extends Plugin {
  onload() {
    this.active = true;
    this.pending = new Map();
    this.local = new Map();
    this.errors = new WeakMap();
    this.deferred = new Map();

    const { workspace, vault } = this.app;
    for (const event of ['create', 'modify', 'rename']) {
      this.registerEvent(vault.on(event, file => this.schedule(file)));
    }
    this.registerEvent(vault.on('delete', file => {
      this.cancel(file);
      this.deferred.delete(file);
    }));
    this.watch(document);
    this.registerEditorExtension(EditorView.updateListener.of(update => this.tableResized(update)));
    this.registerEvent(workspace.on('window-open', (_, win) => this.watch(win.document)));
    this.registerEvent(workspace.on('file-open', () => this.settle()));
    workspace.onLayoutReady(() => {
      if (!this.active) return;
      for (const file of vault.getMarkdownFiles()) {
        if (isLedger(file)) this.schedule(file, 'startup');
      }
    });
  }

  onunload() {
    this.active = false;
    this.deferred.clear();
    for (const file of this.pending.keys()) this.cancel(file);
    this.local.clear();
  }

  views() {
    return this.app.workspace.getLeavesOfType('markdown').map(leaf => leaf.view);
  }

  editing(file) {
    return isLedger(file) && this.views().some(view => {
      if (view.file !== file) return false;
      const target = view.containerEl.ownerDocument.activeElement;
      return target?.closest(CELL) && view.containerEl.contains(target);
    });
  }

  // Native row commands can move directly into a header without an input
  // event. Exclude document loads and ordinary typing (including long pauses).
  tableResized(update) {
    if (!update.docChanged || update.startState.doc.lines === update.state.doc.lines) return;
    if (!update.state.field(editorLivePreviewField, false)) return;
    if (update.transactions.some(t => t.isUserEvent('set') || t.annotation(Transaction.addToHistory) === false)) return;
    const cm = update.view;
    const doc = cm.dom.ownerDocument;
    const cell = doc.activeElement?.closest(CELL);
    // Deleting the entire table removes its focused cell in the same update.
    if (!cm.dom.contains(cell) && !update.transactions.some(t => t.annotation(Transaction.userEvent) === 'delete')) return;
    const view = this.views().find(v => v.editor?.cm === cm);
    const file = view?.file;
    if (!isLedger(file)) return;
    // CodeMirror does not allow nested dispatches during an update.
    queueMicrotask(() => {
      if (view.file === file && cm.state.doc === update.state.doc && !this.local.has(doc)) {
        this.commit(view, file);
      }
    });
  }

  watch(doc) {
    const record = event => {
      const cell = event.target.closest?.(CELL);
      if (!cell) return;
      const view = this.views().find(v => v.containerEl.contains(cell));
      if (!isLedger(view?.file)) return;
      this.local.set(doc, { view, file: view.file, cell });
    };
    for (const event of ['beforeinput', 'input', 'compositionend', 'paste', 'cut']) {
      this.registerDomEvent(doc, event, record, true);
    }
    this.registerDomEvent(doc, 'keydown', event => {
      if (event.key === 'Backspace' || event.key === 'Delete') record(event);
    }, true);
    this.registerDomEvent(doc, 'focusout', event => {
      // Wait until Tab/click has established the next active element.
      if (event.target.closest?.(CELL) || this.local.has(doc)) queueMicrotask(() => this.settle());
    }, true);
    const background = () => this.settle(doc);
    this.registerDomEvent(doc.defaultView, 'blur', background);
    this.registerDomEvent(doc.defaultView, 'pagehide', background);
    this.registerDomEvent(doc, 'visibilitychange', () => doc.hidden ? background() : this.settle());
    this.registerDomEvent(doc.defaultView, 'focus', () => this.settle());
  }

  settle(backgroundDoc) {
    if (!this.active) return;
    for (const [doc, { view, file, cell }] of this.local) {
      if (doc !== backgroundDoc && view.file === file && doc.activeElement === cell) continue;
      this.local.delete(doc);
      this.commit(view, file);
    }
    for (const [file, issue] of this.deferred) {
      if (!this.editing(file)) this.feedback(file, issue);
    }
    for (const [file, request] of this.pending) {
      if (request.waiting && !this.editing(file)) this.schedule(file, 'released');
    }
  }

  commit(view, file) {
    if (!this.current(file)) return;
    this.cancel(file);
    // During navigation Obsidian clears the buffer before replacing view.file.
    // It has already saved the ledger. Never write back the recycled editor.
    if (view.file !== file || view.getMode() !== 'source' || !view.editor.getValue()) {
      // Discard the previous cell's warning until we check the final saved row.
      this.deferred.delete(file);
      this.schedule(file, 'local');
      return;
    }
    try {
      const issue = updateEditor(view.editor);
      // A forced save before Obsidian processes the CM change can leave its
      // Properties panel stale. Flush the pending change, or use native autosave.
      const change = view.currentMode?.requestOnInternalDataChange;
      if (typeof change?.run === 'function') {
        change.run();
        void view.save().catch(error => this.feedback(file, error.message));
      } else {
        view.requestSave();
      }
      this.feedback(file, issue);
    } catch (error) {
      this.feedback(file, error.message);
    }
  }

  current(file) {
    return this.active && isLedger(file) && this.app.vault.getFileByPath(file.path) === file;
  }

  cancel(file) {
    clearTimeout(this.pending.get(file)?.timer);
    this.pending.delete(file);
  }

  // Vault events don't identify their author. Only local table edits take
  // the immediate path. Collect all other changes independently per file.
  schedule(file, reason = 'external') {
    this.cancel(file);
    if (!this.current(file)) return;
    const request = { reason };
    this.pending.set(file, request);
    request.timer = setTimeout(() => {
      void this.refresh(file, request).catch(error => this.feedback(file, error.message)).finally(() => {
        if (!request.waiting && this.pending.get(file) === request) this.pending.delete(file);
      });
    }, reason === 'external' ? EXTERNAL_DELAY : 0);
  }

  async refresh(file, request) {
    const ready = () => {
      if (this.pending.get(file) !== request || !this.current(file)) return false;
      request.waiting = this.editing(file);
      return !request.waiting;
    };
    if (!ready()) return;
    const current = await this.app.vault.read(file);
    if (!ready()) return;
    // Report the validated snapshot before writing. Our own modify event can
    // replace this request, losing the local notice after navigation.
    const report = ({ markdown, issue }) => {
      if (!issue || request.reason === 'local' || this.views().some(view => view.file === file)) {
        this.feedback(file, issue);
      }
      return markdown;
    };
    const plan = planBalance(current, getFrontMatterInfo);
    if (plan.markdown === current) return report(plan);
    await this.app.vault.process(file, latest => {
      if (!ready()) return latest;
      return report(planBalance(latest, getFrontMatterInfo));
    });
  }

  feedback(file, issue) {
    this.deferred.delete(file);
    if (!issue) {
      this.errors.delete(file);
      return;
    }
    if (!this.current(file) || this.errors.get(file) === issue) return;
    // Moving from Date to Concept to Amount makes a valid new row look
    // incomplete for a few cells. Only report what remains on table exit.
    if (this.editing(file)) {
      this.deferred.set(file, issue);
      return;
    }
    this.errors.set(file, issue);
    new Notice(`Debt Balances · ${file.basename} — ${issue}`);
  }
};
