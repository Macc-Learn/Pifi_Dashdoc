// A small CSV reader and writer (RFC 4180): quoted fields, doubled quotes, and line breaks inside a field.

const BOM = '﻿';

function cell(value) {
    const text = value === undefined || value === null ? '' : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

// rows: an array of arrays. The BOM lets Excel open the file as UTF-8.
function stringify(rows) {
    return BOM + rows.map(row => row.map(cell).join(',')).join('\r\n') + '\r\n';
}

function parse(input) {
    const text = String(input).replace(/^﻿/, '');
    const rows = [];
    let row = [];
    let field = '';
    let quoted = false;
    let touched = false; // anything seen on this row yet?

    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (quoted) {
            if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
            else if (c === '"') quoted = false;
            else field += c;
        } else if (c === '"') {
            quoted = true;
            touched = true;
        } else if (c === ',') {
            row.push(field);
            field = '';
            touched = true;
        } else if (c === '\n' || c === '\r') {
            if (c === '\r' && text[i + 1] === '\n') i++;
            if (touched || field) { row.push(field); rows.push(row); }
            row = [];
            field = '';
            touched = false;
        } else {
            field += c;
            touched = true;
        }
    }
    if (touched || field) { row.push(field); rows.push(row); }
    return rows;
}

// Turn rows (header first) into objects keyed by column name.
function toObjects(rows) {
    const [header, ...body] = rows;
    if (!header) return [];
    return body.map(values => Object.fromEntries(header.map((name, i) => [name, values[i] ?? ''])));
}

module.exports = { stringify, parse, toObjects };
