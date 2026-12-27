// Browser test of Quick Invoice: the real shell in headless Chromium, a real signaling
// server, a real daemon and a real WebRTC connection, all on this machine.
//
//   PIFI_RUNTIME=../PiFi_Runtime npm run smoke:browser [screenshotDir]
//
// PIFI_RUNTIME is a PiFi_Runtime checkout after `npm ci && npm run build`.
// Needs Playwright with Chromium (not a project dependency).
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import { cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const runtime = path.resolve(process.env.PIFI_RUNTIME ?? path.join(root, '../PiFi_Runtime'));
const shots = path.resolve(process.argv[2] ?? path.join(root, 'dist/screens'));
const { Daemon, loadConfig } = await import(path.join(runtime, 'packages/runtime/dist/src/index.js'));
const { createSignalingServer, loadServerConfig, createLogger } = await import(path.join(runtime, 'packages/server/dist/src/server.js'));

const freePort = () => new Promise((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const serve = (dir, port) => new Promise((done) => {
  const server = http.createServer(async (req, res) => {
    let p = path.join(dir, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    try { if ((await stat(p)).isDirectory()) p = path.join(p, 'index.html'); const body = await readFile(p); res.writeHead(200, { 'content-type': TYPES[path.extname(p)] ?? 'application/octet-stream' }); res.end(body); } catch { res.writeHead(404); res.end(); }
  });
  server.listen(port, '127.0.0.1', () => done(server));
});
const step = (m) => console.log(`- ${m}`);
const check = (ok, what) => { if (!ok) throw new Error(what); };

const [sigPort, shellPort, pagePort] = await Promise.all([freePort(), freePort(), freePort()]);
await mkdir(path.join(runtime, '.tmp-tests'), { recursive: true });
await mkdir(shots, { recursive: true });
const work = await mkdtemp(path.join(runtime, '.tmp-tests', 'invoices-browser-'));
const home = path.join(work, 'home');
const signal = createSignalingServer(loadServerConfig({}, { host: '127.0.0.1', port: sigPort }), { log: createLogger('silent') });
const servers = [];
let daemon, browser, page;
try {
  await signal.listen();
  Object.assign(process.env, { VITE_SIGNAL_URL: `ws://127.0.0.1:${sigPort}/ws`, VITE_ICE_SERVERS: '[]', VITE_BASE: '/' });
  await build({ root: path.join(runtime, 'packages/shell'), logLevel: 'error', build: { outDir: path.join(work, 'shell'), emptyOutDir: true } });
  execFileSync(process.execPath, [path.join(root, 'web/build.mjs'), path.join(work, 'page')], { stdio: 'ignore' });
  servers.push(await serve(path.join(work, 'shell'), shellPort), await serve(path.join(work, 'page'), pagePort));

  for (const f of ['pifi.json', 'package.json', 'icon.svg', 'server']) await cp(path.join(root, f), path.join(home, 'registered-apps/invoices', f), { recursive: true });
  const manifestPath = path.join(home, 'registered-apps/invoices/pifi.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  await writeFile(manifestPath, JSON.stringify({ ...manifest, frontend: `http://127.0.0.1:${pagePort}/` }));
  if (process.env.SEED) await cp(process.env.SEED, path.join(home, 'app-data/invoices'), { recursive: true }); // try it with a copy of real data

  // Not dev mode for the app's sake would need https; dev only relaxes the front-end URL and the hash check.
  daemon = new Daemon({ config: loadConfig({ PIFI_HOME: home }, { dev: true, appPort: 0, controlPort: 0, logLevel: 'warn', signalUrl: `ws://127.0.0.1:${sigPort}/ws`, iceServers: [] }) });
  await daemon.start();
  for (let i = 0; i < 100 && daemon.signalingState().state !== 'online'; i++) await new Promise((r) => setTimeout(r, 50));

  browser = await chromium.launch({ args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] });
  const context = await browser.newContext({ ...devices['iPhone 13'], acceptDownloads: true });
  page = await context.newPage();
  page.setDefaultTimeout(12_000);
  const problems = [];
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push(String(e)));
  const shot = (name) => page.screenshot({ path: path.join(shots, `${name}.png`) });

  await page.goto(`http://127.0.0.1:${shellPort}/pair/#id=${daemon.identity.deviceId}&s=${daemon.pairing.create(300).secret}`);
  await page.getByRole('button', { name: 'Pair' }).click();
  await page.getByText('Online · Direct connection').waitFor({ timeout: 40_000 });
  await page.getByRole('button', { name: 'Stop' }).first().waitFor(); // autostart
  await shot('0-dashboard');
  await page.getByRole('link', { name: 'Open' }).first().click();
  await page.getByRole('button', { name: 'Open' }).click();
  const f = page.frameLocator('iframe.appframe');
  const btn = (name, exact = true) => f.getByRole('button', { name, exact });
  const toast = async (text) => { await f.locator('#toast.show', { hasText: text }).waitFor(); step(`message: ${text}`); };
  const wide = async (what) => check(await page.frames().find((x) => x.url().includes(`:${pagePort}`)).evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${what} scrolls sideways`);

  if (!process.env.SEED) {
    // First visit: set up the company, with a logo
    await f.getByRole('heading', { name: 'Set Company' }).waitFor();
    const png = await readFile(path.join(runtime, 'packages/shell/public/icon-192.png'));
    let chooser = page.waitForEvent('filechooser');
    await btn('Choose logo').click();
    await (await chooser).setFiles({ name: 'logo.png', mimeType: 'image/png', buffer: png });
    await f.getByLabel('Company name').fill('Harbor Tile Co');
    await f.getByLabel('Address').fill('12 Dock Street\nBayonne, NJ');
    await f.getByLabel('Phone number').fill('555-0142');
    await wide('Set Company');
    await shot('1-company');
    await btn('Save company').click();
    await f.getByText('No invoices saved yet.').waitFor();
    step('company set up, sent on to the invoices');

    // A saved item
    await f.getByRole('link', { name: 'Items' }).click();
    await btn('New item').click();
    await f.getByLabel('Item', { exact: true }).fill('Shower wall tiling');
    await f.getByLabel('Amount').fill('1850');
    await btn('Save item').click();
    await toast('Item saved.');

    // New invoice: form, saved item, picture, preview
    await f.getByRole('link', { name: 'Invoices', exact: true }).click();
    await f.getByRole('link', { name: '+ New' }).first().click();
    await f.getByText('Client and location').click();
    await f.getByLabel('Name and address').fill('Ana Ruiz\n7 Hill Rd');
    await f.getByText('Line items').click();
    await btn('Add saved item').click();
    await f.locator('[data-add]').click();
    await btn('Done').click();
    await f.getByText('Design image (top right)').click();
    chooser = page.waitForEvent('filechooser');
    await f.locator('[data-sec=design] button[data-act=pick]').click();
    // A photo of a few MB, so it has to travel in pieces
    const photo = Buffer.from(await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 2400; c.height = 1600; const x = c.getContext('2d'); const d = x.createImageData(2400, 1600); for (let i = 0; i < d.data.length; i++) d.data[i] = i % 4 === 3 ? 255 : (i / 9000 + Math.random() * 40) & 255; x.putImageData(d, 0, 0); return c.toDataURL('image/jpeg', 0.8).split(',')[1]; }), 'base64');
    await (await chooser).setFiles({ name: 'design.jpg', mimeType: 'image/jpeg', buffer: photo });
    await f.getByText('Draft saved automatically').waitFor();
    step(`draft saved with a ${(photo.length / 1e6).toFixed(1)} MB photo`);
    await wide('The form');
    await shot('2-form');

    // Leaving and coming back to the draft
    await f.getByRole('link', { name: 'All invoices' }).click();
    await f.locator('#draftRows', { hasText: 'Ana Ruiz' }).waitFor();
    await f.getByRole('link', { name: 'Continue' }).click();
    await btn('Preview').click();
    await f.locator('.it-desc', { hasText: 'Shower wall tiling' }).waitFor();
    await shot('3-preview');
    await btn('Complete').click();
    await f.getByText('Saved. Use Download PDF').waitFor();
    step('completed');
  } else {
    await f.getByRole('link', { name: 'Open' }).first().click();
  }

  // PDF
  await btn('Download PDF').waitFor();
  const saved = page.waitForEvent('download');
  await btn('Download PDF').click();
  const pdf = await saved;
  await pdf.saveAs(path.join(shots, 'invoice.pdf'));
  const bytes = await readFile(path.join(shots, 'invoice.pdf'));
  check(bytes.subarray(0, 5).toString() === '%PDF-' && /\.pdf$/.test(pdf.suggestedFilename()), 'not a PDF');
  step(`PDF ${pdf.suggestedFilename().replace(/\d/g, '0')}, ${(bytes.length / 1e6).toFixed(1)} MB`);
  await shot('4-view');
  await btn('Zoom in').click();
  await shot('5-zoomed');

  // Payments
  await btn('Payments').click();
  await f.locator('input[name=amount]').fill('500');
  await btn('Add payment').click();
  await toast('Payment of $500.00 recorded.');
  await shot('6-payments');
  await f.getByRole('button', { name: /^Pay full balance/ }).click();
  await f.getByText('Paid in full on').waitFor();
  await btn('Close').click();
  await f.locator('.paid-stamp').waitFor();
  const paid = page.waitForEvent('download');
  await btn('Download PDF').click();
  await (await paid).saveAs(path.join(shots, 'invoice-paid.pdf'));

  // List, then delete with the page's own question
  await f.getByRole('link', { name: 'All invoices' }).click();
  await f.locator('#rows .pill.paid').first().waitFor();
  await wide('The list');
  await shot('7-list');
  await page.setViewportSize({ width: 1280, height: 820 });
  await shot('8-list-wide');
  await f.getByRole('link', { name: 'Edit' }).first().click();
  await f.locator('.sheet .it-row').nth(1).waitFor();
  await shot('9-editor-wide');
  await f.getByLabel('Title').fill('ESTIMATE');
  await f.getByRole('link', { name: 'All invoices' }).click();
  await f.getByText('Leave without saving your changes').waitFor();
  await btn('Leave').click();
  await f.locator('#rows button[data-act=delete]').first().click();
  await f.locator('.ask').getByRole('button', { name: 'Delete' }).click();
  await toast('deleted.');
  check(problems.length === 0, `console errors:\n  ${problems.join('\n  ')}`);
  console.log(`INVOICE BROWSER TEST PASSED. Screenshots in ${shots}`);
} catch (err) {
  console.error('INVOICE BROWSER TEST FAILED:', err);
  await page?.screenshot({ path: path.join(shots, 'failure.png') }).catch(() => undefined);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await daemon?.stop();
  await signal.shutdown();
  for (const s of servers) s.close();
  await rm(work, { recursive: true, force: true });
}
