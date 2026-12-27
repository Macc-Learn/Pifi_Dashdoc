// Messages and questions. A page inside PiFi can't use the browser's own confirm() box.
import { Utils } from './utils.js';

export function toast(message, isError) {
    const el = document.getElementById('toast');
    el.textContent = message;
    el.className = 'show' + (isError ? ' error' : '');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { el.className = ''; }, isError ? 6000 : 3000);
}

// Resolves true when the action button is pressed.
export function ask(question, action, danger = true) {
    return new Promise(resolve => {
        const opener = document.activeElement;
        const overlay = document.createElement('div');
        overlay.className = 'modal-backdrop asking';
        overlay.innerHTML = `
            <div class="modal ask" role="alertdialog" aria-modal="true" aria-labelledby="askText">
                <p id="askText">${Utils.esc(question)}</p>
                <div class="modal-foot">
                    <button type="button" class="btn" data-answer="no">Cancel</button>
                    <button type="button" class="btn ${danger ? 'danger-fill' : 'primary'}" data-answer="yes">${Utils.esc(action)}</button>
                </div>
            </div>`;
        const done = yes => {
            overlay.remove();
            document.removeEventListener('keydown', onKey, true);
            if (opener && opener.focus) opener.focus();
            resolve(yes);
        };
        const onKey = ev => { if (ev.key === 'Escape') { ev.stopPropagation(); done(false); } };
        document.addEventListener('keydown', onKey, true);
        overlay.addEventListener('click', ev => {
            const btn = ev.target.closest('[data-answer]');
            if (btn) done(btn.dataset.answer === 'yes');
            else if (ev.target === overlay) done(false);
        });
        document.body.appendChild(overlay);
        overlay.querySelector('[data-answer="no"]').focus();
    });
}
