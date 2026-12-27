// Your company: the one set of details printed at the top of every new invoice. Kept in
// company.csv (a header row and one data row); the logo is a picture file.
//
// Older versions kept several companies in orgs.csv. The first time this runs without a
// company.csv, the most recently edited of those is copied over. orgs.csv itself is left alone.

const fs = require('fs');
const path = require('path');
const Csv = require('./csv');
const Images = require('./images');
const { IMAGES_DIR, ORGS_FILE, COMPANY_FILE, locked, writeFileAtomic, readFileIfExists } = require('./storage');

const COLUMNS = ['name', 'tagline', 'address', 'phone', 'email', 'manager', 'logo', 'updated_at'];
const FIELDS = ['name', 'tagline', 'address', 'phone', 'email', 'manager'];
const LOGO_PREFIX = 'company-logo';

function fail(message) {
    return Object.assign(new Error(message), { status: 400 });
}

async function write(company) {
    await writeFileAtomic(COMPANY_FILE, Csv.stringify([COLUMNS, COLUMNS.map(c => company[c] ?? '')]));
}

// Copy the most recently edited company from an older orgs.csv (and its logo), if there is one.
async function importOld() {
    const text = await readFileIfExists(ORGS_FILE);
    const old = text ? Csv.toObjects(Csv.parse(text)).sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))[0] : null;
    if (!old) return null;

    const company = { updated_at: new Date().toISOString(), logo: '' };
    for (const key of FIELDS) company[key] = old[key] || '';
    if (old.logo && /^[A-Za-z0-9_-][A-Za-z0-9._-]*\.(png|jpg|webp|gif|svg)$/i.test(old.logo)) {
        const ext = path.extname(old.logo);
        try {
            await fs.promises.copyFile(path.join(IMAGES_DIR, old.logo), path.join(IMAGES_DIR, LOGO_PREFIX + ext));
            company.logo = LOGO_PREFIX + ext;
        } catch (err) {
            if (err.code !== 'ENOENT') throw err;
        }
    }
    await write(company);
    return company;
}

async function read() {
    const text = await readFileIfExists(COMPANY_FILE);
    if (text) {
        const [row] = Csv.toObjects(Csv.parse(text));
        if (row) return row;
    }
    return importOld();
}

// Clean up and check what the form sent.
function clean(input) {
    const out = {};
    for (const key of FIELDS) out[key] = String((input && input[key]) ?? '').trim();
    if (!out.name) throw fail('Enter the company name.');
    if (!out.address) throw fail('Enter the company address.');
    if (!out.phone) throw fail('Enter the company phone number.');
    if (out.email && !/^\S+@\S+\.\S+$/.test(out.email)) throw fail('Enter a valid company email, or leave it empty.');
    return out;
}

// The block the invoice header prints: address, phone, email, then the manager.
function toCompany(company) {
    return {
        name: company.name,
        tagline: company.tagline || '',
        contact: [company.address, company.phone, company.email, company.manager ? `Manager: ${company.manager}` : '']
            .filter(Boolean).join('\n')
    };
}

async function get() {
    return read();
}

// `logo`: undefined = leave alone, null = remove, string = a data URL to store.
function save(input, logo) {
    return locked(async () => {
        const company = { ...(await read()), ...clean(input), updated_at: new Date().toISOString() };
        if (logo === null) {
            await Images.drop(LOGO_PREFIX);
            company.logo = '';
        } else if (logo !== undefined) {
            company.logo = await Images.store(LOGO_PREFIX, logo);
        }
        await write(company);
        return company;
    });
}

// The logo as a data URL, or null.
async function logoOf(company) {
    return company ? Images.read(company.logo) : null;
}

module.exports = { get, save, toCompany, logoOf };
