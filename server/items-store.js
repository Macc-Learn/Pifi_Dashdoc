// Saved line items you reuse on invoices, kept in items.csv (one row each).
// An invoice gets a copy of an item's values, so changing or deleting an item here never touches
// an invoice that already used it.

const Csv = require('./csv');
const { ITEMS_FILE, newId, isId, locked, writeFileAtomic, readFileIfExists } = require('./storage');

const COLUMNS = ['id', 'title', 'details', 'amount', 'created_at', 'updated_at'];

function fail(message) {
    return Object.assign(new Error(message), { status: 400 });
}

async function readAll() {
    const text = await readFileIfExists(ITEMS_FILE);
    return text ? Csv.toObjects(Csv.parse(text)) : [];
}

function writeAll(items) {
    return writeFileAtomic(ITEMS_FILE, Csv.stringify([COLUMNS, ...items.map(i => COLUMNS.map(c => i[c]))]));
}

function clean(input) {
    const title = String((input && input.title) ?? '').trim();
    const details = String((input && input.details) ?? '').trim();
    const amount = Number(input && input.amount);
    if (!title) throw fail('Enter a name for the item.');
    if (!Number.isFinite(amount) || amount < 0) throw fail('Enter the amount as a number, 0 or more.');
    return { title, details, amount: Math.round(amount * 100) / 100 };
}

const present = item => ({ id: item.id, title: item.title, details: item.details || '', amount: Number(item.amount) || 0 });

async function list() {
    return (await readAll()).map(present).sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }));
}

function create(input) {
    return locked(async () => {
        const now = new Date().toISOString();
        const item = { id: newId(), ...clean(input), created_at: now, updated_at: now };
        const items = await readAll();
        items.push(item);
        await writeAll(items);
        return present(item);
    });
}

function update(id, input) {
    return locked(async () => {
        const items = await readAll();
        const item = items.find(i => i.id === id);
        if (!item) return null;
        Object.assign(item, clean(input), { updated_at: new Date().toISOString() });
        await writeAll(items);
        return present(item);
    });
}

function remove(id) {
    return locked(async () => {
        const items = await readAll();
        if (!isId(id) || !items.some(i => i.id === id)) return false;
        await writeAll(items.filter(i => i.id !== id));
        return true;
    });
}

module.exports = { list, create, update, remove };
