const { getFrontMatterInfo, Notice, Plugin, TFile } = require('obsidian');
const { Transaction } = require('@codemirror/state');
const { planBalance, updateBalance } = require('./frontmatter');
const { PowerTables } = require('./power-tables');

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

function updateEditor(editor, powerEnabled) {
  const current = editor.getValue();
  const { markdown, formula } = planBalance(current, getFrontMatterInfo);
  // Two independent ranges keep the table widget and the next input alive.
  // Never replace the intervening Markdown or the whole formula row.
  const changes = [propertyChange(current, markdown), powerEnabled && formula].filter(Boolean);
  if (!changes.length) return;
  editor.cm.dispatch({
    changes,
    annotations: Transaction.addToHistory.of(false),
  });
}

module.exports = class DebtBalances extends Plugin {
  onload() {
    this.active = true;
    this.pending = new Map();
    this.local = new Map();
    this.errors = new WeakMap();
    this.power = new PowerTables(this.app, isLedger, file => this.editing(file), file => {
      if (!this.pending.has(file)) this.schedule(file);
    }, (file, editor) => {
      const view = this.views().find(v => v.file === file && v.editor === editor);
      if (view && !this.editing(file)) this.commit(view, file);
    });

    const { workspace, vault } = this.app;
    for (const event of ['create', 'modify', 'rename']) {
      this.registerEvent(vault.on(event, file => this.schedule(file)));
    }
    this.registerEvent(vault.on('delete', file => this.cancel(file)));
    this.watch(document);
    this.registerEvent(workspace.on('window-open', (_, win) => this.watch(win.document)));
    this.registerEvent(workspace.on('file-open', () => this.settle()));
    this.registerEvent(workspace.on('editor-change', (_, info) => {
      if (isLedger(info?.file)) this.power.attach();
    }));
    workspace.onLayoutReady(() => {
      if (!this.active) return;
      this.power.attach();
      for (const file of vault.getMarkdownFiles()) {
        if (isLedger(file)) this.schedule(file, 'startup');
      }
    });
  }

  onunload() {
    this.active = false;
    this.power.detach();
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
    this.registerDomEvent(doc, 'focusin', event => {
      if (event.target.closest?.(CELL)) this.power.attach();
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
    this.power.release();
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
      this.schedule(file, 'local');
      return;
    }
    try {
      updateEditor(view.editor, Boolean(this.power.plugin));
      // A forced save before Obsidian processes the CM change can leave its
      // Properties panel stale. Flush the pending change, or use native autosave.
      const change = view.currentMode?.requestOnInternalDataChange;
      if (typeof change?.run === 'function') {
        change.run();
        void view.save().catch(error => this.report(file, error));
      } else {
        view.requestSave();
      }
      this.power.committed(file, 'local');
      this.errors.delete(file);
    } catch (error) {
      this.report(file, error);
    }
  }

  current(file) {
    return this.active && isLedger(file) && this.app.vault.getFileByPath(file.path) === file;
  }

  cancel(file) {
    clearTimeout(this.pending.get(file)?.timer);
    this.pending.delete(file);
  }

  // Vault events don't identify their author. Only local cell input takes
  // the immediate path. Collect all other changes independently per file.
  schedule(file, reason = 'external') {
    this.cancel(file);
    if (!this.current(file)) return;
    this.power.attach();
    const request = { reason };
    this.pending.set(file, request);
    request.timer = setTimeout(() => {
      void this.refresh(file, request).catch(error => this.report(file, error)).finally(() => {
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
    if (updateBalance(current, getFrontMatterInfo) !== current) {
      let applied = false;
      await this.app.vault.process(file, latest => {
        if (!ready()) return latest;
        applied = true;
        return updateBalance(latest, getFrontMatterInfo);
      });
      if (!applied) return;
    }
    if (this.current(file)) this.power.committed(file, request.reason);
    this.errors.delete(file);
  }

  report(file, error) {
    if (!this.current(file) || this.errors.get(file) === error.message) return;
    this.errors.set(file, error.message);
    new Notice(`Debt Balances: check ${file.basename}. ${error.message}`);
  }
};
