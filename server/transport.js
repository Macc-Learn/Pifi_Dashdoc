// Carries API calls over PiFi requests. One PiFi message holds at most 64 KiB, but an invoice with
// its pictures is several MB, so long bodies and answers travel in pieces:
//
//   part  { id, i, data }                      a piece of a long body, before the call
//   call  { id, method, url, body | parts, etag? }   -> { status, pieces, data, etag }
//   more  { id, i }                            -> { data }  the other pieces of the answer
//
// `id` is made up by the page, once per call. If a connection drops and the page asks again with the
// same id, it gets the first answer instead of running twice: a payment can't be recorded double.

const { createHash } = require('crypto');

const PIECE_BYTES = 52 * 1024; // as JSON, leaving room for the envelope
const MAX_BODY = 25 * 1024 * 1024; // characters, as in the local version
const MAX_HELD = 60 * 1024 * 1024;
const KEEP_MS = 3 * 60 * 1000;

function split(text) {
    const out = [];
    for (let at = 0; at < text.length || !out.length;) {
        let size = 48 * 1024;
        while (Buffer.byteLength(JSON.stringify(text.slice(at, at + size))) > PIECE_BYTES) size >>= 1;
        out.push(text.slice(at, at + size));
        at += size;
    }
    return out;
}

const fail = (code, message) => Object.assign(new Error(message), { code });

function createTransport(handle, { now = Date.now } = {}) {
    const calls = new Map(); // id -> { parts, size, answer, at }

    const held = () => [...calls.values()].reduce((sum, c) => sum + c.size, 0);

    function get(id) {
        if (typeof id !== 'string' || !/^[\w-]{8,64}$/.test(id)) throw fail('BAD_REQUEST', 'Bad call id.');
        for (const [key, c] of calls) if (now() - c.at > KEEP_MS && !c.running) calls.delete(key);
        let call = calls.get(id);
        if (!call) calls.set(id, call = { parts: [], size: 0, at: now() });
        call.at = now();
        return call;
    }

    function part({ id, i, data }) {
        const call = get(id);
        if (!Number.isInteger(i) || i < 0 || i > 2000 || typeof data !== 'string') throw fail('BAD_REQUEST', 'Bad piece.');
        if (call.answer) return {};
        call.size += data.length - (call.parts[i] || '').length;
        if (call.size > MAX_BODY || held() > MAX_HELD) {
            calls.delete(id);
            throw fail('TOO_LARGE', 'This invoice is too large to save. Try smaller images.');
        }
        call.parts[i] = data;
        return {};
    }

    async function run(call, { method, url, body, parts }) {
        call.running = true;
        try {
            let text = body;
            if (parts) {
                for (let i = 0; i < parts; i++) if (call.parts[i] === undefined) return { status: 400, pieces: split('{"error":"Part of the data did not arrive. Try again."}') };
                text = call.parts.slice(0, parts).join('');
            }
            let value;
            try { value = text === undefined ? undefined : JSON.parse(text); } catch { return { status: 400, pieces: split('{"error":"The data arrived damaged. Try again."}') }; }
            const { status, data } = await handle(method, url, value);
            const answer = JSON.stringify(data ?? null);
            return { status, pieces: split(answer), etag: createHash('sha1').update(answer).digest('base64url') };
        } finally {
            call.running = false;
        }
    }

    async function call(p) {
        const c = get(p.id);
        c.answer ??= run(c, p);
        const { status, pieces, etag } = await c.answer;
        c.parts = [];
        c.at = now();
        // The page already holds this exact answer: no need to send the pictures again.
        if (p.etag && p.etag === etag) { c.size = 0; c.answer = Promise.resolve({ status: 304, pieces: [''], etag }); return { status: 304, pieces: 1, data: '', etag }; }
        c.size = pieces.reduce((sum, s) => sum + s.length, 0);
        return { status, pieces: pieces.length, data: pieces[0], etag };
    }

    async function more({ id, i }) {
        const c = calls.get(id);
        if (!c || !c.answer) throw fail('GONE', 'That answer is no longer available. Try again.');
        c.at = now();
        const data = (await c.answer).pieces[i];
        if (data === undefined) throw fail('BAD_REQUEST', 'No such piece.');
        return { data };
    }

    const ops = { part, call, more };
    return async (op, payload) => {
        if (!Object.hasOwn(ops, op)) throw fail('NOT_FOUND', `Unknown operation "${op}".`);
        return ops[op](payload || {});
    };
}

module.exports = { createTransport };
