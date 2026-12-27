// The /items page: the saved line items you can drop onto new invoices.

import { Utils } from './utils.js';
import { Api } from './api.js';
import { ask, toast } from './ui.js';
import { Router } from './router.js';

export function itemsView({ signal }) {
    const $ = id => document.getElementById(id);
    const e = Utils.esc;
    let items = [];
    let editing = null; // the item being edited, or null when adding

    function draw() {
        $('summary').textContent = items.length ? `${items.length} saved` : '';
        $('tableWrap').hidden = !items.length;
        $('empty').hidden = !!items.length || !$('itemForm').hidden;
        $('rows').innerHTML = items.map(item => `
            <tr data-id="${e(item.id)}">
                <td>
                    <strong>${e(item.title)}</strong>
                    ${item.details ? `<div class="sub">${Utils.linesHtml(item.details)}</div>` : ''}
                </td>
                <td class="r">${e(Utils.money(item.amount))}</td>
                <td>
                    <div class="actions">
                        <button type="button" class="btn small" data-act="edit">Edit</button>
                        <button type="button" class="btn small danger" data-act="delete">Delete</button>
                    </div>
                </td>
            </tr>`).join('');
    }

    function openForm(item) {
        editing = item || null;
        $('title').value = item ? item.title : '';
        $('details').value = item ? item.details : '';
        $('amount').value = item ? item.amount : '';
        $('formTitle').textContent = item ? 'Edit item' : 'New item';
        $('formError').textContent = '';
        $('itemForm').hidden = false;
        $('empty').hidden = true;
        $('title').focus();
    }

    function closeForm() {
        editing = null;
        $('itemForm').hidden = true;
        draw();
    }

    async function load() {
        items = await Api.get('/items');
        if (signal.aborted) return;
        $('loading').hidden = true;
        draw();
    }

    $('btnAdd').addEventListener('click', () => openForm(null));
    $('btnCancel').addEventListener('click', closeForm);

    $('rows').addEventListener('click', async ev => {
        const btn = ev.target.closest('button[data-act]');
        if (!btn) return;
        const item = items.find(i => i.id === btn.closest('tr').dataset.id);
        if (!item) return;
        if (btn.dataset.act === 'edit') return openForm(item);
        if (!(await ask(`Delete "${item.title}"? Invoices that already used it are not changed.`, 'Delete'))) return;
        try {
            await Api.del(`/items/${item.id}`);
            toast('Item deleted.');
            if (editing && editing.id === item.id) closeForm();
            await load();
        } catch (err) {
            toast(err.message, true);
        }
    });

    $('itemForm').addEventListener('submit', async ev => {
        ev.preventDefault();
        const body = { title: $('title').value, details: $('details').value, amount: $('amount').value === '' ? 0 : $('amount').value };
        const btn = $('btnSave');
        btn.disabled = true;
        $('formError').textContent = '';
        try {
            if (editing) await Api.put(`/items/${editing.id}`, body);
            else await Api.post('/items', body);
            toast('Item saved.');
            await load();
            closeForm();
        } catch (err) {
            $('formError').textContent = err.message;
        } finally {
            btn.disabled = false;
        }
    });

    if (Router.back) { $('returnTo').hidden = false; $('returnTo').firstChild.setAttribute('href', Router.back); }
    load().catch(err => { if (!signal.aborted) $('loading').textContent = err.message; });
}
