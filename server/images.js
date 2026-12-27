const fs = require('fs');
const path = require('path');
const { IMAGES_DIR, writeFileAtomic } = require('./storage');

// The editor keeps images as data URLs inside its state. Each section maps to a path in that state.
const PATHS = { logo: ['logo'], design: ['design', 'image'], plan: ['plan', 'image'] };
const DATA_URL = /^data:(image\/(?:png|jpeg|webp|gif|svg\+xml));base64,([A-Za-z0-9+/=]+)$/;

const EXT_BY_TYPE = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg' };
const TYPE_BY_EXT = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml' };
// The file names live in CSV files a person can edit, so only accept a plain name in the images folder.
const FILE_NAME = /^[A-Za-z0-9_-][A-Za-z0-9._-]*\.(png|jpg|webp|gif|svg)$/i;

function getAt(obj, p) {
    return p.reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj);
}

function removeAt(obj, p) {
    const parent = getAt(obj, p.slice(0, -1));
    if (parent && typeof parent === 'object') delete parent[p[p.length - 1]];
}

function setAt(obj, p, value) {
    let o = obj;
    for (const k of p.slice(0, -1)) {
        if (!o[k] || typeof o[k] !== 'object') o[k] = {};
        o = o[k];
    }
    o[p[p.length - 1]] = value;
}

// undefined = not sent (leave alone), null = remove, string = a data URL to store.
function parse(value) {
    if (value === undefined) return undefined;
    if (value === null || value === '') return null;
    if (typeof value === 'string' && DATA_URL.test(value)) return value;
    throw Object.assign(new Error('One of the images is not a supported format.'), { status: 400 });
}

// Pull the images out of an editor body. Returns the body without them, plus what to do per section.
function extract(body) {
    const rest = JSON.parse(JSON.stringify(body || {}));
    const changes = {};
    for (const [section, p] of Object.entries(PATHS)) {
        const value = parse(getAt(body, p));
        if (value !== undefined) changes[section] = value;
    }
    for (const p of Object.values(PATHS)) removeAt(rest, p);
    return { rest, changes };
}

// ---------- files in the images folder ----------

// Save a data URL as <prefix>.<ext>, replacing any earlier file for that prefix. Returns the file name.
async function store(prefix, dataUrl) {
    const [, contentType, b64] = dataUrl.match(DATA_URL);
    const name = `${prefix}.${EXT_BY_TYPE[contentType]}`;
    const file = path.join(IMAGES_DIR, name);
    const bytes = Buffer.from(b64, 'base64');
    // Drafts autosave every few seconds; don't wear out the SD card by rewriting the same logo.
    const old = await fs.promises.readFile(file).catch(() => null);
    if (!old || !old.equals(bytes)) await writeFileAtomic(file, bytes);
    await drop(prefix, name);
    return name;
}

// Delete every file for a prefix, except `keep`.
async function drop(prefix, keep) {
    for (const name of await fs.promises.readdir(IMAGES_DIR)) {
        const dot = name.lastIndexOf('.');
        if (dot > 0 && name.slice(0, dot) === prefix && name !== keep) {
            await fs.promises.rm(path.join(IMAGES_DIR, name), { force: true });
        }
    }
}

// Delete every file whose name starts with `start` (all of an invoice's images).
async function dropStarting(start) {
    for (const name of await fs.promises.readdir(IMAGES_DIR)) {
        if (name.startsWith(start)) await fs.promises.rm(path.join(IMAGES_DIR, name), { force: true });
    }
}

// A stored image back as a data URL, or null when the name is empty or the file is gone.
async function read(name) {
    if (!name || !FILE_NAME.test(name)) return null;
    try {
        const bytes = await fs.promises.readFile(path.join(IMAGES_DIR, name));
        const type = TYPE_BY_EXT[name.slice(name.lastIndexOf('.') + 1).toLowerCase()];
        return `data:${type};base64,${bytes.toString('base64')}`;
    } catch (err) {
        if (err.code === 'ENOENT') return null;
        throw err;
    }
}

// Put images back into a plain invoice object as data URLs, ready for the editor.
// `files` maps section -> file name, as saved in the invoice's CSV.
async function attach(data, files) {
    for (const [section, p] of Object.entries(PATHS)) setAt(data, p, await read(files && files[section]));
    return data;
}

module.exports = { extract, parse, store, drop, dropStarting, read, attach };
