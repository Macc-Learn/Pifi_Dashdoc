// Talks to the app on the Pi. Api.get('/invoices') and friends work like the local version's HTTP
// calls; underneath, long bodies and answers travel in pieces (see server/transport.js).

let pifi;
let online = true;
const waiting = new Set();

export function useConnection(connection) {
    pifi = connection;
    pifi.onStatus(s => {
        online = s === 'online';
        if (!online) return;
        for (const go of waiting) go();
        waiting.clear();
        subscribe();
    });
}

// ---------- changes made on other phones ----------

let changedHook = () => {};
let off;
function subscribe() {
    if (off) off(); // a new connection has no subscription yet
    off = pifi.on('changed', () => changedHook());
}
export const onChanged = cb => { changedHook = cb || (() => {}); };

// ---------- progress line ----------

const pending = new Map(); // call id -> share done (0 to 1), or null while waiting for the Pi
let showTimer = null;
function progress(id, share) {
    if (share === undefined) pending.delete(id); else pending.set(id, share);
    const bar = document.getElementById('progress');
    if (!pending.size) { clearTimeout(showTimer); showTimer = null; bar.hidden = true; return; }
    if (bar.hidden && !showTimer) showTimer = setTimeout(() => { bar.hidden = !pending.size; }, 250);
    const known = [...pending.values()].filter(v => v !== null);
    bar.classList.toggle('waiting', !known.length);
    if (known.length) bar.firstElementChild.style.width = `${Math.round(Math.min(...known) * 100)}%`;
}

// ---------- calls ----------

const PIECE_BYTES = 52 * 1024;
const encoder = new TextEncoder();

function split(text) {
    const out = [];
    for (let at = 0; at < text.length;) {
        let size = 48 * 1024;
        while (encoder.encode(JSON.stringify(text.slice(at, at + size))).length > PIECE_BYTES) size >>= 1;
        out.push(text.slice(at, at + size));
        at += size;
    }
    return out;
}

const back = ms => new Promise(resolve => {
    const done = () => { clearTimeout(timer); waiting.delete(done); resolve(); };
    const timer = setTimeout(done, ms);
    waiting.add(done);
});

const RETRY = new Set(['DISCONNECTED', 'TIMEOUT', 'RATE_LIMITED', 'BUSY']);
const WORDS = {
    DISCONNECTED: 'Not connected to your Pi. Check the connection and try again.',
    TIMEOUT: 'Your Pi took too long to answer. Try again.',
    APP_NOT_RUNNING: 'Quick Invoice is not running on your Pi. Start it from the dashboard.'
};

// One message, repeated through short connection drops. That is safe: the Pi runs each call id once.
async function send(op, payload) {
    for (let attempt = 0; ; attempt++) {
        try {
            return await pifi.request(op, payload);
        } catch (err) {
            if (!RETRY.has(err.code) || attempt >= 4) throw Object.assign(new Error(WORDS[err.code] || err.message), { code: err.code });
            if (err.code === 'RATE_LIMITED' || err.code === 'BUSY' || online) await new Promise(r => setTimeout(r, 400 * (attempt + 1)));
            else await back(8000);
        }
    }
}

// Run `work(i)` for i = from..to-1, a few at a time.
async function several(from, to, work) {
    let next = from;
    await Promise.all(Array.from({ length: 6 }, async () => { while (next < to) await work(next++); }));
}

const newId = () => (crypto.randomUUID ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join(''));

const cache = new Map(); // url -> { etag, text }: big answers are only sent again when they changed

export const Api = {
    async request(method, url, body) {
        const id = newId();
        progress(id, null);
        try {
            const payload = { id, method, url };
            const text = body === undefined ? undefined : JSON.stringify(body);
            const parts = text && text.length > 8000 ? split(text) : null;
            if (parts && parts.length > 1) {
                let sent = 0;
                await several(0, parts.length, async i => {
                    await send('part', { id, i, data: parts[i] });
                    progress(id, ++sent / parts.length);
                });
                payload.parts = parts.length;
                progress(id, null);
            } else if (text !== undefined) payload.body = text;

            const known = method === 'GET' ? cache.get(url) : null;
            if (known) payload.etag = known.etag;
            const answer = await send('call', payload);
            let result = known && known.text;
            if (answer.status !== 304) {
                const pieces = [answer.data];
                let got = 1;
                await several(1, answer.pieces, async i => {
                    pieces[i] = (await send('more', { id, i })).data;
                    progress(id, ++got / answer.pieces);
                });
                result = pieces.join('');
                if (method === 'GET' && answer.status === 200) {
                    cache.delete(url);
                    cache.set(url, { etag: answer.etag, text: result });
                    if (cache.size > 6) cache.delete(cache.keys().next().value);
                }
            }
            const data = JSON.parse(result);
            if (answer.status >= 400) throw Object.assign(new Error((data && data.error) || 'Something went wrong on your Pi.'), { status: answer.status });
            return data;
        } finally {
            progress(id, undefined);
        }
    },
    get(url) { return Api.request('GET', url); },
    post(url, body) { return Api.request('POST', url, body ?? {}); },
    put(url, body) { return Api.request('PUT', url, body); },
    del(url) { return Api.request('DELETE', url); }
};
