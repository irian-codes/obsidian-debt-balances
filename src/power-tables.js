// Power Tables 1.60.0 recomputes the entire formula row in recalcFile().
// Replacing even one row destroys Obsidian's nested Live Preview cell editor.
// Intercept only its automatic pass on a ledger. Never modify plugin files.
class PowerTables {
  constructor(app, isLedger, editing, request, onRows) {
    this.app = app;
    this.editing = editing;
    this.isLedger = isLedger;
    this.request = request;
    this.onRows = onRows;
    // One coalesced formula pass per file. A committed edit may bypass the
    // external timer (including our own save), but never a focused cell.
    this.passes = new Map();
  }

  attach() {
    const plugin = this.app.plugins.getPlugin('powertables');
    if (plugin === this.plugin) return;
    this.detach();
    if (typeof plugin?.recalcFile !== 'function' || typeof plugin.scheduleRecalc !== 'function') return;
    const original = plugin.recalcFile;
    const guarded = async (path, ...args) => {
      const file = this.app.vault.getFileByPath(path);
      if (this.plugin === plugin && this.isLedger(file)) {
        // An open-file pass can see new disk contents before the vault's modify
        // event. Hold all unconfirmed ledger passes, even with no timer yet.
        if (this.passes.get(file) !== 'committed') {
          this.passes.set(file, 'waiting');
          this.request(file);
          return;
        }
        if (this.editing(file)) return;
        this.passes.delete(file);
      }
      return original.call(plugin, path, ...args);
    };
    this.plugin = plugin;
    plugin.recalcFile = guarded;
    // Row commands bypass the cell input events. A completed local plan
    // distinguishes those edits from a file arriving through Sync.
    const runPlan = plugin.runPlan;
    const apply = async (target, ...args) => {
      const plan = await runPlan.call(plugin, target, ...args);
      if (this.plugin === plugin && target.editor &&
          plan?.edits?.some(e => e.kind === 'insert' || e.kind === 'delete')) {
        const file = this.app.vault.getFileByPath(target.path);
        if (this.isLedger(file)) this.onRows(file, target.editor);
      }
      return plan;
    };
    if (typeof runPlan === 'function') plugin.runPlan = apply;
    this.restore = () => {
      if (plugin.runPlan === apply) plugin.runPlan = runPlan;
      if (plugin.recalcFile === guarded) plugin.recalcFile = original;
    };
  }

  committed(file, reason) {
    if (!this.plugin || (reason !== 'local' && !this.passes.has(file))) return;
    this.passes.set(file, 'committed');
    this.release();
  }

  release() {
    for (const [file, state] of this.passes) {
      if (this.app.vault.getFileByPath(file.path) !== file) {
        this.passes.delete(file);
      } else if (state === 'committed' && !this.editing(file)) {
        this.plugin.scheduleRecalc(file.path, 0);
      }
    }
  }

  detach() {
    this.restore?.();
    this.restore = undefined;
    this.plugin = undefined;
    this.passes.clear();
  }
}

module.exports = { PowerTables };
