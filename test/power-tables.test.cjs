const assert = require('node:assert/strict');
const test = require('node:test');
const { PowerTables } = require('../src/power-tables');

function table() {
  const ledger = { path: 'Debts/Sample.md' };
  const writes = [];
  const requests = [];
  const timers = new Map();
  let active = false;
  const plugin = {
    recalcFile(path) { writes.push(path); },
    scheduleRecalc(path) { timers.set(path, () => this.recalcFile(path)); },
  };
  const app = {
    vault: { getFileByPath: path => path === ledger.path ? ledger : null },
    plugins: { getPlugin: () => plugin },
  };
  const guard = new PowerTables(app, file => file === ledger, () => active, file => requests.push(file));
  guard.attach();
  return {
    ledger, plugin, guard, writes, requests,
    focus(value) { active = value; },
    tick() {
      const queued = [...timers.values()];
      timers.clear();
      for (const run of queued) run();
    },
  };
}

test('a formula pass from file-open cannot get ahead of the first external modify event', () => {
  const { ledger, plugin, guard, writes, requests, tick } = table();
  plugin.scheduleRecalc(ledger.path);
  tick();
  assert.deepEqual(writes, []);
  assert.deepEqual(requests, [ledger]);
  guard.release();
  tick();
  assert.deepEqual(writes, []);
  guard.committed(ledger, 'external');
  tick();
  assert.deepEqual(writes, [ledger.path]);
});

test('refocusing before a queued formula pass runs holds it until the next exit', () => {
  const { ledger, guard, writes, focus, tick } = table();
  guard.committed(ledger, 'local');
  focus(true);
  tick();
  assert.deepEqual(writes, []);
  guard.committed(ledger, 'local');
  focus(false);
  guard.release();
  tick();
  guard.release();
  tick();
  assert.deepEqual(writes, [ledger.path]);
});

test('the adapter does not replace a later hook when unloading', async () => {
  const { ledger, guard, plugin, writes } = table();
  const previous = plugin.recalcFile;
  const later = path => previous(path);
  plugin.recalcFile = later;
  guard.detach();
  assert.equal(plugin.recalcFile, later);
  await plugin.recalcFile(ledger.path);
  assert.deepEqual(writes, [ledger.path]);
});
