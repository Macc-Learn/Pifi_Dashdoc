# PiFi_InvoiceApp (Quick Invoice for PiFi)

Make widescreen invoices, record payments and download PDFs from the
[PiFi](https://github.com/Macc-Learn/PiFi_Runtime) Shell on your phone or computer.
Invoices are CSV files and pictures are image files, all stored on your Raspberry Pi.

This is the PiFi version of the local Quick Invoice app. Same data files, same invoice
layout, same PDF.

> Experimental, like PiFi itself. Every paired phone can see and change every invoice.

## Install on your Pi

`PIFI_HOME` is your PiFi data folder: `pifi-data` inside your PiFi_Runtime folder in dev
mode, or `/var/lib/pifi`. Run these as the user that runs PiFi.

```bash
cd "$PIFI_HOME/registered-apps"
git clone https://github.com/Macc-Learn/PiFi_InvoiceApp invoices   # the folder MUST be named "invoices"
cd invoices
npm ci --omit=dev
```

Then restart the PiFi daemon, or run `pifi reload` and `pifi start invoices`. Outside dev
mode, first paste the output of `pifi hash invoices` into `invoices/pifi.json` as `"hash"`.

**Updating:** `git pull --autostash`, `npm ci --omit=dev`, a new hash if you use one, then
`pifi reload` and `pifi restart invoices`. Your invoices are outside the app folder and
are never touched.

## Bring your invoices from the local version

The files are the same, so copying the *contents* of `STORAGE DATA` is all it takes. Do it
with the app stopped, before you make invoices on the Pi:

```bash
pifi stop invoices
mkdir -p "$PIFI_HOME/app-data/invoices"
cp -r "STORAGE DATA/." "$PIFI_HOME/app-data/invoices/"
pifi start invoices
```

To back up, copy that same folder somewhere else.

## What is different from the local version

- **No Print button.** PiFi doesn't let app pages open the print dialog. Download the PDF
  and print that. Its text can be selected and searched.
- **Works on a phone:** the form and the preview take turns, and lists become cards.
- **Several devices:** a change on one phone refreshes the invoice list on the others. If
  two people edit the same invoice, the last one to press Complete wins.
- **Bad connections:** a save or payment is repeated if the connection drops, and the Pi
  makes sure it is only recorded once.
- Drafts still autosave, about a second after you stop typing.

## Data

In `$PIFI_HOME/app-data/invoices/`: `company.csv`, `items.csv`, `invoices/<id>.csv`,
`drafts/<id>.csv` and `images/`. Each invoice is a header row and one data row, so it opens
in Excel. Totals, the balance and the status are worked out again on every save.

## How it is built

- `server/` runs on the Pi. The `*-store.js`, `csv.js`, `images.js` and `storage.js` files come
  from the local version; `api.js` holds its routes; `transport.js` carries them over PiFi,
  splitting anything larger than one PiFi message.
- `web/` is one static page. `draw-sheet.js` draws the invoice for the PDF.

```bash
npm install
npm test             # the real server against a stand-in for PiFi
npm run build:web    # builds the page into dist/
PIFI_RUNTIME=../PiFi_Runtime npm run smoke:browser   # everything together in headless Chromium
```

## Publish the web page

`.github/workflows/pages.yml` tests, builds and publishes on every push to `main`. One-time:
**Settings → Pages → Source: GitHub Actions**, *before* the first push if you can. The page is
then at `https://macc-learn.github.io/PiFi_InvoiceApp/`, the `frontend` in `pifi.json`.

The page holds no invoice data: that only travels between your Pi and your phone.

## License

MIT. Includes jsPDF (MIT) and the fonts Open Sans and Allura (SIL Open Font License).
