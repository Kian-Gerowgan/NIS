// Review › Entries to fix: invoices already in the app that look wrong. The app only points at them;
// you correct the invoice, or say that it is right, and the line leaves the list.
import type { Data, InvoiceRecord } from './types';
import { norm } from './util';

export interface InvoiceIssue { /** Invoice and kind of problem: what "It is right" remembers. */ key: string; invoice: InvoiceRecord; text: string }

/** Invoices dated before this year are taken for a reading mistake. */
const FIRST_YEAR = 2024;
/** A payment this many days before the invoice date is worth a look. */
const EARLY_DAYS = 30;

const realDate = (s: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
  if (!m) return false;
  const t = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return t.getUTCMonth() === +m[2] - 1 && t.getUTCDate() === +m[3];
};
const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 864e5);
const key = (s: string) => norm(s).replace(/\s/g, '');
const first = (s: string) => norm(s).split(' ')[0];

export function invoiceIssues(d: Data): InvoiceIssue[] {
  const book = d.invoiceBook || [];
  const right = new Set(d.settings.checkedInvoices || []);
  const out: InvoiceIssue[] = [];
  const add = (i: InvoiceRecord, kind: string, text: string) => { if (!right.has(`${i.id}:${kind}`)) out.push({ key: `${i.id}:${kind}`, invoice: i, text }); };
  book.forEach((i, n) => {
    if (!realDate(i.date)) add(i, 'date', `Date not possible: ${i.date || 'empty'}`);
    else if (+i.date.slice(0, 4) < FIRST_YEAR) add(i, 'old', `Date looks too old: ${i.date}`);
    if (!i.number.trim() && !i.cancelled) add(i, 'number', 'No invoice number');
    const paid = [...(i.payments || []).map(p => p.date), i.paidDate].filter((x): x is string => !!x && realDate(x)).sort()[0];
    if (paid && realDate(i.date) && days(paid, i.date) > EARLY_DAYS) add(i, 'early', `Paid ${days(paid, i.date)} days before its date`);
    // The same invoice entered twice: same side, amount and currency (a refund has the opposite sign and is not one), and the same number or the same name on the same day. The later entry is the one listed.
    const twin = book.slice(0, n).find(j => j.side === i.side && j.currency === i.currency && Math.abs(j.gross - i.gross) < 0.015 && !!i.gross
      && ((key(i.number).length >= 3 && key(i.number) === key(j.number)) || (!!first(i.party) && first(i.party) === first(j.party) && i.date === j.date)));
    if (twin) add(i, 'twice', `Looks like the same invoice as ${twin.number || 'no number'} · ${twin.party}`);
  });
  return out;
}
