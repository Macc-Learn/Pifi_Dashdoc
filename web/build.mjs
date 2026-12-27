// Builds the page into one classic script plus static files.
//   node web/build.mjs [outDir]   (default: dist)
import { build } from 'vite';
import { copyFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(process.argv[2] ?? path.join(here, '../dist'));

await build({
  configFile: false,
  logLevel: 'warn',
  build: {
    outDir,
    emptyOutDir: true,
    target: 'es2022',
    lib: { entry: path.join(here, 'main.js'), name: 'invoicesApp', formats: ['iife'], fileName: () => 'invoices.js' },
    minify: true,
  },
});
for (const f of ['index.html', 'fonts.css', 'styles.css', 'sheet.css', 'pages.css', 'pifi.css']) await copyFile(path.join(here, f), path.join(outDir, f));
await copyFile(path.join(here, 'lib/jspdf.umd.min.js'), path.join(outDir, 'jspdf.umd.min.js'));
console.log(`page built into ${outDir}`);
