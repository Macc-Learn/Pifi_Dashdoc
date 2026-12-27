// Every operation the page can ask for, by method and path. These are the routes of the original
// local version; here they are called over PiFi instead of HTTP. handle() answers { status, data }.

const Company = require('./company-store');
const Items = require('./items-store');
const Invoices = require('./invoices-store');
const Images = require('./images');

const Drafts = Invoices.drafts;

const fail = (status, message) => Object.assign(new Error(message), { status });
const missing = what => fail(404, `${what} not found.`);

// ---------- what the page gets ----------

// What the lists need: no images, no long text.
function summary(inv) {
    const firstLine = String(inv.billTo.text || '').split(/\r?\n/).find(l => l.trim()) || '';
    return {
        id: inv.id,
        title: inv.doc.title || 'INVOICE',
        number: inv.doc.number,
        date: inv.doc.date,
        client: firstLine.trim(),
        currency: inv.currency || '$',
        total: inv.totals.total,
        paid: inv.totals.paid,
        balance: inv.totals.balance,
        status: inv.status, // 'unpaid', 'partial' or 'paid'
        paidAt: inv.paidAt, // date of the last payment, once fully paid
        payments: inv.payments,
        createdAt: inv.createdAt,
        updatedAt: inv.updatedAt
    };
}

async function full(inv) {
    const { files, ...data } = inv;
    return Images.attach(data, files);
}

async function presentCompany(company) {
    if (!company) return null; // not set up yet
    return {
        name: company.name,
        tagline: company.tagline || '',
        address: company.address,
        phone: company.phone,
        email: company.email || '',
        manager: company.manager || '',
        company: Company.toCompany(company), // exactly what gets printed on a new invoice header
        logo: await Company.logoOf(company)
    };
}

// Split the images out of a body and settle the company block. A new invoice or draft is issued
// from the company as it is right now (its text and logo are copied in). A saved invoice keeps
// the company details it was issued with. Images the page left out are left alone.
async function prepare(body, existing) {
    const { rest, changes } = Images.extract(body);
    delete changes.logo;
    delete rest.company;
    if (!existing) {
        const company = await Company.get();
        if (!company) throw fail(400, 'Set up your company first.');
        rest.company = Company.toCompany(company);
        changes.logo = await Company.logoOf(company);
    }
    return { rest, changes };
}

async function checkNumber(rest, exceptId) {
    const number = rest.doc && rest.doc.number;
    if (await Invoices.numberTaken(number, exceptId)) {
        throw fail(400, `Invoice number ${String(number).trim()} is already used by another invoice. Change the number and try again.`);
    }
}

async function updateInvoice(existing, body) {
    const { rest, changes } = await prepare(body, existing);
    await checkNumber(rest, existing.id);
    const saved = await Invoices.update(existing.id, rest, changes);
    if (!saved) throw missing('Invoice');
    return summary(saved);
}

const found = (value, what) => { if (!value) throw missing(what); return value; };

// ---------- routes ----------

const ROUTES = [
    ['GET', '/company', async () => presentCompany(await Company.get())],
    // Changing the company only affects invoices made from now on; saved invoices keep their own copy.
    ['PUT', '/company', async ({ body }) => presentCompany(await Company.save(body, Images.parse(body && body.logo)))],

    ['GET', '/items', () => Items.list()],
    ['POST', '/items', ({ body }) => Items.create(body)],
    ['PUT', '/items/:id', async ({ id, body }) => found(await Items.update(id, body), 'Item')],
    ['DELETE', '/items/:id', async ({ id }) => { found(await Items.remove(id), 'Item'); return null; }],

    ['GET', '/drafts', async () => (await Drafts.list()).map(summary).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))],
    ['GET', '/drafts/:id', async ({ id }) => full(found(await Drafts.get(id), 'Draft'))],
    // Autosave: creates the draft the first time, then updates it.
    ['PUT', '/drafts/:id', async ({ id, body }) => {
        // An autosave that arrives after Complete must not bring the draft back.
        if (await Invoices.get(id)) throw fail(409, 'This invoice has already been completed.');
        const { rest, changes } = await prepare(body);
        return summary(await Drafts.upsert(id, rest, changes));
    }],
    ['DELETE', '/drafts/:id', async ({ id }) => { found(await Drafts.remove(id), 'Draft'); return null; }],

    ['GET', '/invoices', async () => (await Invoices.list()).map(summary)],
    // `today` comes from the page, because the Pi's clock may be set to another time zone.
    ['GET', '/invoices/next-number', async ({ query }) => ({ number: await Invoices.nextNumber(query.get('today')) })],
    ['GET', '/invoices/:id', async ({ id }) => full(found(await Invoices.get(id), 'Invoice'))],
    // "Complete" on a new invoice or a draft. A draft keeps its id, so its images stay where they are.
    ['POST', '/invoices', async ({ body }) => {
        const draftId = body && body.fromDraft;
        // Asked again after an answer that never reached the phone: it is saved already.
        const done = await Invoices.get(draftId);
        if (done) return updateInvoice(done, body);
        const { rest, changes } = await prepare(body);
        await checkNumber(rest);
        const draft = await Drafts.get(draftId);
        const saved = await Invoices.create(rest, changes, draftId, draft && draft.files);
        if (draft && saved.id === draftId) await Drafts.removeFile(draftId);
        return summary(saved);
    }],
    // "Complete" on an existing invoice.
    ['PUT', '/invoices/:id', async ({ id, body }) => updateInvoice(found(await Invoices.get(id), 'Invoice'), body)],
    ['DELETE', '/invoices/:id', async ({ id }) => { found(await Invoices.remove(id), 'Invoice'); return null; }],

    ['GET', '/invoices/:id/payments', async ({ id }) => summary(found(await Invoices.get(id), 'Invoice'))],
    ['POST', '/invoices/:id/payments', async ({ id, body }) => summary(found(await Invoices.addPayment(id, body), 'Invoice'))],
    ['DELETE', '/invoices/:id/payments/:index', async ({ id, index }) => summary(found(await Invoices.removePayment(id, Number(index)), 'Invoice'))]
].map(([method, path, run]) => ({ method, run, pattern: new RegExp(`^${path.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`) }));

async function handle(method, url, body) {
    try {
        const { pathname, searchParams } = new URL(String(url), 'http://app');
        for (const route of ROUTES) {
            const match = route.method === method && route.pattern.exec(pathname);
            if (match) return { status: 200, data: await route.run({ ...match.groups, query: searchParams, body }) };
        }
        throw fail(404, 'Not found.');
    } catch (err) {
        if (err.status >= 400 && err.status < 500) return { status: err.status, data: { error: err.message } };
        console.error(err);
        const full = err.code === 'ENOSPC';
        return { status: 500, data: { error: full ? 'The disk on your Pi is full. Nothing was saved.' : 'Something went wrong on your Pi. Nothing was saved.' } };
    }
}

module.exports = { handle };
