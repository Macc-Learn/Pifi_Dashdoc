// Small shared helpers.

export const Utils = {
    esc(value) {
        return String(value ?? '').replace(/[&<>"']/g, c => (
            { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
        ));
    },

    // Non-empty, trimmed lines of a multi-line text field.
    lines(text) {
        return String(text ?? '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    },

    linesHtml(text) {
        return Utils.lines(text).map(Utils.esc).join('<br>');
    },

    isBullet(line) { return /^[•·\-*]\s*/.test(line); },
    stripBullet(line) { return line.replace(/^[•·\-*]\s*/, ''); },

    money(amount, symbol) {
        const n = Number(amount) || 0;
        const body = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        return (n < 0 ? '-' : '') + (symbol ?? '$') + body;
    },

    // 'YYYY-MM-DD' -> 'May 17, 2024'. Parsed by hand so the date never shifts with the time zone.
    formatDate(iso) {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
        if (!m) return iso || '';
        return new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
    },

    // 'YYYY-MM-DD' -> 'May 17, 2024' (short month), also parsed by hand.
    shortDate(iso) {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
        if (!m) return iso || '';
        return new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
    },

    isoDate(date) {
        const p = n => String(n).padStart(2, '0');
        return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
    },

    get(obj, path) {
        return path.split('.').reduce((o, key) => (o == null ? undefined : o[key]), obj);
    },

    set(obj, path, value) {
        const keys = path.split('.');
        const last = keys.pop();
        const target = keys.reduce((o, key) => o[key], obj);
        target[last] = value;
    },

    clone(value) { return JSON.parse(JSON.stringify(value)); },

    // Fill in anything missing from `saved` using `base` (arrays are taken whole from `saved`).
    merge(base, saved) {
        if (Array.isArray(base)) return Array.isArray(saved) ? saved : base;
        if (base && typeof base === 'object') {
            const out = {};
            const src = saved && typeof saved === 'object' ? saved : {};
            for (const key of Object.keys(base)) out[key] = key in src ? Utils.merge(base[key], src[key]) : base[key];
            return out;
        }
        return saved === undefined ? base : saved;
    },

    fileName(text) {
        return String(text || '').trim().replace(/[^\w\-]+/g, '_').replace(/^_+|_+$/g, '') || 'invoice';
    },

    // Read an image file as a data URL, shrinking very large pictures so the page stays fast
    // and the PDF stays a sensible size. `opaque` stores it as JPEG (photos), otherwise PNG.
    async imageFileToDataURL(file, maxSide, opaque) {
        const raw = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(new Error('The file could not be read.'));
            reader.readAsDataURL(file);
        });
        const img = await new Promise((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error('That file is not an image this browser can show.'));
            el.src = raw;
        });
        const w = img.naturalWidth, h = img.naturalHeight;
        if (!w || !h) return raw;
        const isSvg = file.type === 'image/svg+xml';
        const scale = isSvg ? maxSide / Math.max(w, h) : Math.min(1, maxSide / Math.max(w, h));
        if (!isSvg && scale === 1 && raw.length < 1200000) return raw;

        const canvas = document.createElement('canvas');
        canvas.width = Math.round(w * scale);
        canvas.height = Math.round(h * scale);
        const ctx = canvas.getContext('2d');
        if (opaque) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); }
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        return opaque ? canvas.toDataURL('image/jpeg', 0.9) : canvas.toDataURL('image/png');
    },

    downloadBlob(name, blob) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
};
