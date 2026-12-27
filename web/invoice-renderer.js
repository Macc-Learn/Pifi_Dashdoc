// Draws the invoice state onto the sheet and keeps the left column fitted to the page height.

import { Utils } from './utils.js';
import { ICONS } from './icons.js';

export const InvoiceRenderer = (() => {
    const SHEET_W = 1536;
    const BASE_H = 1024;          // the height the layout was designed at (3:2)
    const e = Utils.esc;
    let sheet, parts;

    function init(sheetEl) {
        sheet = sheetEl;
        sheet.innerHTML = `
            <div class="inv"></div>
            <div class="divider"></div>
            <div class="vis">
                <h2 data-part="designHeading"></h2>
                <div class="photo" data-pick="design.image" data-hint="Tap to add the design image"></div>
                <div class="vis-bottom"></div>
                <div class="footbar"></div>
            </div>`;
        parts = {
            inv: sheet.querySelector('.inv'),
            designHeading: sheet.querySelector('[data-part="designHeading"]'),
            photo: sheet.querySelector('.photo'),
            bottom: sheet.querySelector('.vis-bottom'),
            footbar: sheet.querySelector('.footbar')
        };
    }

    // Only touch the DOM when a part's markup actually changed, so typing stays smooth.
    function setHTML(el, html) {
        if (el.__html !== html) { el.innerHTML = html; el.__html = html; }
    }

    function totals(state) {
        const subtotal = state.items.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
        const rate = Number(state.tax.rate) || 0;
        const tax = Math.round(subtotal * rate) / 100;
        return { subtotal, rate, tax, total: subtotal + tax };
    }

    // What has been paid against this invoice's current total. `payments` is [{ date, amount }].
    // The Pi works out the same numbers when it saves, so the sheet and the list always agree.
    function payInfo(state, payments) {
        const cents = n => Math.round(n * 100) / 100;
        const list = (payments || []).filter(p => Number(p.amount) > 0);
        const total = cents(totals(state).total);
        const paid = cents(list.reduce((sum, p) => sum + Number(p.amount), 0));
        const status = total > 0 && paid >= total ? 'paid' : paid > 0 ? 'partial' : 'unpaid';
        return {
            list, total, paid, status,
            balance: Math.max(0, cents(total - paid)),
            lastDate: list.length ? list[list.length - 1].date : ''
        };
    }

    function bullet(text) {
        return `<div class="bl"><i>&bull;</i><span>${e(text)}</span></div>`;
    }

    function titleCase(text) {
        return String(text || '').toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
    }

    // Hand-drawn "PAID" stamp, as inline SVG so it stays sharp and is captured in the PDF.
    function stampHTML(isoDate) {
        const date = Utils.shortDate(isoDate);
        return `
            <div class="paid-stamp" aria-label="Paid${date ? ' on ' + e(date) : ''}">
                <svg viewBox="0 0 326 172" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
                    <path stroke-width="8" d="M16 22 L306 13 L312 148 L20 157 L14 26"/>
                    <g stroke-width="9" transform="translate(0 4) skewX(-6)">
                        <path d="M60 98 L60 34 C62 32 90 28 102 36 C114 44 108 62 94 66 C84 69 72 68 60 66"/>
                        <path d="M124 98 L154 32 L186 98 M135 76 L176 76"/>
                        <path d="M210 34 L212 98"/>
                        <path d="M238 34 L238 98 M238 34 C280 28 300 50 298 68 C296 92 270 104 238 98"/>
                    </g>
                </svg>
            </div>`;
    }

    // The rows under TOTAL: what was paid and what is still owed. Up to three payments are listed
    // one by one; more than that are folded into a single line so the column keeps its size.
    function paymentRowsHTML(pay, money) {
        if (!pay.list.length) return '';
        const rows = pay.list.length <= 3
            ? pay.list.map(p => `<div class="t-row pay"><b>Paid ${e(Utils.shortDate(p.date))}</b><span>-${money(p.amount)}</span></div>`)
            : [`<div class="t-row pay"><b>Payments received (${pay.list.length})</b><span>-${money(pay.paid)}</span></div>`];
        rows.push(`<div class="t-row balance${pay.status === 'paid' ? ' settled' : ''}"><b>BALANCE DUE</b><span>${money(pay.balance)}</span></div>`);
        return rows.join('');
    }

    function invoiceHTML(s, payments) {
        const t = totals(s);
        const pay = payInfo(s, payments);
        const money = n => e(Utils.money(n, s.currency));

        const wordmark = (s.company.name || s.company.tagline) ? `
            <div class="wordmark">
                ${s.company.name ? `<div class="wm-name">${e(s.company.name)}</div>` : ''}
                ${s.company.tagline ? `<div class="wm-tag"><i></i><span>${e(s.company.tagline)}</span><i></i></div>` : ''}
            </div>` : '';

        const meta = [
            [`${titleCase(s.doc.title) || 'Invoice'} #:`, s.doc.number],
            ['Date:', Utils.formatDate(s.doc.date)],
            [s.doc.validLabel ? `${s.doc.validLabel}:` : '', Utils.formatDate(s.doc.validThrough)]
        ].filter(row => row[1]).map(row => `<b>${e(row[0])}</b><span>${e(row[1])}</span>`).join('');

        const desc = Utils.lines(s.description.text)
            .map(line => Utils.isBullet(line) ? bullet(Utils.stripBullet(line)) : `<div>${e(line)}</div>`).join('');

        const rows = s.items.map((item, i) => `
            <div class="it-row">
                <div class="it-cell it-num">${i + 1}</div>
                <div class="it-cell it-desc">${e(item.title)}${Utils.lines(item.details).length ? `<small>${Utils.linesHtml(item.details)}</small>` : ''}</div>
                <div class="it-cell it-amt">${money(item.amount)}</div>
            </div>`).join('');

        const notes = Utils.lines(s.notes.text).map(line => bullet(Utils.stripBullet(line))).join('');

        return `
            <div class="inv-top">
                <div class="brand">
                    <div class="brand-row">
                        ${s.logo ? `<img class="logo" src="${s.logo}" alt="">` : ''}
                        ${wordmark}
                    </div>
                    <div class="contact">${Utils.linesHtml(s.company.contact)}</div>
                </div>
                <div class="docmeta">
                    <div class="doc-title">${e(s.doc.title)}</div>
                    <div class="meta">${meta}</div>
                </div>
            </div>

            <div class="parties">
                <div><h4>${e(s.billTo.label)}${s.billTo.label ? ':' : ''}</h4><div>${Utils.linesHtml(s.billTo.text)}</div></div>
                <div><h4>${e(s.location.label)}${s.location.label ? ':' : ''}</h4><div>${Utils.linesHtml(s.location.text)}</div></div>
            </div>

            ${desc ? `<div class="bar">${e(s.description.heading)}</div>
            <div class="desc-box">${desc}</div>` : ''}

            <div class="items">
                <div class="it-row it-head"><div>ITEM</div><div>DESCRIPTION</div><div>AMOUNT</div></div>
                ${rows}
            </div>

            <div class="bottom">
                <div class="notes">
                    ${notes ? `<h4>${e(s.notes.heading)}</h4>${notes}` : ''}
                </div>
                <div class="totals">
                    ${pay.status === 'paid' ? stampHTML(pay.lastDate) : ''}
                    <div class="t-row"><b>SUBTOTAL</b><span>${money(t.subtotal)}</span></div>
                    ${t.rate ? `<div class="t-row tax"><b>${e(s.tax.label)} (${e(t.rate)}%)</b><span>${money(t.tax)}</span></div>` : ''}
                    <div class="t-row total"><span>TOTAL</span><span>${money(t.total)}</span></div>
                    ${paymentRowsHTML(pay, money)}
                </div>
            </div>

            <div class="thanks">
                <div class="th-script">${e(s.thanks.script)}</div>
                <div class="th-line">${e(s.thanks.line)}</div>
            </div>`;
    }

    function bottomHTML(s) {
        const scopeItems = s.scope.items.map(item => {
            const icon = ICONS[item.icon];
            return `<div class="sc-item${icon ? '' : ' no-icon'}">
                ${icon ? `<img src="${icon.src}" alt="">` : ''}
                <div class="sc-text">${e(item.text)}</div>
            </div>`;
        }).join('');

        return `
            <div class="plan${s.plan.image ? '' : ' hide-bare'}">
                <h2>${e(s.plan.heading)}</h2>
                <div class="plan-img${s.plan.image ? '' : ' is-empty'}" data-pick="plan.image" data-hint="Tap to add the floor plan">
                    ${s.plan.image ? `<img src="${s.plan.image}" alt="">` : ''}
                </div>
            </div>
            ${scopeItems ? `<div class="scope">
                <h3>${e(s.scope.heading)}</h3>
                ${scopeItems}
            </div>` : ''}`;
    }

    // Find the largest type scale at which the invoice column fits its half of the page.
    // On taller pages the text may grow past its designed size, but only while nothing gets clipped sideways.
    function fit(pageHeight) {
        const inv = parts.inv;
        const max = Math.min(1.15, pageHeight / BASE_H);
        const min = 0.5;
        const apply = u => inv.style.setProperty('--u', u.toFixed(4) + 'px');
        const tooTall = () => inv.scrollHeight > inv.clientHeight + 0.5;
        const tooWide = () => inv.scrollWidth > inv.clientWidth + 0.5;
        const search = (lo, hi, bad) => {
            for (let i = 0; i < 10; i++) {
                const mid = (lo + hi) / 2;
                apply(mid);
                if (bad()) hi = mid; else lo = mid;
            }
            apply(lo);
            return lo;
        };

        apply(max);
        if (!tooTall() && !tooWide()) return { scale: max, fits: true };
        if (max > 1) {
            apply(1);
            if (!tooTall()) {
                return { scale: tooWide() ? 1 : search(1, max, () => tooTall() || tooWide()), fits: true };
            }
        }
        apply(min);
        if (tooTall()) return { scale: min, fits: false };
        return { scale: search(min, Math.min(max, 1), tooTall), fits: true };
    }

    // `payments` is the saved invoice's [{ date, amount }] list, or nothing for a new invoice.
    function render(state, pageHeight, payments) {
        sheet.style.height = pageHeight + 'px';

        setHTML(parts.inv, invoiceHTML(state, payments));
        setHTML(parts.designHeading, e(state.design.heading));
        parts.designHeading.classList.toggle('hide-bare', !state.design.image);
        parts.bottom.classList.toggle('no-scope', !state.scope.items.length);
        setHTML(parts.bottom, bottomHTML(state));
        setHTML(parts.footbar, e(state.footer));
        parts.footbar.style.display = state.footer ? '' : 'none';

        const photo = state.design.image || '';
        if (parts.photo.__src !== photo) {
            parts.photo.style.backgroundImage = photo ? `url("${photo}")` : 'none';
            parts.photo.__src = photo;
        }
        parts.photo.classList.toggle('contain', state.design.fit === 'contain');
        parts.photo.classList.toggle('is-empty', !photo);

        return fit(pageHeight);
    }

    return { init, render, totals, payInfo, SHEET_W };
})();
