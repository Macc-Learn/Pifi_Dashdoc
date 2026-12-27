// The blank invoice every "+ New" starts from (and "Clear form" returns to). The company block
// and logo are filled in from Set Company, and the number from the Pi.

import { Utils } from './utils.js';

export function defaultState() {
    const today = new Date();
    const later = new Date(today);
    later.setDate(later.getDate() + 30);

    return {
        page: 'wide',

        logo: '',
        company: { name: '', tagline: '', contact: '' },

        doc: {
            title: 'INVOICE',
            number: '',
            date: Utils.isoDate(today),
            validLabel: 'Valid Through',
            validThrough: Utils.isoDate(later)
        },

        billTo: { label: 'BILL TO', text: '' },
        location: { label: 'PROJECT LOCATION', text: '' },

        description: { heading: 'PROJECT DESCRIPTION', text: '' },

        items: [{ title: '', details: '', amount: 0 }],

        currency: '$',
        tax: { label: 'Sales Tax', rate: 6.625 },

        notes: { heading: 'NOTES:', text: '' },
        thanks: { script: 'Thank you', line: 'for the opportunity to earn your business!' },

        design: { heading: 'DESIGN', image: '', fit: 'cover' },
        plan: { heading: 'LAYOUT PLAN', image: '' },
        scope: { heading: 'SCOPE OF WORK', items: [] },
        footer: ''
    };
}
