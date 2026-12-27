// Runs the real app against a stand-in for PiFi that speaks its app protocol.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pending = new Map();
const events = [];
let dataDir, wss, child, ws, next = 1;

const request = (op, payload) => new Promise((resolve, reject) => {
    const id = String(next++);
    pending.set(id, { resolve, reject });
    const text = JSON.stringify({ v: 1, type: 'request', id, payload: { op, payload } });
    assert.ok(Buffer.byteLength(text) < 64 * 1024, 'a request must fit one message');
    ws.send(text);
});

// What web/api.js does, without the retries.
async function call(method, url, body, { id = randomUUID(), etag } = {}) {
    const text = body === undefined ? undefined : JSON.stringify(body);
    const payload = { id, method, url, etag };
    if (text && text.length > 40_000) {
        payload.parts = Math.ceil(text.length / 40_000);
        for (let i = 0; i < payload.parts; i++) await request('part', { id, i, data: text.slice(i * 40_000, (i + 1) * 40_000) });
    } else payload.body = text;
    const a = await request('call', payload);
    let all = a.data;
    for (let i = 1; i < a.pieces; i++) all += (await request('more', { id, i })).data;
    return { status: a.status, etag: a.etag, data: a.status === 304 ? undefined : JSON.parse(all) };
}
const ok = async (...args) => { const r = await call(...args); assert.equal(r.status, 200, JSON.stringify(r.data).slice(0, 200)); return r.data; };

const picture = (kb, type = 'jpeg') => `data:image/${type};base64,${randomBytes(kb * 768).toString('base64')}`;
const COMPANY = { name: 'Test Tiles', address: '1 Main St\nTown', phone: '555-0100', email: 'a@example.com', manager: 'Sam' };
const draftBody = (number, extra) => ({ page: 'wide', doc: { title: 'INVOICE', number, date: '2026-01-02' }, billTo: { label: 'BILL TO', text: 'Ann, "Quote"\nRoad 1' }, items: [{ title: 'Work', details: 'a\nb', amount: 100 }, { title: 'More', details: '', amount: 50.5 }], tax: { label: 'Sales Tax', rate: 6.625 }, design: { heading: 'DESIGN', fit: 'cover' }, plan: { heading: 'PLAN' }, scope: { heading: 'SCOPE', items: [{ icon: 'pump', text: 'x' }] }, ...extra });

before(async () => {
    dataDir = await mkdtemp(path.join(os.tmpdir(), 'invoices-'));
    // Data from an older local version: several companies in orgs.csv.
    await writeFile(path.join(dataDir, 'orgs.csv'), '\uFEFFid,name,tagline,address,phone,email,logo,created_at,updated_at\r\n1,Old,,A,1,,,2020,2020\r\n2,Newer,,B,2,,,2021,2021\r\n');
    wss = new WebSocketServer({ host: '127.0.0.1', port: 0, path: '/app' });
    await new Promise(r => wss.once('listening', r));
    const ready = new Promise(resolve => wss.on('connection', socket => {
        ws = socket;
        ws.on('message', raw => {
            const m = JSON.parse(raw);
            if (m.type === 'hello') ws.send(JSON.stringify({ v: 1, type: 'welcome', payload: { name: 'invoices' } }));
            else if (m.type === 'ready') resolve();
            else if (m.type === 'event') events.push(m.payload.name);
            else if (m.type === 'response') {
                assert.ok(raw.length < 64 * 1024 - 200, 'an answer must fit one message');
                const p = pending.get(m.id);
                if (m.error) p.reject(Object.assign(new Error(m.error.message), { code: m.error.code })); else p.resolve(m.payload);
            }
        });
    }));
    child = spawn(process.execPath, ['server/index.mjs'], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'], env: { PATH: process.env.PATH, PIFI_URL: `ws://127.0.0.1:${wss.address().port}/app`, PIFI_APP_NAME: 'invoices', PIFI_APP_TOKEN: 'a'.repeat(64), PIFI_DATA_DIR: dataDir } });
    await Promise.race([ready, new Promise((_, reject) => child.once('exit', c => reject(new Error(`exited ${c}`))))]);
});
after(async () => { child?.kill(); wss?.close(); await rm(dataDir, { recursive: true, force: true }); });

test('the most recent company of an older version is imported, then can be changed', async () => {
    assert.equal((await ok('GET', '/company')).name, 'Newer');
    assert.equal((await call('PUT', '/company', { name: '' })).status, 400);
    const logo = picture(300, 'png');
    const saved = await ok('PUT', '/company', { ...COMPANY, logo });
    assert.equal(saved.logo, logo);
    assert.match(saved.company.contact, /Manager: Sam$/);
});

test('draft, pictures, complete: every byte survives and no picture is sent twice', async () => {
    const id = randomUUID();
    const image = picture(900);
    const plan = picture(60, 'png');
    await ok('PUT', `/drafts/${id}`, draftBody('INV1', { design: { heading: 'D', fit: 'contain', image }, plan: { heading: 'P', image: plan } }));
    await ok('PUT', `/drafts/${id}`, draftBody('INV1')); // an autosave without the unchanged pictures
    const draft = await ok('GET', `/drafts/${id}`);
    assert.equal(draft.design.image, image);
    assert.equal(draft.billTo.text, 'Ann, "Quote"\nRoad 1');

    const saved = await ok('POST', '/invoices', { ...draftBody('INV1'), fromDraft: id });
    assert.equal(saved.id, id);
    assert.deepEqual([saved.total, saved.status, saved.client], [160.47, 'unpaid', 'Ann, "Quote"']);
    const full = await ok('GET', `/invoices/${id}`);
    assert.equal(full.design.image, image);
    assert.equal(full.plan.image, plan);
    assert.equal(full.company.name, 'Test Tiles');
    assert.ok(full.logo.length > 1000);
    assert.deepEqual(await ok('GET', '/drafts'), []);

    // A late autosave can't bring the draft back; Complete asked again doesn't make a second invoice.
    assert.equal((await call('PUT', `/drafts/${id}`, draftBody('INV1'))).status, 409);
    await ok('POST', '/invoices', { ...draftBody('INV1'), fromDraft: id });
    assert.equal((await ok('GET', '/invoices')).length, 1);
    assert.equal((await call('POST', '/invoices', draftBody(' inv1 '))).status, 400, 'numbers are unique');

    await ok('PUT', `/invoices/${id}`, draftBody('INV1', { design: { heading: 'D', image: null } }));
    const edited = await ok('GET', `/invoices/${id}`);
    assert.deepEqual([edited.design.image, edited.plan.image === plan], [null, true]);
    assert.ok(events.includes('changed'));
});

test('payments: partial, too much, full, remove; a repeated call is only recorded once', async () => {
    const { id } = await ok('POST', '/invoices', draftBody('INV2'));
    const again = randomUUID();
    const pay = { date: '2026-02-01', amount: 60.47 };
    await ok('POST', `/invoices/${id}/payments`, pay, { id: again });
    const repeat = await ok('POST', `/invoices/${id}/payments`, pay, { id: again });
    assert.deepEqual([repeat.status, repeat.paid, repeat.balance, repeat.payments.length], ['partial', 60.47, 100, 1]);
    assert.equal((await call('POST', `/invoices/${id}/payments`, { date: '2026-02-02', amount: 100.01 })).status, 400);
    assert.equal((await ok('POST', `/invoices/${id}/payments`, { date: '2026-02-02', amount: 100 })).status, 'paid');
    assert.equal((await ok('DELETE', `/invoices/${id}/payments/0`)).status, 'partial');
    await ok('PUT', `/invoices/${id}`, draftBody('INV2'));
    assert.equal((await ok('GET', `/invoices/${id}/payments`)).payments.length, 1, 'editing keeps payments');
    await ok('DELETE', `/invoices/${id}`);
    assert.equal((await call('GET', `/invoices/${id}`)).status, 404);
    assert.ok(!(await readdir(path.join(dataDir, 'images'))).some(n => n.includes(id)));
});

test('saved items, and the number for a new invoice uses the phone\'s date', async () => {
    const item = await ok('POST', '/items', { title: 'Tile', amount: '12.345' });
    assert.equal(item.amount, 12.35);
    await ok('PUT', `/items/${item.id}`, { title: 'Tile 2', amount: 3 });
    assert.equal((await ok('GET', '/items'))[0].title, 'Tile 2');
    await ok('DELETE', `/items/${item.id}`);
    assert.match((await ok('GET', '/invoices/next-number?today=2026-03-09')).number, /^INV030926-\d{4}$/);
});

test('an unchanged answer is not sent again; the same logo is not written again', async () => {
    const first = await call('GET', '/company');
    assert.equal((await call('GET', '/company', undefined, { etag: first.etag })).status, 304);
    const file = path.join(dataDir, 'images/company-logo.png');
    const { ino } = await stat(file);
    await ok('PUT', '/company', { ...COMPANY, phone: '555-0101', logo: first.data.logo });
    assert.equal((await stat(file)).ino, ino);
    assert.equal((await call('GET', '/company', undefined, { etag: first.etag })).status, 200);
});

test('bad input is refused', async () => {
    for (const id of ['..%2F..%2Fpaired', 'x']) assert.equal((await call('GET', `/invoices/${id}`)).status, 404);
    assert.equal((await call('PUT', '/drafts/..', draftBody('Z'))).status, 404);
    assert.equal((await call('GET', '/nope')).status, 404);
    await assert.rejects(request('call', { id: '../x' }), { code: 'BAD_REQUEST' });
    await assert.rejects(request('toString', {}), { code: 'NOT_FOUND' });
    const missing = await request('call', { id: randomUUID(), method: 'POST', url: '/items', parts: 2 });
    assert.equal(missing.status, 400);
    const text = await readFile(path.join(dataDir, 'company.csv'), 'utf8');
    assert.ok(text.startsWith('\uFEFF') && text.includes('Test Tiles'));
});
