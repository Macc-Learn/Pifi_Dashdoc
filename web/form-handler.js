// Builds the editing panel from a description of its sections and keeps it wired to the state.

import { Utils } from './utils.js';
import { ICONS } from './icons.js';

export const Form = (() => {
    const e = Utils.esc;
    let root, api;
    const openSections = new Set(['company', 'document']);
    const NJ_RATE = 6.625;
    let taxCustom = false; // whether the tax select is on "Custom"

    const SECTIONS = [
        { id: 'company', title: 'Company', fields: [{ t: 'company' }] },
        { id: 'document', title: 'Invoice details', fields: [
            { t: 'row', fields: [
                { t: 'text', path: 'doc.title', label: 'Title' },
                { t: 'text', path: 'doc.number', label: 'Number' }
            ] },
            { t: 'date', path: 'doc.date', label: 'Date' },
            { t: 'row', fields: [
                { t: 'text', path: 'doc.validLabel', label: 'Second date label' },
                { t: 'date', path: 'doc.validThrough', label: 'Second date' }
            ] }
        ] },
        { id: 'client', title: 'Client and location', fields: [
            { t: 'text', path: 'billTo.label', label: 'Left heading' },
            { t: 'area', path: 'billTo.text', label: 'Name and address', rows: 3 },
            { t: 'text', path: 'location.label', label: 'Right heading' },
            { t: 'area', path: 'location.text', label: 'Address', rows: 2 }
        ] },
        { id: 'description', title: 'Project description', fields: [
            { t: 'text', path: 'description.heading', label: 'Heading' },
            { t: 'area', path: 'description.text', label: 'Text', rows: 5 },
            { t: 'hint', text: 'Start a line with a dash to make it a bullet point.' }
        ] },
        { id: 'items', title: 'Line items', fields: [{ t: 'items' }] },
        { id: 'tax', title: 'Tax', fields: [
            { t: 'tax' }
        ] },
        { id: 'totals', title: 'Notes and sign-off', fields: [
            { t: 'text', path: 'notes.heading', label: 'Notes heading' },
            { t: 'area', path: 'notes.text', label: 'Notes (one per line)', rows: 4 },
            { t: 'text', path: 'thanks.script', label: 'Sign-off (script)' },
            { t: 'text', path: 'thanks.line', label: 'Sign-off line' }
        ] },
        { id: 'design', title: 'Design image (top right)', fields: [
            { t: 'text', path: 'design.heading', label: 'Heading' },
            { t: 'image', path: 'design.image', label: 'Image' },
            { t: 'select', path: 'design.fit', label: 'How the image fills its frame', options: [['cover', 'Fill the frame (crops edges)'], ['contain', 'Show the whole image']] }
        ] },
        { id: 'plan', title: 'Floor plan (bottom right)', fields: [
            { t: 'text', path: 'plan.heading', label: 'Heading' },
            { t: 'image', path: 'plan.image', label: 'Image' }
        ] },
        { id: 'scope', title: 'Scope box and footer', fields: [
            { t: 'text', path: 'scope.heading', label: 'Heading' },
            { t: 'scope' },
            { t: 'text', path: 'footer', label: 'Footer bar text' }
        ] }
    ];

    function fieldHTML(f) {
        switch (f.t) {
            case 'text': return `<label class="f"><span>${e(f.label)}</span><input type="text" data-path="${f.path}"></label>`;
            case 'date': return `<label class="f"><span>${e(f.label)}</span><input type="date" data-path="${f.path}"></label>`;
            case 'num': return `<label class="f"><span>${e(f.label)}</span><input type="number" min="0" step="${f.step || 'any'}" data-path="${f.path}"></label>`;
            case 'area': return `<label class="f"><span>${e(f.label)}</span><textarea rows="${f.rows || 3}" data-path="${f.path}"></textarea></label>`;
            case 'select': return `<label class="f"><span>${e(f.label)}</span><select data-path="${f.path}">${f.options.map(o => `<option value="${e(o[0])}">${e(o[1])}</option>`).join('')}</select></label>`;
            case 'hint': return `<p class="hint">${e(f.text)}</p>`;
            case 'row': return `<div class="frow">${f.fields.map(fieldHTML).join('')}</div>`;
            case 'image': return `
                <div class="imgf" data-img="${f.path}">
                    <div class="imgf-thumb" data-act="pick" title="Choose an image"></div>
                    <div class="imgf-btns">
                        <button type="button" class="btn small" data-act="pick">Choose image</button>
                        <button type="button" class="btn small" data-act="clear">Remove</button>
                    </div>
                </div>`;
            case 'company': return `
                <div class="orgpick">
                    <div class="org-sum" id="orgSum"></div>
                    <p class="hint">Logo, name, address, phone, email and manager come from Set Company. <a href="/company?return=1">Change company</a></p>
                </div>`;
            case 'tax': return `
                <label class="f"><span>Tax rate</span>
                    <select id="taxPreset">
                        <option value="nj"${taxCustom ? '' : ' selected'}>NJ ${NJ_RATE}%</option>
                        <option value="custom"${taxCustom ? ' selected' : ''}>Custom</option>
                    </select>
                </label>
                <label class="f" id="taxCustomBox"${taxCustom ? '' : ' hidden'}><span>Custom tax %</span><input type="number" min="0" step="0.001" data-path="tax.rate"></label>
                <label class="f"><span>Tax name</span><input type="text" data-path="tax.label"></label>`;
            case 'items': return `<div id="itemsList"></div><div class="item-btns"><button type="button" class="btn wide" data-act="item-add">Add line item</button><button type="button" class="btn wide" data-act="item-saved">Add saved item</button></div>`;
            case 'scope': return `<div id="scopeList"></div><button type="button" class="btn wide" data-act="scope-add" style="margin-bottom:12px">Add scope point</button>`;
        }
        return '';
    }

    function itemsHTML(state) {
        return state.items.map((item, i) => `
            <div class="li" data-i="${i}">
                <div class="li-top">
                    <span class="li-n">${i + 1}</span>
                    <input type="text" placeholder="Item" data-path="items.${i}.title" aria-label="Item ${i + 1} name">
                    <input type="number" class="amt" step="0.01" placeholder="0.00" data-path="items.${i}.amount" aria-label="Item ${i + 1} amount">
                </div>
                <textarea rows="${Math.max(1, Utils.lines(item.details).length)}" placeholder="Extra detail lines (optional)" data-path="items.${i}.details" aria-label="Item ${i + 1} details"></textarea>
                <div class="li-act">
                    <button type="button" class="btn small" data-act="item-up" ${i === 0 ? 'disabled' : ''}>Move up</button>
                    <button type="button" class="btn small" data-act="item-down" ${i === state.items.length - 1 ? 'disabled' : ''}>Move down</button>
                    <button type="button" class="btn small" data-act="item-del">Remove</button>
                </div>
            </div>`).join('');
    }

    function scopeHTML(state) {
        const options = `<option value="">No icon</option>` +
            Object.keys(ICONS).map(key => `<option value="${key}">${e(ICONS[key].label)}</option>`).join('');
        return state.scope.items.map((item, i) => `
            <div class="li" data-i="${i}">
                <div class="li-top">
                    <span class="li-n">${i + 1}</span>
                    <select data-path="scope.items.${i}.icon" aria-label="Scope point ${i + 1} icon">${options}</select>
                    <button type="button" class="btn small" data-act="scope-del">Remove</button>
                </div>
                <textarea rows="3" placeholder="Text" data-path="scope.items.${i}.text" aria-label="Scope point ${i + 1} text"></textarea>
            </div>`).join('');
    }

    // Copy values from the state into every bound control inside `scope`.
    function fill(scope) {
        const state = api.getState();
        scope.querySelectorAll('[data-path]').forEach(el => {
            const value = Utils.get(state, el.dataset.path);
            el.value = value == null ? '' : value;
        });
    }

    function refreshImages() {
        const state = api.getState();
        root.querySelectorAll('.imgf').forEach(box => {
            const src = Utils.get(state, box.dataset.img);
            box.querySelector('.imgf-thumb').style.backgroundImage = src ? `url("${src}")` : 'none';
        });
    }

    // A short summary of the company details this invoice prints.
    function refreshCompany() {
        const box = root.querySelector('#orgSum');
        if (!box) return;
        const state = api.getState();
        const c = state.company;
        box.innerHTML = c.name
            ? `${state.logo ? `<img src="${e(state.logo)}" alt="">` : ''}<strong>${e(c.name)}</strong>${c.tagline ? ' ' + e(c.tagline) : ''}<br>${Utils.linesHtml(c.contact)}`
            : 'No company set up yet.';
    }

    function rebuildLists() {
        const state = api.getState();
        const items = root.querySelector('#itemsList');
        const scope = root.querySelector('#scopeList');
        items.innerHTML = itemsHTML(state);
        scope.innerHTML = scopeHTML(state);
        fill(items);
        fill(scope);
    }

    function rebuild() {
        taxCustom = api.getState().tax.rate !== NJ_RATE;
        root.innerHTML = SECTIONS.map(sec => `
            <details class="sec" data-sec="${sec.id}" ${openSections.has(sec.id) ? 'open' : ''}>
                <summary>${e(sec.title)}</summary>
                <div class="sec-body">${sec.fields.map(fieldHTML).join('')}</div>
            </details>`).join('');
        fill(root);
        rebuildLists();
        refreshImages();
        refreshCompany();
    }

    function onInput(ev) {
        const el = ev.target;
        if (!el.dataset || !el.dataset.path) return;
        const value = el.type === 'number' ? (parseFloat(el.value) || 0) : el.value;
        Utils.set(api.getState(), el.dataset.path, value);
        api.onChange();
    }

    function onClick(ev) {
        const btn = ev.target.closest('[data-act]');
        if (!btn || !root.contains(btn)) return;
        const act = btn.dataset.act;
        const state = api.getState();
        const row = btn.closest('[data-i]');
        const i = row ? Number(row.dataset.i) : -1;

        if (act === 'pick' || act === 'clear') {
            const path = btn.closest('.imgf').dataset.img;
            if (act === 'pick') return api.pickImage(path);
            Utils.set(state, path, null);
            refreshImages();
            return api.onChange();
        }

        if (act === 'item-saved') return api.pickSavedItem();
        if (act === 'item-add') state.items.push({ title: '', details: '', amount: 0 });
        else if (act === 'item-del') state.items.splice(i, 1);
        else if (act === 'item-up' && i > 0) state.items.splice(i - 1, 0, state.items.splice(i, 1)[0]);
        else if (act === 'item-down' && i < state.items.length - 1) state.items.splice(i + 1, 0, state.items.splice(i, 1)[0]);
        else if (act === 'scope-add') state.scope.items.push({ icon: 'check', text: '' });
        else if (act === 'scope-del') state.scope.items.splice(i, 1);
        else return;

        rebuildLists();
        api.onChange();
        if (act === 'item-add') {
            const added = root.querySelector(`#itemsList [data-i="${state.items.length - 1}"] input`);
            if (added) added.focus();
        }
    }

    function init(rootEl, hooks) {
        root = rootEl;
        api = hooks;
        root.addEventListener('input', onInput);
        root.addEventListener('click', onClick);
        root.addEventListener('change', ev => {
            if (ev.target.id !== 'taxPreset') return;
            const state = api.getState();
            taxCustom = ev.target.value === 'custom';
            root.querySelector('#taxCustomBox').hidden = !taxCustom;
            if (taxCustom) {
                const input = root.querySelector('#taxCustomBox input');
                input.focus();
                input.select();
            } else {
                state.tax.rate = NJ_RATE;
                fill(root.querySelector('#taxCustomBox'));
                api.onChange();
            }
        });
        root.addEventListener('toggle', ev => {
            const sec = ev.target.dataset && ev.target.dataset.sec;
            if (!sec) return;
            if (ev.target.open) openSections.add(sec); else openSections.delete(sec);
        }, true);
        rebuild();
    }

    // Put a saved item on the invoice. The empty row a new invoice starts with is used up first.
    function addItem(item) {
        const state = api.getState();
        const last = state.items[state.items.length - 1];
        const copy = { title: item.title, details: item.details || '', amount: Number(item.amount) || 0 };
        if (last && !last.title && !last.details && !last.amount) state.items[state.items.length - 1] = copy;
        else state.items.push(copy);
        rebuildLists();
        api.onChange();
    }

    return { init, rebuild, refreshImages, refreshCompany, addItem };
})();
