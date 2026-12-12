# NFI – Nexium Financial Intelligence

The first app of the Nexium Intelligence Suite (NIS); the repository and the URL carry the name of the suite. Formerly "Nexium Ledger": the Drive folder keeps that name.

A personal ledger for the Nexium Wio accounts (AED, USD, EUR) and the company debit card: import bank statements, mark every transaction as **business** or **private**, and see spending, fees and balances at a glance.

- **App:** served by GitHub Pages under `/NIS/` (installable on phone and desktop)
- **Data:** stored in the owner's Google Drive (`Nexium Ledger` folder), never in this repository.

## Development

```bash
npm install
npm run dev      # http://localhost:5181/NIS/
npm run build
```

Every push to `main` is built and published to GitHub Pages by `.github/workflows/deploy.yml`.

## Importing

- **Excel ledger** (the old manual sheet with `Betreff / Land / Datum / PI #`, a business group and a private group): recognised automatically; each column group can be mapped to an account.
- **Bank CSV / Excel exports:** columns are detected from their headings and can be adjusted before importing.
- **PDF statements:** best effort — lines that start with a date and contain an amount. Check the preview.

Duplicates (same account, date, amount and counterparty) are skipped.
