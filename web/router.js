// The local version had four pages with addresses like /invoices/<id>?edit=1. Inside PiFi there is one
// page (leaving it would close the app), so the same addresses now choose which view is shown.

export const Router = {
    here: '/invoices',  // the address being shown; a view may correct it (a new draft gets an id)
    leaving: null,      // async () => false to stay on the current view
    back: null,         // the invoice to return to from Set Company and Items
    show: null,         // set by main.js

    async go(address) {
        if (Router.leaving && !(await Router.leaving())) return;
        Router.leaving = null;
        const url = new URL(address, 'http://app');
        if (url.searchParams.has('return')) Router.back = Router.here;
        else if (!url.searchParams.has('welcome')) Router.back = null;
        Router.here = address;
        await Router.show(url.pathname, url.searchParams);
    }
};
