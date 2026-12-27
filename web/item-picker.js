// The "Add saved item" dialog on the invoice editor: lists the items saved on the Items page and
// hands a copy of the chosen one to the editor. The dialog stays open so several can be added.
//
//   ItemPicker.open(onPick)     onPick({ title, details, amount }) runs for every item added

import { Utils } from './utils.js';
import { Api } from './api.js';

export const ItemPicker = (() => {
    const e = Utils.esc;
    let overlay = null;
    let items = [];
    let notify = () => {};
    let opener = null;

    function close() {
        if (!overlay) return;
        overlay.remove();
        overlay = null;
        document.body.classList.remove('modal-open');
        document.removeEventListener('keydown', onKey);
        if (opener && opener.focus) opener.focus();
    }

    function onKey(ev) {
        if (ev.key === 'Escape') close();
    }

    function listHTML(filter) {
        const needle = filter.trim().toLowerCase();
        const shown = items.filter(i => !needle || (i.title + ' ' + i.details).toLowerCase().includes(needle));
        if (!items.length) return '<p class="pay-none">No saved items yet. <a href="/items?return=1">Create some on the Items page</a>, then come back to this invoice.</p>';
        if (!shown.length) return '<p class="pay-none">No saved item matches that.</p>';
        return `<ul class="pick-list">${shown.map(item => `
            <li>
                <div class="pick-info">
                    <strong>${e(item.title)}</strong>
                    ${item.details ? `<div class="sub">${Utils.linesHtml(item.details)}</div>` : ''}
                </div>
                <span class="pay-amt">${e(Utils.money(item.amount))}</span>
                <button type="button" class="btn small primary" data-add="${e(item.id)}">Add</button>
            </li>`).join('')}</ul>`;
    }

    async function open(onPick) {
        close();
        notify = onPick;
        opener = document.activeElement;
        overlay = document.createElement('div');
        overlay.className = 'modal-backdrop';
        overlay.innerHTML = `
            <div class="modal" role="dialog" aria-modal="true" aria-labelledby="pickTitle">
                <div class="modal-head">
                    <div>
                        <h2 id="pickTitle">Add saved item</h2>
                        <div class="sub">Adds a copy to this invoice. Changing it here later will not change the saved item.</div>
                    </div>
                </div>
                <input type="search" class="pick-search" placeholder="Search saved items" aria-label="Search saved items">
                <div id="pickBody"><p class="pay-none">Loading...</p></div>
                <div class="modal-foot"><button type="button" class="btn primary" data-close>Done</button></div>
            </div>`;
        document.body.appendChild(overlay);
        document.body.classList.add('modal-open');
        document.addEventListener('keydown', onKey);

        const body = overlay.querySelector('#pickBody');
        const search = overlay.querySelector('.pick-search');
        overlay.addEventListener('click', ev => {
            if (ev.target === overlay || ev.target.closest('[data-close]')) return close();
            const btn = ev.target.closest('[data-add]');
            if (!btn) return;
            const item = items.find(i => i.id === btn.dataset.add);
            if (!item) return;
            notify({ title: item.title, details: item.details, amount: item.amount });
            btn.textContent = 'Added';
            btn.classList.remove('primary');
            setTimeout(() => { if (btn.isConnected) { btn.textContent = 'Add'; btn.classList.add('primary'); } }, 1200);
        });
        search.addEventListener('input', () => { body.innerHTML = listHTML(search.value); });

        try {
            items = await Api.get('/items');
            body.innerHTML = listHTML('');
            search.focus();
        } catch (err) {
            body.innerHTML = `<p class="form-error">${e(err.message)}</p>`;
        }
    }

    return { open };
})();
