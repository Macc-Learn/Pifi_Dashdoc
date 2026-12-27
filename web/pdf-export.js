// Page sizes and the PDF download.
import { drawSheet } from './draw-sheet.js';
import { Utils } from './utils.js';

export const PdfExport = (() => {
    const SHEET_W = 1536;

    // Sizes in inches, always landscape. The sheet keeps its 1536px width and takes the page's proportions.
    const PAGES = {
        wide: { label: 'Widescreen 3:2 (15 x 10 in)', w: 15, h: 10 },
        letter: { label: 'US Letter landscape (11 x 8.5 in)', w: 11, h: 8.5 },
        a4: { label: 'A4 landscape (297 x 210 mm)', w: 11.693, h: 8.268 }
    };

    function sheetHeight(pageKey) {
        const page = PAGES[pageKey] || PAGES.wide;
        return Math.floor(SHEET_W * page.h / page.w);
    }

    // The PDF library is only fetched when the first PDF is made.
    let library = null;
    function loadLibrary() {
        library ??= new Promise((resolve, reject) => {
            const el = document.createElement('script');
            el.src = 'jspdf.umd.min.js';
            el.onload = () => resolve(window.jspdf.jsPDF);
            el.onerror = () => { library = null; reject(new Error('the PDF library could not be loaded. Check your internet connection.')); };
            document.head.appendChild(el);
        });
        return library;
    }

    // Draw an unscaled copy of the sheet at high resolution, place it on a single PDF page, and lay
    // invisible text over it so the words can be selected and searched.
    async function build(sheet, pageKey, title) {
        const page = PAGES[pageKey] || PAGES.wide;
        const jsPDF = await loadLibrary();

        const stage = document.getElementById('exportStage');
        const copy = sheet.cloneNode(true);
        copy.removeAttribute('id');
        copy.style.transform = 'none';
        copy.classList.add('exporting');
        stage.replaceChildren(copy);

        try {
            await Promise.all(['400', '500', '600', '700', '800'].map(w => document.fonts.load(`${w} 16px "Open Sans"`)).concat(document.fonts.load('46px "Allura"')));
            await Promise.all([...copy.querySelectorAll('img')].map(img => img.decode()));
            const { canvas, words } = await drawSheet(copy, 2.5);
            const pdf = new jsPDF({ orientation: 'landscape', unit: 'in', format: [page.w, page.h], compress: true });
            pdf.setProperties({ title });
            pdf.addImage(canvas.toDataURL('image/jpeg', 0.93), 'JPEG', 0, 0, page.w, page.h, undefined, 'FAST');
            const inch = page.w / SHEET_W;
            pdf.setFont('helvetica');
            for (const word of words) {
                pdf.setFontSize(word.size * inch * 72);
                pdf.text(word.text, word.x * inch, word.y * inch, { renderingMode: 'invisible' });
            }
            return pdf.output('blob');
        } finally {
            stage.replaceChildren();
        }
    }

    async function download(sheet, pageKey, fileName, title) {
        Utils.downloadBlob(fileName, await build(sheet, pageKey, title || fileName));
    }

    return { PAGES, sheetHeight, download };
})();
