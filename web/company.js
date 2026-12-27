// The /company page: the one company every new invoice is issued from. The first time, you land
// here (with ?welcome=1&next=...) and are sent on to where you were going once it is saved.

import { Utils } from './utils.js';
import { Api } from './api.js';
import { ask, toast } from './ui.js';
import { Router } from './router.js';

export function companyView({ params }) {
    const $ = id => document.getElementById(id);
    const welcome = params.has('welcome');
    const FIELDS = ['name', 'tagline', 'address', 'phone', 'email', 'manager'];

    let logo = null; // data URL shown in the form; null = none
    let hadCompany = false;

    function nextUrl() {
        const next = params.get('next') || '';
        return next.startsWith('/') && !next.startsWith('//') ? next : '/invoices';
    }

    function drawLogo() {
        $('logoThumb').style.backgroundImage = logo ? `url("${logo}")` : 'none';
    }

    async function load() {
        const company = await Api.get('/company');
        hadCompany = !!company;
        logo = company ? company.logo : null;
        for (const key of FIELDS) $(key).value = company ? company[key] : '';
        $('formLead').textContent = company ? '' : 'Your logo and details are printed on every invoice. Set them up once; you can change them any time.';
        $('side').hidden = !company && welcome; // nothing else works until a company exists
        drawLogo();
    }

    const picker = $('logoPicker');
    $('companyForm').addEventListener('click', ev => {
        const btn = ev.target.closest('[data-act]');
        if (!btn) return;
        if (btn.dataset.act === 'pick') { picker.value = ''; picker.click(); }
        else if (btn.dataset.act === 'clear') { logo = null; drawLogo(); }
    });
    picker.addEventListener('change', async () => {
        const file = picker.files[0];
        if (!file) return;
        try {
            logo = await Utils.imageFileToDataURL(file, 900, false);
            drawLogo();
        } catch (err) {
            $('formError').textContent = err.message;
        }
    });

    $('companyForm').addEventListener('submit', async ev => {
        ev.preventDefault();
        const body = { logo };
        for (const key of FIELDS) body[key] = $(key).value;
        const btn = $('btnSave');
        btn.disabled = true;
        $('formError').textContent = '';
        try {
            await Api.put('/company', body);
            if (welcome && !hadCompany) {
                await Router.go(nextUrl());
                return;
            }
            hadCompany = true;
            toast('Company saved. It will be used on new invoices.');
            await load();
        } catch (err) {
            $('formError').textContent = err.message;
        } finally {
            btn.disabled = false;
        }
    });

    if (Router.back) { $('returnTo').hidden = false; $('returnTo').firstChild.setAttribute('href', Router.back); }
    load().catch(err => toast(err.message, true));
}
