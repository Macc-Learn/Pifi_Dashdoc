import { connect } from '@pifi/client';
import { Api, onChanged, useConnection } from './api.js';
import { Router } from './router.js';
import { toast } from './ui.js';
import { Utils } from './utils.js';
import { listView } from './list.js';
import { companyView } from './company.js';
import { itemsView } from './items.js';
import { editorView } from './editor.js';

const $ = id => document.getElementById(id);
const VIEWS = { '/invoices': ['invoices', listView], '/company': ['company', companyView], '/items': ['items', itemsView] };
let hasCompany = false; // invoices are issued from your company, so it has to be set up first
let ending = null; // stops the current view's listeners

Router.show = async (path, params) => {
    if (!hasCompany && path !== '/company') {
        try { hasCompany = !!(await Api.get('/company')); } catch (err) { return problem(err); }
        if (!hasCompany) return Router.go(`/company?welcome=1&next=${encodeURIComponent(Router.here)}`);
    }
    if (ending) ending.abort();
    ending = new AbortController();
    onChanged(null);
    document.querySelectorAll('.modal-backdrop').forEach(el => el.remove());
    document.body.classList.remove('modal-open');

    const editor = path.startsWith('/invoices/');
    const [name, view] = editor ? ['editor', editorView] : VIEWS[path] || VIEWS['/invoices'];
    $('chrome').hidden = editor;
    const main = editor ? $('full') : $('main');
    $('full').replaceChildren();
    $('main').replaceChildren();
    main.append($(`view-${name}`).content.cloneNode(true));
    document.querySelectorAll('#side a').forEach(a => {
        const on = a.dataset.view === name;
        a.classList.toggle('active', on);
        if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    $('side').hidden = params.has('welcome');
    window.scrollTo(0, 0);
    const invoiceId = editor && path !== '/invoices/new' ? path.split('/')[2] : null;
    view({ params, invoiceId, signal: ending.signal });
    return undefined;
};

function problem(err) {
    $('chrome').hidden = true;
    $('main').replaceChildren();
    $('full').innerHTML = `<div class="page-message"><h1>Quick Invoice could not load</h1><p>${Utils.esc(err.message)}</p><p><button type="button" class="btn primary" id="again">Try again</button></p></div>`;
    $('again').addEventListener('click', () => Router.go('/invoices'));
}

// Links keep working as links; they just don't leave the page.
document.addEventListener('click', ev => {
    const link = ev.target.closest('a[href^="/"]');
    if (!link) return;
    ev.preventDefault();
    Router.go(link.getAttribute('href')).catch(err => toast(err.message, true));
});
// Dropping a file outside a file field would make the browser open it, which closes the app.
for (const type of ['dragover', 'drop']) document.addEventListener(type, ev => ev.preventDefault());

connect().then(pifi => {
    useConnection(pifi);
    return Router.go('/invoices');
}, err => { $('full').innerHTML = `<div class="page-message"><h1>Quick Invoice</h1><p>${Utils.esc(err.message)}</p></div>`; });
