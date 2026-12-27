// Where everything lives on disk, plus the helpers every store shares.
//
//   app-data/invoices/      (PIFI_DATA_DIR; the same layout as the local version's STORAGE DATA)
//     company.csv       your company (one row)
//     items.csv         saved line items
//     invoices/<id>.csv one file per invoice
//     drafts/<id>.csv   invoices that are not completed yet
//     images/           logos, design pictures and plans

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'app-data'));
const INVOICES_DIR = path.join(ROOT, 'invoices');
const DRAFTS_DIR = path.join(ROOT, 'drafts');
const IMAGES_DIR = path.join(ROOT, 'images');
const ORGS_FILE = path.join(ROOT, 'orgs.csv'); // older versions; imported once into company.csv
const COMPANY_FILE = path.join(ROOT, 'company.csv');
const ITEMS_FILE = path.join(ROOT, 'items.csv');

function init() {
    fs.mkdirSync(INVOICES_DIR, { recursive: true });
    fs.mkdirSync(DRAFTS_DIR, { recursive: true });
    fs.mkdirSync(IMAGES_DIR, { recursive: true });
}

const newId = () => crypto.randomUUID();

// Ids end up in file names, so only accept the exact shape we generate.
const isId = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

// One write at a time, so two quick saves can never interleave.
let tail = Promise.resolve();
function locked(task) {
    const run = tail.then(task);
    tail = run.catch(() => {});
    return run;
}

// Write to a temp file, make sure it is on the disk, then rename it into place, so a crash or a
// power cut can't leave half a file behind.
async function writeFileAtomic(file, content) {
    const temp = `${file}.${process.pid}.tmp`;
    try {
        await fs.promises.writeFile(temp, content, { mode: 0o600, flush: true });
        await fs.promises.rename(temp, file);
    } catch (err) {
        await fs.promises.rm(temp, { force: true });
        throw err;
    }
}

async function readFileIfExists(file) {
    try {
        return await fs.promises.readFile(file, 'utf8');
    } catch (err) {
        if (err.code === 'ENOENT') return null;
        throw err;
    }
}

module.exports = { ROOT, INVOICES_DIR, DRAFTS_DIR, IMAGES_DIR, ORGS_FILE, COMPANY_FILE, ITEMS_FILE, init, newId, isId, locked, writeFileAtomic, readFileIfExists };
