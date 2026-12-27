// The Payments dialog, used by the invoice list and the editor. It shows what an invoice totals, what
// has been paid and what is left, lists each payment with its date, and records new ones.
//
//   Payments.open(invoiceId, onChange)   onChange(summary) runs after every add or remove

import { Utils } from './utils.js';
import { Api } from './api.js';
import { ask, toast } from './ui.js';

export const Payments = (() => {
    const e = Utils.esc;
    let overlay = null;
    let invoice = null;
    let notify = () => {};
    let opener = null;

    const titleCase = text => String(text || '').toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
    const money = n => Utils.money(n, invoice.currency);
    const today = () => Utils.isoDate(new Date());

    function statusPill() {
        const label = { paid: 'PAID IN FULL', partial: 'PART PAID', unpaid: 'UNPAID' }[invoice.status];
        return `<span class="pill ${invoice.status}">${label}</span>`;
    }

    function paymentRows() {
        if (!invoice.payments.length) return '<p class="pay-none">No payments recorded yet.</p>';
        return `<ul class="pay-list">${invoice.payments.map((p, i) => `
            <li>
                <span class="pay-date">${e(Utils.formatDate(p.date))}</span>
                <span class="pay-amt">${e(money(p.amount))}</span>
                <button type="button" class="btn small ghost" data-remove="${i}" aria-label="Remove the ${e(money(p.amount))} payment from ${e(Utils.formatDate(p.date))}">Remove</button>
            </li>`).join('')}</ul>`;
    }

    function formHTML() {
        if (invoice.total <= 0) return '<p class="pay-none">Add amounts to this invoice before recording payments.</p>';
        if (invoice.balance <= 0) {
            return `<p class="pay-done">Paid in full on ${e(Utils.formatDate(invoice.paidAt))}. Remove a payment above if it was entered by mistake.</p>`;
        }
        return `
            <form class="pay-form" novalidate>
                <h3>Record a payment</h3>
                <div class="frow">
                    <label class="f"><span>Date received</span><input type="date" name="date" value="${today()}" required></label>
                    <label class="f"><span>Amount (${e(invoice.currency)})</span><input type="number" name="amount" min="0.01" step="0.01" value="${invoice.balance.toFixed(2)}" required></label>
                </div>
                <p class="form-error" role="alert"></p>
                <div class="pay-actions">
                    <button type="submit" class="btn primary">Add payment</button>
                    <button type="button" class="btn" data-full>Pay full balance (${e(money(invoice.balance))})</button>
                </div>
            </form>`;
    }

    function draw() {
        const pct = invoice.total > 0 ? Math.min(100, (invoice.paid / invoice.total) * 100) : 0;
        overlay.querySelector('.modal').innerHTML = `
            <div class="modal-head">
                <div>
                    <h2 id="payTitle">Payments</h2>
                    <div class="sub">${e((titleCase(invoice.title) + ' ' + invoice.number).trim())}${invoice.client ? ' · ' + e(invoice.client) : ''}</div>
                </div>
                ${statusPill()}
            </div>
            <div class="pay-tiles">
                <div><span>Invoice total</span><strong>${e(money(invoice.total))}</strong></div>
                <div class="paid"><span>Paid so far</span><strong>${e(money(invoice.paid))}</strong></div>
                <div class="due${invoice.balance <= 0 ? ' settled' : ''}"><span>Balance due</span><strong>${e(money(invoice.balance))}</strong></div>
            </div>
            <div class="pay-bar" role="img" aria-label="${Math.round(pct)}% paid"><i style="width:${pct.toFixed(1)}%"></i></div>
            ${paymentRows()}
            ${formHTML()}
            <div class="modal-foot"><button type="button" class="btn" data-close>Close</button></div>`;
    }

    function setError(text) {
        const el = overlay.querySelector('.pay-form .form-error');
        if (el) el.textContent = text;
    }

    let sending = false; // a second tap must not record a second payment
    async function send(call, message) {
        if (sending) return;
        sending = true;
        overlay.querySelectorAll('button').forEach(b => { b.disabled = true; });
        try {
            invoice = await call();
            notify(invoice);
            draw();
            toast(message);
        } catch (err) {
            overlay.querySelectorAll('button').forEach(b => { b.disabled = false; });
            setError(err.message);
            toast(err.message, true);
        } finally {
            sending = false;
        }
    }

    function submit(form) {
        const date = form.elements.date.value;
        const amount = Number(form.elements.amount.value);
        if (!date) return setError('Choose the date the payment was received.');
        if (!(amount > 0)) return setError('Enter how much was paid.');
        if (amount > invoice.balance) return setError(`That is more than the balance due (${money(invoice.balance)}).`);
        setError('');
        return send(() => Api.post(`/invoices/${invoice.id}/payments`, { date, amount }), `Payment of ${money(amount)} recorded.`);
    }

    function close() {
        if (!overlay || overlay.hidden) return;
        overlay.hidden = true;
        document.body.classList.remove('modal-open');
        if (opener && opener.focus) opener.focus();
    }

    function ensure() {
        if (overlay) { if (!overlay.isConnected) document.body.appendChild(overlay); return; }
        overlay = document.createElement('div');
        overlay.className = 'modal-backdrop';
        overlay.hidden = true;
        overlay.innerHTML = '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="payTitle"></div>';
        document.body.appendChild(overlay);

        overlay.addEventListener('mousedown', ev => { if (ev.target === overlay) close(); });
        document.addEventListener('keydown', ev => { if (ev.key === 'Escape') close(); });
        overlay.addEventListener('submit', ev => {
            ev.preventDefault();
            submit(ev.target);
        });
        overlay.addEventListener('click', async ev => {
            const btn = ev.target.closest('button');
            if (!btn) return;
            if ('close' in btn.dataset) return close();
            if ('full' in btn.dataset) {
                const form = overlay.querySelector('.pay-form');
                form.elements.amount.value = invoice.balance.toFixed(2);
                return submit(form);
            }
            if ('remove' in btn.dataset) {
                const p = invoice.payments[Number(btn.dataset.remove)];
                if (!p || !(await ask(`Remove the ${money(p.amount)} payment from ${Utils.formatDate(p.date)}?`, 'Remove'))) return;
                send(() => Api.del(`/invoices/${invoice.id}/payments/${btn.dataset.remove}`), 'Payment removed.');
            }
        });
    }

    async function open(invoiceId, onChange) {
        ensure();
        opener = document.activeElement;
        notify = onChange || (() => {});
        try {
            invoice = await Api.get(`/invoices/${encodeURIComponent(invoiceId)}/payments`);
        } catch (err) {
            toast(err.message, true);
            return;
        }
        draw();
        overlay.hidden = false;
        document.body.classList.add('modal-open');
        const field = overlay.querySelector('input[name="amount"]');
        (field || overlay.querySelector('[data-close]')).focus();
    }

    return { open };
})();
