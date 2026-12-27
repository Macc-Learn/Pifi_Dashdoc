// Draws the finished sheet onto a canvas by walking its elements and painting each one where the
// browser laid it out. (html2canvas, which the local version used, needs an iframe of its own, and
// PiFi's sandbox doesn't let a page look inside one.) It covers what sheet.css uses: backgrounds,
// borders, pictures, text, and the rotated PAID stamp.
//
// Returns { canvas, words }; words = [{ text, x, y, size }] in sheet pixels, so the PDF can have
// text you can select and search.

const loaded = src => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('One of the pictures could not be read.'));
    img.src = src;
});

const px = value => parseFloat(value) || 0;
const seen = color => color && color !== 'transparent' && !/,\s*0\)$/.test(color);
const urlOf = value => (/^url\("(.*)"\)$/s.exec(value) || [])[1];

export async function drawSheet(sheet, scale) {
    const origin = sheet.getBoundingClientRect();
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(sheet.offsetWidth * scale);
    canvas.height = Math.round(sheet.offsetHeight * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(scale, scale);
    ctx.imageSmoothingQuality = 'high';
    ctx.textBaseline = 'alphabetic';
    const words = [];

    const box = el => {
        const r = el.getBoundingClientRect();
        return { x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height };
    };
    const clip = b => { ctx.beginPath(); ctx.rect(b.x, b.y, b.w, b.h); ctx.clip(); };

    function borders(b, cs) {
        const sides = [['Top', b.x, b.y, b.w, 0], ['Bottom', b.x, b.y + b.h, b.w, 0], ['Left', b.x, b.y, 0, b.h], ['Right', b.x + b.w, b.y, 0, b.h]];
        for (const [side, x, y, w, h] of sides) {
            const t = px(cs[`border${side}Width`]);
            const color = cs[`border${side}Color`];
            if (!t || cs[`border${side}Style`] === 'none' || !seen(color)) continue;
            ctx.fillStyle = color;
            ctx.fillRect(side === 'Right' ? x - t : x, side === 'Bottom' ? y - t : y, w || t, h || t);
        }
    }

    async function background(b, cs) {
        if (seen(cs.backgroundColor)) { ctx.fillStyle = cs.backgroundColor; ctx.fillRect(b.x, b.y, b.w, b.h); }
        const src = urlOf(cs.backgroundImage);
        if (!src) return;
        const img = await loaded(src);
        const w = img.naturalWidth, h = img.naturalHeight;
        const s = cs.backgroundSize === 'contain' ? Math.min(b.w / w, b.h / h) : Math.max(b.w / w, b.h / h);
        ctx.save();
        clip(b);
        ctx.drawImage(img, b.x + (b.w - w * s) / 2, b.y + (b.h - h * s) / 2, w * s, h * s);
        ctx.restore();
    }

    function text(node, cs) {
        const size = px(cs.fontSize);
        if (!node.data.trim() || !size) return;
        ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
        ctx.fillStyle = cs.color;
        const m = ctx.measureText('x');
        const up = m.fontBoundingBoxAscent, down = m.fontBoundingBoxDescent;
        const range = document.createRange();
        const at = (from, to) => {
            range.setStart(node, from);
            range.setEnd(node, to);
            const r = [...range.getClientRects()].find(c => c.width > 0);
            return r && { x: r.left - origin.left, y: r.top - origin.top + (r.height - up - down) / 2 + up };
        };
        const spaced = px(cs.letterSpacing) !== 0;
        for (const match of node.data.matchAll(/\S+/g)) {
            const word = match[0];
            const start = at(match.index, match.index + 1) || at(match.index, match.index + word.length);
            if (!start) continue;
            words.push({ text: word, x: start.x, y: start.y, size });
            const chars = Array.from(word);
            // Letter by letter where the browser spaced the letters out, or broke a long word over two lines.
            const end = at(match.index + word.length - chars.at(-1).length, match.index + word.length);
            if (!spaced && (!end || Math.abs(end.y - start.y) < 1)) { ctx.fillText(word, start.x, start.y); continue; }
            let i = match.index;
            for (const c of chars) {
                const p = at(i, i + c.length);
                if (p) ctx.fillText(c, p.x, p.y);
                i += c.length;
            }
        }
    }

    // An inline SVG, inside a parent that may be rotated: turned about its centre, which a rotation keeps in place.
    async function vector(svg, cs) {
        const holder = svg.parentElement;
        const b = box(svg);
        const copy = svg.cloneNode(true);
        const w = holder.offsetWidth, h = holder.offsetHeight;
        copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
        copy.setAttribute('width', w * scale);
        copy.setAttribute('height', h * scale);
        copy.setAttribute('color', cs.color);
        const img = await loaded('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(copy)));
        const m = new DOMMatrix(getComputedStyle(holder).transform);
        ctx.save();
        ctx.translate(b.x + b.w / 2, b.y + b.h / 2);
        ctx.transform(m.a, m.b, m.c, m.d, 0, 0);
        ctx.drawImage(img, -w / 2, -h / 2, w, h);
        ctx.restore();
    }

    async function paint(el) {
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') return;
        if (el instanceof SVGElement) return vector(el, cs);
        const b = box(el);
        ctx.save();
        ctx.globalAlpha *= Number(cs.opacity);
        if (cs.transform === 'none') { await background(b, cs); borders(b, cs); }
        if (cs.overflowX === 'hidden') clip(b);
        if (el.tagName === 'IMG') {
            if (b.w && b.h) ctx.drawImage(await loaded(el.src), b.x, b.y, b.w, b.h);
        } else {
            const above = []; // z-index: painted after everything else in this element
            for (const child of el.childNodes) {
                if (child.nodeType === Node.TEXT_NODE) text(child, cs);
                else if (child.nodeType === Node.ELEMENT_NODE) {
                    if (Number(getComputedStyle(child).zIndex) > 0) above.push(child);
                    else await paint(child);
                }
            }
            for (const child of above) await paint(child);
        }
        ctx.restore();
        return undefined;
    }

    await paint(sheet);
    return { canvas, words };
}
