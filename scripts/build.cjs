const { copyFileSync, readFileSync } = require('node:fs');
const { dirname, join } = require('node:path');
const { buildSync } = require('esbuild');

if (require('../manifest.json').version !== require('../package.json').version) {
  throw new Error('Keep the manifest and package versions in sync.');
}

const licensePath = join(dirname(require.resolve('yaml/package.json')), 'LICENSE');
const yamlLicense = readFileSync(licensePath, 'utf8').trimEnd();

// Each build watches exactly one directory, without recursing into subfolders.
for (const [target, folder] of [['test-a', 'Debts'], ['personal', 'Debts/Contacts']]) {
  const out = 'dist/' + target;
  buildSync({
    entryPoints: ['src/main.js'],
    outfile: out + '/main.js',
    bundle: true,
    platform: 'browser',
    format: 'cjs',
    target: 'es2022',
    external: ['obsidian', '@codemirror/state', '@codemirror/view'],
    define: { LEDGER_FOLDER: JSON.stringify(folder) },
    minify: true,
    // Obsidian Sync can distribute main.js without the accompanying license file.
    banner: { js: `/*! yaml\n${yamlLicense}\n*/` },
  });
  copyFileSync(licensePath, out + '/LICENSE-yaml');
  for (const name of ['manifest.json', 'styles.css']) {
    copyFileSync(name, out + '/' + name);
  }
}
