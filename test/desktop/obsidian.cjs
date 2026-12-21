const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const { join } = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const { chromium } = require('playwright-core');

function ledger(amount = '1', cents = '100') {
  return `---
balance_cents: ${cents}
---
# Sample

## Transactions

| Date | Concept | Amount (€) |
| --- | --- | ---: |
| | Balance | <span class="ptb" data-f="=ROUND(SUM(C:C),2)">${amount}</span> |
| 2026-12-01 | Sample | ${amount} |

After table
`;
}

function install(folder, id, source) {
  const target = join(folder, 'plugins', id);
  fs.mkdirSync(target, { recursive: true });
  for (const name of ['main.js', 'manifest.json', 'styles.css']) {
    const file = join(source, name);
    fs.copyFileSync(file, join(target, name));
  }
  assert.equal(JSON.parse(fs.readFileSync(join(target, 'manifest.json'))).id, id);
}

const x = (...args) => execFileSync('xdotool', args, {
  encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'],
}).trim();

async function desktop(t, { build = 'dist/test-a', folder = 'Debts', reverse = false, data = ledger() } = {}) {
  assert.ok(process.getuid() !== 0);
  assert.ok(Object.values(os.networkInterfaces()).flat().every(i => i.internal),
    'Run scripts/desktop.sh to isolate the debugging port');
  const root = fs.mkdtempSync(join(os.tmpdir(), 'debt-desktop-'));
  const vault = join(root, 'Synthetic');
  const config = join(root, '.config/obsidian');
  const settings = join(vault, '.obsidian');
  const write = (file, obj) => fs.writeFileSync(file, JSON.stringify(obj));
  const plugins = ['powertables', 'debt-balances'];
  const sample = folder + '/Sample.md';
  fs.mkdirSync(config, { recursive: true });
  fs.mkdirSync(join(vault, folder), { recursive: true });
  fs.mkdirSync(settings);
  write(join(config, 'obsidian.json'), {
    vaults: { abdef01234567890: { path: vault, ts: Date.now(), open: true } }, disableGpu: true,
  });
  write(join(settings, 'app.json'), { livePreview: true, defaultViewMode: 'source' });
  write(join(settings, 'community-plugins.json'), reverse ? plugins.reverse() : plugins);
  install(settings, 'powertables', process.env.POWER_TABLES_DIR);
  install(settings, 'debt-balances', build);
  fs.writeFileSync(join(vault, sample), data);
  fs.writeFileSync(join(vault, 'Elsewhere.md'), '# Outside the ledger\n');

  const errors = [];
  let child;
  t.after(async () => {
    if (child && child.exitCode === null && !child.signalCode) {
      const exited = new Promise(resolve => child.once('exit', resolve));
      child.kill();
      await Promise.race([exited, wait(3000, null, { ref: false })]);
      if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL');
    }
    fs.rmSync(root, { force: true, recursive: true, maxRetries: 3 });
    assert.deepEqual(errors, [], 'renderer exceptions');
  });
  child = spawn(process.env.OBSIDIAN_BIN, ['--disable-gpu', '--remote-debugging-port=0',
    '--user-data-dir=' + config], {
    env: { ...process.env, HOME: root, XDG_CONFIG_HOME: join(root, '.config'),
      XDG_DATA_HOME: join(root, '.local/share'), XDG_CACHE_HOME: join(root, '.cache') },
  });
  child.stdout.resume();
  let diagnostics = '';
  let endpoint;
  child.stderr.on('data', data => {
    diagnostics = (diagnostics + data).slice(-4096);
    endpoint ??= diagnostics.match(/ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[\da-f-]+\s/)?.[0].trim();
  });
  for (let i = 0; i < 150 && !endpoint && child.exitCode === null; i++) await wait(100);
  assert.ok(endpoint, diagnostics);
  const browser = await chromium.connectOverCDP(endpoint);
  const context = browser.contexts()[0];
  const page = context.pages()[0] ?? await context.waitForEvent('page', { timeout: 10000 });
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(10000);
  const settingsWindow = context.waitForEvent('page', { timeout: 2500 }).catch(() => undefined);
  await page.getByText('Trust author and enable plugins', { exact: true }).click();
  await page.waitForFunction(ids => ids.every(id => window.app?.plugins?.getPlugin(id)), plugins);
  // Trust can open a Settings window. Close it so X11 focus belongs to the editor.
  await settingsWindow;
  for (const popup of context.pages()) if (popup !== page) await popup.close();
  await page.bringToFront();
  // Playwright's default focus emulation would mask real OS minimize events.
  const session = await context.newCDPSession(page);
  await session.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  const open = async path => {
    await page.evaluate(path => app.workspace.getLeaf().openFile(app.vault.getFileByPath(path)), path);
    await page.waitForFunction(path => app.workspace.activeLeaf.view.file?.path === path, path);
  };
  await open(sample);
  await page.bringToFront();
  await page.waitForFunction(() => document.hasFocus());
  const cell = (col = 2, row = 1) =>
    page.locator('.markdown-source-view:visible table tbody tr').nth(row).locator('td').nth(col);
  const enter = async (col = 2, row = 1) => {
    await cell(col, row).click();
    await cell(col, row).locator('[contenteditable=true]:focus').waitFor();
    await page.keyboard.press('End');
  };
  const state = () => page.evaluate(() => {
    const data = app.workspace.activeLeaf.view.editor.getValue();
    const cell = document.activeElement?.closest('td');
    return {
      col: cell?.cellIndex ?? -1, row: cell?.parentElement.sectionRowIndex ?? -1,
      text: cell ? document.activeElement.textContent : null,
      balance: data.match(/^balance_cents: (.*)$/m)?.[1],
      formula: data.match(/data-f="[^"]+">([^<]+)</)?.[1],
      focused: document.hasFocus(),
    };
  });
  const disk = (path = sample) => fs.readFileSync(join(vault, path), 'utf8');
  const exitTable = async () => {
    await page.locator('.markdown-source-view .cm-line').filter({ hasText: /^After table$/ }).first().click();
  };
  return { page, enter, state, exitTable, sample, disk, open, x, vault };
}

module.exports = { desktop, ledger };
