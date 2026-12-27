// The /invoices page: every saved invoice, with paid status, and the drafts still being worked on.

import { Utils } from './utils.js';
import { Api } from './api.js';
import { ask, toast } from './ui.js';
import { onChanged } from './api.js';
import { Payments } from './payments.js';

export function listView({ signal }) {
    const $ = id => document.getElementById(id);
    const e = Utils.esc;
    let invoices = [];
    let drafts = [];
    let filter = 'all';

    function titleCase(text) {
        return String(text || '').toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
    }

    function summaryText() {
        const unpaid = invoices.filter(inv => inv.status !== 'paid');
        if (!invoices.length) return '';
        if (!unpaid.length) return `${invoices.length} saved, all paid`;
        const byCurrency = {};
        for (const inv of unpaid) byCurrency[inv.currency] = (byCurrency[inv.currency] || 0) + inv.balance;
        const owed = Object.entries(byCurrency).map(([cur, sum]) => Utils.money(sum, cur)).join(' + ');
        return `${invoices.length} saved · ${unpaid.length} unpaid · ${owed} outstanding`;
    }

    function rowHTML(inv) {
        const paid = inv.status === 'paid';
        const label = { paid: 'PAID', partial: 'PART PAID', unpaid: 'UNPAID' }[inv.status];
        const pct = inv.total > 0 ? Math.min(100, (inv.paid / inv.total) * 100) : 0;
        const detail = {
            paid: inv.paidAt ? `Paid in full ${Utils.shortDate(inv.paidAt)}` : '',
            partial: `<b>${e(Utils.money(inv.paid, inv.currency))}</b> paid · <b>${e(Utils.money(inv.balance, inv.currency))}</b> left`,
            unpaid: ''
        }[inv.status];
        return `
            <tr data-id="${e(inv.id)}">
                <td>
                    <a class="num" href="/invoices/${e(inv.id)}">${e(inv.number || '(no number)')}</a>
                    <div class="sub">${e(titleCase(inv.title))}</div>
                </td>
                <td data-l="Client">${e(inv.client || '')}</td>
                <td data-l="Date">${e(Utils.formatDate(inv.date))}</td>
                <td class="r" data-l="Total">${e(Utils.money(inv.total, inv.currency))}</td>
                <td class="pay-cell">
                    <span class="pill ${e(inv.status)}">${label}</span>
                    ${detail ? `<div class="pay-line">${detail}</div>` : ''}
                    ${inv.status === 'partial' ? `<div class="mini-bar"><i style="width:${pct.toFixed(1)}%"></i></div>` : ''}
                </td>
                <td>
                    <div class="actions">
                        <button type="button" class="btn small${paid ? '' : ' primary'}" data-act="payments">${paid ? 'Payments' : 'Record payment'}</button>
                        <a class="btn small" href="/invoices/${e(inv.id)}">Open</a>
                        <a class="btn small" href="/invoices/${e(inv.id)}?edit=1">Edit</a>
                        <a class="btn small" href="/invoices/new?from=${e(inv.id)}">Duplicate</a>
                        <button type="button" class="btn small danger" data-act="delete">Delete</button>
                    </div>
                </td>
            </tr>`;
    }

    function draftRowHTML(d) {
        return `
            <tr data-id="${e(d.id)}">
                <td>
                    <a class="num" href="/invoices/new?draft=${e(d.id)}">${e(d.number || '(no number)')}</a>
                    <div class="sub">${e(titleCase(d.title))} · draft</div>
                </td>
                <td data-l="Client">${e(d.client || '')}</td>
                <td data-l="Last edited">${e(Utils.shortDate(Utils.isoDate(new Date(d.updatedAt))))}</td>
                <td class="r" data-l="Total">${e(Utils.money(d.total, d.currency))}</td>
                <td>
                    <div class="actions">
                        <a class="btn small primary" href="/invoices/new?draft=${e(d.id)}">Continue</a>
                        <button type="button" class="btn small danger" data-act="delete-draft">Delete</button>
                    </div>
                </td>
            </tr>`;
    }

    function drawDrafts() {
        $('drafts').hidden = !drafts.length;
        $('draftCount').textContent = drafts.length ? `(${drafts.length})` : '';
        $('draftRows').innerHTML = drafts.map(draftRowHTML).join('');
    }

    function draw() {
        const shown = invoices.filter(inv => filter === 'all' || (filter === 'paid') === (inv.status === 'paid'));
        $('summary').textContent = summaryText();
        $('tableWrap').hidden = !shown.length;
        $('empty').hidden = !!shown.length;
        $('rows').innerHTML = shown.map(rowHTML).join('');
        if (!invoices.length) {
            $('empty').innerHTML = '<p>No invoices saved yet. Make one and press Complete to save it here.</p><a class="btn primary" href="/invoices/new">+ New</a>';
        } else if (!shown.length) {
            $('empty').innerHTML = `<p>No ${filter} invoices.</p>`;
        }
    }

    function replace(updated) {
        invoices = invoices.map(inv => (inv.id === updated.id ? updated : inv));
        draw();
    }

    $('rows').addEventListener('click', async ev => {
        const btn = ev.target.closest('button[data-act]');
        if (!btn) return;
        const id = btn.closest('tr').dataset.id;
        const inv = invoices.find(i => i.id === id);
        if (!inv) return;
        const label = `${titleCase(inv.title)} ${inv.number}`.trim();
        btn.disabled = true;
        try {
            switch (btn.dataset.act) {
                case 'payments':
                    btn.disabled = false;
                    Payments.open(id, replace);
                    break;
                case 'delete':
                    if (!(await ask(`Delete ${label}? This cannot be undone.`, 'Delete'))) { btn.disabled = false; return; }
                    await Api.del(`/invoices/${id}`);
                    invoices = invoices.filter(i => i.id !== id);
                    draw();
                    toast(`${label} deleted.`);
                    break;
            }
        } catch (err) {
            btn.disabled = false;
            toast(err.message, true);
        }
    });

    $('draftRows').addEventListener('click', async ev => {
        const btn = ev.target.closest('button[data-act="delete-draft"]');
        if (!btn) return;
        const id = btn.closest('tr').dataset.id;
        const d = drafts.find(x => x.id === id);
        if (!d || !(await ask(`Delete the draft ${d.number || ''}? This cannot be undone.`.replace('  ', ' '), 'Delete'))) return;
        btn.disabled = true;
        try {
            await Api.del(`/drafts/${id}`);
            drafts = drafts.filter(x => x.id !== id);
            drawDrafts();
            toast('Draft deleted.');
        } catch (err) {
            btn.disabled = false;
            toast(err.message, true);
        }
    });

    document.querySelector('.filters').addEventListener('click', ev => {
        const btn = ev.target.closest('button[data-filter]');
        if (!btn) return;
        filter = btn.dataset.filter;
        document.querySelectorAll('.filters button').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
        draw();
    });

    async function load() {
        const [d, i] = await Promise.all([Api.get('/drafts'), Api.get('/invoices')]);
        if (signal.aborted) return;
        drafts = d;
        invoices = i;
        $('loading').hidden = true;
        drawDrafts();
        draw();
    }

    // Another phone changed something: refresh once it has settled.
    let timer;
    onChanged(() => { clearTimeout(timer); timer = setTimeout(() => { if (!signal.aborted) load().catch(() => {}); }, 400); });

    load().catch(err => { if (!signal.aborted) { $('loading').hidden = false; $('loading').textContent = err.message; } });
}
