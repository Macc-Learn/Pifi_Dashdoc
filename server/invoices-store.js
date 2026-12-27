// Saved invoices: one CSV file per invoice in the data folder's invoices/. Each file is a header row and a
// single data row. Line items, scope items and payments get their own columns (item1_title,
// item1_details, item1_amount, item2_title, ... payment1_date, payment1_amount, ...), so an invoice
// with more of them simply has more columns.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Csv = require('./csv');
const Images = require('./images');
const { INVOICES_DIR, DRAFTS_DIR, newId, isId, locked, writeFileAtomic, readFileIfExists } = require('./storage');

// column name, path inside the invoice object, type ('n' = number, otherwise text)
const SCALARS = [
    ['id', 'id'],
    ['org', 'org'],
    ['status', 'status'],
    ['paid_at', 'paidAt'],
    ['created_at', 'createdAt'],
    ['updated_at', 'updatedAt'],
    ['page', 'page'],
    ['currency', 'currency'],
    ['company_name', 'company.name'],
    ['company_tagline', 'company.tagline'],
    ['company_contact', 'company.contact'],
    ['company_logo', 'files.logo'],
    ['doc_title', 'doc.title'],
    ['doc_number', 'doc.number'],
    ['doc_date', 'doc.date'],
    ['doc_valid_label', 'doc.validLabel'],
    ['doc_valid_through', 'doc.validThrough'],
    ['bill_to_label', 'billTo.label'],
    ['bill_to_text', 'billTo.text'],
    ['location_label', 'location.label'],
    ['location_text', 'location.text'],
    ['description_heading', 'description.heading'],
    ['description_text', 'description.text'],
    ['tax_label', 'tax.label'],
    ['tax_rate', 'tax.rate', 'n'],
    ['notes_heading', 'notes.heading'],
    ['notes_text', 'notes.text'],
    ['thanks_script', 'thanks.script'],
    ['thanks_line', 'thanks.line'],
    ['design_heading', 'design.heading'],
    ['design_fit', 'design.fit'],
    ['design_image', 'files.design'],
    ['plan_heading', 'plan.heading'],
    ['plan_image', 'files.plan'],
    ['scope_heading', 'scope.heading'],
    ['footer', 'footer'],
    ['subtotal', 'totals.subtotal', 'n'],
    ['tax_total', 'totals.tax', 'n'],
    ['total', 'totals.total', 'n'],
    ['paid_total', 'totals.paid', 'n'],
    ['balance', 'totals.balance', 'n']
];

// The fields the editor is allowed to write. Payments, status, dates and totals are managed here.
const EDITABLE = [
    'page', 'company', 'doc', 'billTo', 'location', 'description', 'items', 'currency',
    'tax', 'notes', 'thanks', 'design', 'plan', 'scope', 'footer'
];

const PAGES = ['wide', 'letter', 'a4'];
const FITS = ['cover', 'contain'];

// ---------- helpers ----------

function getPath(obj, p) {
    return p.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj);
}

function setPath(obj, p, value) {
    const keys = p.split('.');
    let o = obj;
    for (const k of keys.slice(0, -1)) {
        if (!o[k] || typeof o[k] !== 'object') o[k] = {};
        o = o[k];
    }
    o[keys[keys.length - 1]] = value;
}

const text = value => (value === undefined || value === null ? '' : String(value));

function number(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
}

const cents = n => Math.round(n * 100) / 100;
const isDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && !isNaN(new Date(value));

// Make an invoice object complete and well-typed, whatever it was built from (a request, or a CSV
// someone edited by hand). Totals, the amount paid, the balance and the status are always worked
// out here from the items and the payments.
function tidy(rec) {
    for (const [, p, type] of SCALARS) {
        const v = getPath(rec, p);
        setPath(rec, p, type === 'n' ? Math.max(0, number(v)) : text(v));
    }
    if (!PAGES.includes(rec.page)) rec.page = 'wide';
    if (!FITS.includes(rec.design.fit)) rec.design.fit = 'cover';
    if (getPath(rec, 'currency') === '') rec.currency = '$';

    rec.items = (Array.isArray(rec.items) ? rec.items : []).map(item => ({
        title: text(item && item.title),
        details: text(item && item.details),
        amount: number(item && item.amount)
    }));
    rec.scope.items = (Array.isArray(rec.scope.items) ? rec.scope.items : []).map(item => ({
        icon: text(item && item.icon),
        text: text(item && item.text)
    }));

    rec.payments = (Array.isArray(rec.payments) ? rec.payments : [])
        .map(p => ({ date: text(p && p.date), amount: cents(number(p && p.amount)) }))
        .filter(p => p.amount > 0)
        .sort((a, b) => a.date.localeCompare(b.date));

    const subtotal = rec.items.reduce((sum, item) => sum + item.amount, 0);
    const tax = Math.round(subtotal * rec.tax.rate) / 100;
    const total = cents(subtotal + tax);
    const paid = cents(rec.payments.reduce((sum, p) => sum + p.amount, 0));
    rec.totals = { subtotal, tax, total, paid, balance: Math.max(0, cents(total - paid)) };

    // Paid once the payments cover the total; the paid date is the date of the last payment.
    rec.status = total > 0 && paid >= total ? 'paid' : paid > 0 ? 'partial' : 'unpaid';
    rec.paidAt = rec.status === 'paid' ? rec.payments[rec.payments.length - 1].date : null;
    return rec;
}

const blank = () => tidy({ currency: '$', page: 'wide', design: { fit: 'cover' }, scope: {}, tax: {} });

// ---------- CSV <-> invoice ----------

function toCsv(rec) {
    const header = SCALARS.map(([column]) => column);
    const values = SCALARS.map(([, p]) => getPath(rec, p) ?? '');
    rec.items.forEach((item, i) => {
        header.push(`item${i + 1}_title`, `item${i + 1}_details`, `item${i + 1}_amount`);
        values.push(item.title, item.details, item.amount);
    });
    rec.scope.items.forEach((item, i) => {
        header.push(`scope${i + 1}_icon`, `scope${i + 1}_text`);
        values.push(item.icon, item.text);
    });
    rec.payments.forEach((payment, i) => {
        header.push(`payment${i + 1}_date`, `payment${i + 1}_amount`);
        values.push(payment.date, payment.amount);
    });
    return Csv.stringify([header, values]);
}

function fromCsv(content) {
    const [row] = Csv.toObjects(Csv.parse(content));
    if (!row) throw new Error('The file has no invoice row.');
    const rec = blank();
    for (const [column, p, type] of SCALARS) {
        if (column in row) setPath(rec, p, type === 'n' ? number(row[column]) : row[column]);
    }
    rec.items = [];
    for (let n = 1; `item${n}_title` in row || `item${n}_amount` in row; n++) {
        rec.items.push({ title: row[`item${n}_title`], details: row[`item${n}_details`], amount: row[`item${n}_amount`] });
    }
    rec.scope.items = [];
    for (let n = 1; `scope${n}_text` in row || `scope${n}_icon` in row; n++) {
        rec.scope.items.push({ icon: row[`scope${n}_icon`], text: row[`scope${n}_text`] });
    }
    rec.payments = [];
    for (let n = 1; `payment${n}_date` in row || `payment${n}_amount` in row; n++) {
        rec.payments.push({ date: row[`payment${n}_date`], amount: row[`payment${n}_amount`] });
    }
    return tidy(rec);
}

// ---------- files ----------

function fail(message) {
    return Object.assign(new Error(message), { status: 400 });
}

// Invoices and drafts are the same kind of record, kept in different folders. A draft becomes an
// invoice when it is completed.
function makeStore(dir) {
    const fileFor = id => path.join(dir, `${id}.csv`);

    async function readOne(id) {
        if (!isId(id)) return null;
        const content = await readFileIfExists(fileFor(id));
        return content === null ? null : fromCsv(content);
    }

    async function list() {
        const names = (await fs.promises.readdir(dir))
            .filter(name => name.endsWith('.csv') && isId(name.slice(0, -4)));
        const found = [];
        for (const name of names) {
            try {
                found.push(await readOne(name.slice(0, -4)));
            } catch (err) {
                console.warn(`Skipping ${name}: ${err.message}`);
            }
        }
        return found.filter(Boolean).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }

    const save = rec => writeFileAtomic(fileFor(rec.id), toCsv(tidy(rec)));

    // Store, replace or remove the images. `changes` maps section -> data URL or null.
    async function applyImages(rec, changes) {
        for (const [section, value] of Object.entries(changes || {})) {
            const prefix = `inv-${rec.id}-${section}`;
            if (value === null) {
                await Images.drop(prefix);
                rec.files[section] = '';
            } else {
                rec.files[section] = await Images.store(prefix, value);
            }
        }
    }

    function applyFields(rec, fields) {
        for (const key of EDITABLE) if (fields && key in fields) rec[key] = fields[key];
    }

    // `id` lets a completed draft keep the id it already has, and `files` its pictures.
    function create(fields, changes, id, files) {
        return locked(async () => {
            const rec = blank();
            rec.id = isId(id) && (await readFileIfExists(fileFor(id))) === null ? id : newId();
            if (files && rec.id === id) rec.files = { ...files };
            rec.createdAt = rec.updatedAt = new Date().toISOString();
            applyFields(rec, fields);
            tidy(rec);
            await applyImages(rec, changes);
            await save(rec);
            return rec;
        });
    }

    function update(id, fields, changes) {
        return locked(async () => {
            const rec = await readOne(id);
            if (!rec) return null;
            applyFields(rec, fields);
            rec.updatedAt = new Date().toISOString();
            tidy(rec);
            await applyImages(rec, changes);
            await save(rec);
            return rec;
        });
    }

    // Create the record under `id` if it is new, otherwise update it. Used by draft autosave.
    function upsert(id, fields, changes) {
        return locked(async () => {
            if (!isId(id)) throw fail('That is not a valid id.');
            const rec = (await readOne(id)) || Object.assign(blank(), { id, createdAt: new Date().toISOString() });
            applyFields(rec, fields);
            rec.updatedAt = new Date().toISOString();
            tidy(rec);
            await applyImages(rec, changes);
            await save(rec);
            return rec;
        });
    }

    // Delete the record and its images.
    function remove(id) {
        return locked(async () => {
            if (!isId(id) || (await readFileIfExists(fileFor(id))) === null) return false;
            await Images.dropStarting(`inv-${id}-`);
            await fs.promises.rm(fileFor(id), { force: true });
            return true;
        });
    }

    // Delete only the record, leaving its images in place (the draft became an invoice with the same id).
    function removeFile(id) {
        return locked(async () => {
            if (isId(id)) await fs.promises.rm(fileFor(id), { force: true });
        });
    }

    // Read-modify-write one record, for the payment changes below.
    function edit(id, change) {
        return locked(async () => {
            const rec = await readOne(id);
            if (!rec) return null;
            change(rec);
            await save(rec);
            return rec;
        });
    }

    return { get: readOne, list, create, update, upsert, remove, removeFile, edit };
}

const invoices = makeStore(INVOICES_DIR);
const drafts = makeStore(DRAFTS_DIR);

// Record money received on an invoice. `payment` is { date: 'YYYY-MM-DD', amount }.
function addPayment(id, payment) {
    return invoices.edit(id, rec => {
        const date = text(payment && payment.date);
        const amount = cents(number(payment && payment.amount));
        if (!isDate(date)) throw fail('Choose the date the payment was received.');
        if (amount <= 0) throw fail('Enter how much was paid.');
        if (rec.totals.total <= 0) throw fail('This invoice has no amount to pay yet.');
        if (amount > rec.totals.balance) {
            throw fail(`That is more than the balance due (${rec.currency}${rec.totals.balance.toFixed(2)}).`);
        }
        rec.payments.push({ date, amount });
    });
}

// Take back a payment entered by mistake. `index` counts from 0 in the order they are listed.
function removePayment(id, index) {
    return invoices.edit(id, rec => {
        if (!Number.isInteger(index) || index < 0 || index >= rec.payments.length) throw fail('That payment was not found.');
        rec.payments.splice(index, 1);
    });
}

const normal = value => String(value || '').trim().toLowerCase();

// Is this invoice number already used by another saved invoice?
async function numberTaken(number, exceptId) {
    const wanted = normal(number);
    if (!wanted) return false;
    return (await invoices.list()).some(inv => inv.id !== exceptId && normal(inv.doc.number) === wanted);
}

// A fresh number like INV111226-4821: INV, today as MMDDYY, then four random digits. Numbers
// already used by an invoice or a draft are never handed out again.
async function nextNumber(today) {
    const used = new Set([...(await invoices.list()), ...(await drafts.list())].map(rec => normal(rec.doc.number)));
    const d = isDate(today || '') ? new Date(`${today}T12:00:00`) : new Date();
    const p = n => String(n).padStart(2, '0');
    const stamp = `${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getFullYear() % 100)}`;
    for (;;) {
        const candidate = `INV${stamp}-${String(crypto.randomInt(0, 10000)).padStart(4, '0')}`;
        if (!used.has(candidate.toLowerCase())) return candidate;
    }
}

module.exports = { EDITABLE, ...invoices, drafts, addPayment, removePayment, numberTaken, nextNumber };
