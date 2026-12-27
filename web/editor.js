// The invoice editor. /invoices/new starts a blank invoice with a fresh number. Once you change
// something it is kept as a draft on the Pi (it appears under Drafts on the invoice list and
// autosaves) until you press Complete. /invoices/new?draft=<id> reopens a draft,
// /invoices/new?from=<id> starts from a copy, /invoices/<id> opens a saved invoice in view mode
// (add ?edit=1 to open it for editing). Complete always saves, then switches to view mode, where the
// invoice can be downloaded as a PDF. Payments are recorded from the Payments button and kept apart
// from the editable fields, so saving never changes them.
import { Api } from './api.js';
import { defaultState } from './defaults.js';
import { Form } from './form-handler.js';
import { InvoiceRenderer } from './invoice-renderer.js';
import { ItemPicker } from './item-picker.js';
import { Payments } from './payments.js';
import { PdfExport } from './pdf-export.js';
import { Router } from './router.js';
import { ask, toast } from './ui.js';
import { Utils } from './utils.js';

export function editorView({ params, invoiceId, signal }) {
    const $ = id => document.getElementById(id);
    const app = document.querySelector('.app');

    const copyFrom = invoiceId ? null : params.get('from');
    const draftParam = invoiceId ? null : params.get('draft');

    const sheet = $('sheet');
    const scaler = $('scaler');
    const stage = $('stage');
    const statusEl = $('status');
    const imagePicker = $('imagePicker');

    // Longest side kept for each uploaded image, and whether it is stored as a photo (JPEG).
    const IMAGE_RULES = {
        'design.image': { max: 2400, opaque: true },
        'plan.image': { max: 1800, opaque: false }
    };

    let state = null;
    let company = null;     // what Set Company holds right now
    let savedPayments = []; // [{ date, amount }] already received on this saved invoice
    let pendingImagePath = null;
    let renderQueued = false;
    let dirty = false;
    let mode = 'edit'; // 'edit' shows the form; 'view' shows only the finished invoice
    let fitResult = { scale: 1, fits: true };
    let notice = '';
    let zoomed = false;

    // Draft autosave
    let draftId = null;     // the draft this new invoice saves to (made on first save)
    let draftSaved = false;
    let completed = false;  // set while Complete runs, so a late autosave can't bring the draft back
    let saveTimer = null;
    let saveChain = Promise.resolve();
    let unsaved = false;    // a change the Pi does not have yet
    let lastSent = {};      // images the draft file already holds, so they are not sent again

    // ---------- state ----------

    function fromServer(data) {
        return Utils.merge(defaultState(), data); // keeps only the editor's own fields
    }

    // New invoices and drafts are issued from the company as it is now. A saved invoice keeps
    // the company details it was issued with.
    function applyCompany() {
        if (!company) return;
        state.company = Utils.clone(company.company);
        state.logo = company.logo || '';
    }

    async function freshNumber() {
        return (await Api.get(`/invoices/next-number?today=${Utils.isoDate(new Date())}`)).number;
    }

    function newId() {
        if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
        return 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16));
    }

    // ---------- draft autosave ----------

    function imageSnapshot() {
        const out = {};
        for (const path of Object.keys(IMAGE_RULES)) out[path] = Utils.get(state, path) || '';
        return out;
    }

    // What the Pi needs to save this invoice. Images it already has are left out.
    function saveBody() {
        const body = Utils.clone(state);
        delete body.logo;
        delete body.company; // the Pi knows these
        for (const path of Object.keys(IMAGE_RULES)) {
            const [section, key] = path.split('.');
            const now = Utils.get(state, path) || '';
            if (now === (lastSent[path] || '')) delete body[section][key];
            else body[section][key] = now || null;
        }
        return body;
    }

    function saveDraftNow() {
        if (invoiceId || completed) return saveChain;
        if (!draftId) draftId = newId();
        saveChain = saveChain.then(async () => {
            if (invoiceId || completed) return;
            unsaved = false;
            const body = saveBody();
            const images = imageSnapshot();
            await Api.put(`/drafts/${draftId}`, body);
            lastSent = images;
            if (!signal.aborted) Router.here = `/invoices/new?draft=${draftId}`;
            draftSaved = true;
            showStatus();
        }).catch(err => {
            unsaved = true;
            setNotice('The draft could not be saved: ' + err.message);
            if (!signal.aborted) saveDraftSoon(8000);
        });
        return saveChain;
    }

    function saveDraftSoon(ms = 1000) {
        if (invoiceId || completed) return;
        unsaved = true;
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => { saveTimer = null; saveDraftNow(); }, ms);
    }

    // Leaving the tab: save right away instead of waiting for the timer.
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden' && saveTimer) {
            clearTimeout(saveTimer);
            saveTimer = null;
            saveDraftNow();
        }
    }, { signal });

    // Leaving the editor: save the draft first, or ask before dropping changes to a saved invoice.
    Router.leaving = async () => {
        if (invoiceId) return !dirty || ask('Leave without saving your changes to this invoice?', 'Leave');
        if (unsaved) {
            clearTimeout(saveTimer);
            saveTimer = null;
            await saveDraftNow();
        }
        clearTimeout(saveTimer);
        return !unsaved || ask('This draft could not be saved to your Pi. Leave anyway and lose the last changes?', 'Leave');
    };

    // ---------- rendering ----------

    function setNotice(text) {
        notice = text;
        showStatus();
        setTimeout(() => { if (notice === text) { notice = ''; showStatus(); } }, 5000);
    }

    function showStatus() {
        let text = notice;
        let warn = /could not|not an image|too large/i.test(text);
        if (!fitResult.fits) {
            text = 'Too much content for one page. Remove some lines or choose a taller page.';
            warn = true;
        } else if (!text && fitResult.scale < 0.995) {
            text = `Invoice text reduced to ${Math.round(fitResult.scale * 100)}% to fit the page.`;
        } else if (!text && invoiceId) {
            const pay = InvoiceRenderer.payInfo(state, savedPayments);
            const money = n => Utils.money(n, state.currency);
            const paymentText = { paid: `Paid in full (${money(pay.total)})`, partial: `Part paid: ${money(pay.paid)} of ${money(pay.total)}, balance due ${money(pay.balance)}`, unpaid: `Unpaid, balance due ${money(pay.balance)}` }[pay.status];
            text = mode === 'view' ? paymentText : `Editing a saved invoice${dirty ? ' (unsaved changes)' : ''}. ${paymentText}.`;
        } else if (!text && draftSaved) {
            text = 'Draft saved automatically. Press Complete to finish it.';
        }
        statusEl.textContent = text;
        statusEl.classList.toggle('warn', warn);
    }

    function render() {
        renderQueued = false;
        if (signal.aborted) return;
        fitResult = InvoiceRenderer.render(state, PdfExport.sheetHeight(state.page), savedPayments);
        scalePreview();
        showStatus();
    }

    function changed() {
        dirty = true;
        if (!renderQueued) { renderQueued = true; requestAnimationFrame(render); }
        saveDraftSoon();
    }

    function scalePreview() {
        const height = PdfExport.sheetHeight(state.page);
        const gutter = parseFloat(getComputedStyle(stage).paddingLeft) * 2;
        const fitted = Math.min(1, Math.max(0.15, (stage.clientWidth - gutter) / InvoiceRenderer.SHEET_W));
        const scale = zoomed ? Math.min(1, Math.max(0.75, fitted * 2)) : fitted;
        $('btnZoom').hidden = fitted >= 0.75;
        sheet.style.transform = `scale(${scale})`;
        scaler.style.width = InvoiceRenderer.SHEET_W * scale + 'px';
        scaler.style.height = height * scale + 'px';
    }

    function applyPage() {
        $('pageSize').value = state.page;
    }

    // ---------- images ----------

    function pickImage(path) {
        pendingImagePath = path;
        imagePicker.value = '';
        imagePicker.click();
    }

    imagePicker.addEventListener('change', async () => {
        const file = imagePicker.files[0];
        const path = pendingImagePath;
        if (!file || !path) return;
        const rule = IMAGE_RULES[path];
        try {
            Utils.set(state, path, await Utils.imageFileToDataURL(file, rule.max, rule.opaque));
            Form.refreshImages();
            changed();
        } catch (err) {
            setNotice(err.message);
        }
    });

    sheet.addEventListener('click', ev => {
        if (mode !== 'edit') return;
        const target = ev.target.closest('[data-pick]');
        if (target) pickImage(target.dataset.pick);
    });

    // ---------- form or preview, and zoom (small screens) ----------

    function showPane(pane) {
        app.dataset.pane = pane;
        app.querySelectorAll('[data-pane-to]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.paneTo === pane)));
        if (state) render(); // the sheet can only be fitted while it is showing
    }
    app.querySelector('.panes').addEventListener('click', ev => {
        const btn = ev.target.closest('[data-pane-to]');
        if (btn) showPane(btn.dataset.paneTo);
    });
    $('btnZoom').addEventListener('click', () => {
        zoomed = !zoomed;
        $('btnZoom').textContent = zoomed ? 'Zoom out' : 'Zoom in';
        $('btnZoom').setAttribute('aria-pressed', String(zoomed));
        scalePreview();
    });

    // ---------- toolbar ----------

    function baseName() {
        return Utils.fileName(`${state.doc.title || 'Invoice'}_${state.doc.number || ''}`);
    }

    $('pageSize').innerHTML = Object.keys(PdfExport.PAGES)
        .map(key => `<option value="${key}">${Utils.esc(PdfExport.PAGES[key].label)}</option>`).join('');
    $('pageSize').addEventListener('change', ev => {
        state.page = ev.target.value;
        applyPage();
        changed();
    });

    $('btnPdf').addEventListener('click', async () => {
        const btn = $('btnPdf');
        btn.disabled = true;
        btn.textContent = 'Building PDF...';
        try {
            render();
            await PdfExport.download(sheet, state.page, baseName() + '.pdf', `${state.doc.title} ${state.doc.number}`.trim());
        } catch (err) {
            console.error(err);
            toast('The PDF could not be created: ' + err.message, true);
        } finally {
            btn.disabled = false;
            btn.textContent = 'Download PDF';
        }
    });

    // Back to a blank invoice. The number stays, so the invoice keeps its place in the sequence.
    $('btnReset').addEventListener('click', async () => {
        if (!(await ask('Clear everything and start again from a blank invoice?', 'Clear'))) return;
        const number = state.doc.number;
        state = defaultState();
        state.doc.number = number;
        applyCompany();
        applyPage();
        Form.rebuild();
        changed();
    });

    // Edit mode shows the form and the Complete button. View mode shows just the invoice, with
    // Edit and Download PDF.
    function setMode(next) {
        mode = next;
        const viewing = next === 'view';
        app.classList.toggle('viewing', viewing);
        showPane(viewing ? 'preview' : 'form');
        sheet.classList.toggle('readonly', viewing);
        $('pageField').hidden = viewing;
        $('btnReset').hidden = viewing || !!invoiceId;
        $('btnPayments').hidden = !invoiceId;
        $('btnComplete').hidden = viewing;
        $('btnEdit').hidden = !viewing;
        render();
    }

    // Complete always saves. The invoice is then read back from disk, so what the view mode
    // shows is exactly what was stored.
    $('btnComplete').addEventListener('click', async () => {
        const btn = $('btnComplete');
        btn.disabled = true;
        btn.textContent = 'Saving...';
        const isNew = !invoiceId;
        try {
            let saved;
            if (isNew) {
                // Let any autosave in flight finish first, then stop more from starting.
                clearTimeout(saveTimer);
                saveTimer = null;
                completed = true;
                await saveChain;
                if (!draftId) draftId = newId();
                saved = await Api.post('/invoices', { ...saveBody(), fromDraft: draftId });
                invoiceId = saved.id;
                draftId = null;
                if (!signal.aborted) Router.here = `/invoices/${invoiceId}`;
            } else {
                saved = await Api.put(`/invoices/${invoiceId}`, saveBody());
            }
            unsaved = false;
            dirty = false;
            const data = await Api.get(`/invoices/${invoiceId}`);
            if (signal.aborted) return;
            state = fromServer(data);
            savedPayments = data.payments || [];
            lastSent = imageSnapshot();
            applyPage();
            setMode('view');
            setNotice('Saved. Use Download PDF, or Edit to keep working.');
        } catch (err) {
            if (isNew && !invoiceId) completed = false;
            toast(err.message, true);
        } finally {
            btn.disabled = false;
            btn.textContent = 'Complete';
        }
    });

    $('btnPayments').addEventListener('click', () => {
        Payments.open(invoiceId, summary => {
            savedPayments = summary.payments;
            render();
        });
    });

    $('btnEdit').addEventListener('click', () => {
        Form.rebuild();
        setMode('edit');
    });

    window.addEventListener('resize', () => { if (state) scalePreview(); }, { signal });

    // If Set Company was changed on another device, a new invoice picks the change up when you come back.
    window.addEventListener('focus', async () => {
        if (!state || invoiceId || completed) return;
        try {
            const latest = await Api.get('/company');
            if (!latest || signal.aborted) return;
            company = latest;
            applyCompany();
            Form.refreshCompany();
            render();
        } catch { /* keep what is on screen */ }
    }, { signal });

    // ---------- start ----------

    async function startFresh() {
        state = defaultState();
        state.doc.number = await freshNumber();
    }

    async function boot() {
        company = await Api.get('/company');
        if (invoiceId) {
            const data = await Api.get(`/invoices/${invoiceId}`);
            state = fromServer(data);
            savedPayments = data.payments || [];
            lastSent = imageSnapshot();
        } else if (draftParam) {
            try {
                const data = await Api.get(`/drafts/${encodeURIComponent(draftParam)}`);
                state = fromServer(data);
                draftId = draftParam;
                draftSaved = true;
                lastSent = imageSnapshot();
            } catch (err) {
                if (err.status !== 404) throw err;
                Router.here = '/invoices/new'; // that draft is gone
                await startFresh();
            }
        } else if (copyFrom) {
            state = fromServer(await Api.get(`/invoices/${encodeURIComponent(copyFrom)}`));
            const today = new Date();
            const later = new Date(today);
            later.setDate(later.getDate() + 30);
            state.doc.number = await freshNumber();
            state.doc.date = Utils.isoDate(today);
            state.doc.validThrough = Utils.isoDate(later);
            Router.here = '/invoices/new';
            dirty = true;
            saveDraftSoon();
        } else {
            await startFresh();
        }
        if (signal.aborted) return;
        if (!PdfExport.PAGES[state.page]) state.page = 'wide';
        if (!invoiceId) applyCompany();

        $('btnReset').hidden = !!invoiceId;
        $('btnReset').textContent = 'Clear form';
        $('btnReset').title = 'Start again from a blank invoice';
        $('btnComplete').textContent = 'Complete';
        app.classList.remove('loading-doc');
        InvoiceRenderer.init(sheet);
        Form.init($('form'), {
            getState: () => state,
            onChange: changed,
            pickImage,
            pickSavedItem: () => ItemPicker.open(item => Form.addItem(item))
        });
        applyPage();
        dirty = !!copyFrom;
        setMode(invoiceId && !params.has('edit') ? 'view' : 'edit');
        if (document.fonts && document.fonts.ready) document.fonts.ready.then(render);
    }

    boot().catch(err => {
        if (signal.aborted) return;
        app.innerHTML =
            `<div class="page-message"><h1>This invoice could not be opened</h1><p>${Utils.esc(err.message)}</p><p><a class="btn" href="/invoices">Back to all invoices</a></p></div>`;
        app.classList.remove('loading-doc');
        app.classList.add('single');
    });
}
