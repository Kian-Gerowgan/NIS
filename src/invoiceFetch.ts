// "Fetch invoices": looks at the invoice files in your Google Drive folders and proposes one invoice
// per file that is not in the app yet. A proposal is filled as far as the file allows: number and
// name from the file name or the subfolder, date, total and currency from the text of the file.
// A scan has no text, so its fields stay empty. Nothing is entered before you confirm it.
import type { Currency, Data, InvoiceRecord } from './types';
import { CURRENCIES } from './types';
import type { Loaded } from './importers';
import { norm, parseAmount, parseDate } from './util';

export interface InvoiceFile { id: string; name: string; side: InvoiceRecord['side']; /** Subfolders below the configured folder. */ sub: string[]; }
export interface Proposal {
  /** Drive id of the file the proposal was read from. */
  id: string;
  /** All files of this invoice (the same invoice as Excel and as PDF, say). */
  fileIds: string[];
  fileName: string;
  folder: string;
  side: InvoiceRecord['side'];
  party: string;
  number: string;
  date: string;
  currency: Currency;
  gross: string;
  /** What could be read from the file itself. */
  read: ('date' | 'total' | 'currency')[];
  /** A proforma: listed, but left out of every total. */
  proforma: boolean;
  /** An invoice in the app that looks like the same one (same amount and name or date). */
  likely?: string;
  /** Why nothing was read, when that is the case. */
  problem?: string;
  cancelled: boolean;
}

export const INVOICE_FILE = /\.(pdf|xlsx?|csv|jpe?g|png)$/i;
const READABLE = /\.(pdf|xlsx?|csv)$/i;
const base = (name: string) => name.replace(/\.[^.]+$/, '');
const rank = (name: string) => (/\.xlsx?$/i.test(name) ? 0 : /\.csv$/i.test(name) ? 1 : /\.pdf$/i.test(name) ? 2 : 3);

/** Files that belong to one invoice (same folder, same name, different format), the best readable one first. */
export function groupFiles(files: InvoiceFile[]): InvoiceFile[][] {
  const groups = new Map<string, InvoiceFile[]>();
  for (const f of files) {
    const k = `${f.side}|${f.sub.join('/')}|${norm(base(f.name))}`;
    groups.set(k, [...(groups.get(k) || []), f]);
  }
  return [...groups.values()].map(g => g.sort((a, b) => rank(a.name) - rank(b.name)));
}

/** "<number>_<name>" in the file name; a supplier's subfolder gives the name of a creditor. */
export function fromName(f: InvoiceFile): { number: string; party: string; cancelled: boolean } {
  const b = base(f.name).trim();
  const cancelled = /cancel|storn|void/i.test(b);
  const clean = b.replace(/[\s_-]*\(?\b(cancell?ed|storniert|storno|void)\b\)?/gi, '').trim();
  const i = clean.indexOf('_');
  const number = (i > 0 ? clean.slice(0, i) : /\d/.test(clean) && !/\s/.test(clean) ? clean : '').trim();
  const rest = (i > 0 ? clean.slice(i + 1) : number ? '' : clean).replace(/_/g, ' ').trim();
  const party = f.side === 'creditor' && f.sub.length ? f.sub[0] : rest;
  return { number, party, cancelled };
}

const TOTAL_LABELS = [/grand\s*total/i, /total\s*(amount\s*)?due|amount\s*due|balance\s*due/i, /invoice\s*total|total\s*amount|gesamtbetrag|rechnungsbetrag|endbetrag/i, /\btotal\b|\bgesamt\b|\bsumme\b/i];
const NOT_TOTAL = /sub\s*-?total|zwischensumme|total\s*(qty|quantity|weight|pieces|pcs|cartons|packages|net\s*weight|gross\s*weight)/i;
const DATE_LABEL = /(invoice|rechnungs?)\s*-?\s*(date|datum)|\bdate\b|\bdatum\b/i;
const NOT_DATE = /due|fällig|delivery|liefer|ship|order|bestell|valid|expiry/i;
/** A date label that is not the invoice date ("Due Date", "Delivery Date"), and the print date of a blank form. */
const OTHER_DATE = /(due|fällig\w*|delivery|liefer\w*|ship\w*|order|bestell\w*|valid\w*|expiry)\s*-?\s*(date|datum)|e-?form\b.*$/gi;
/** Some PDFs print a word in pieces ("D  EC  06, 2024"): a single letter and the two after it are put together again. */
const joinLetters = (s: string) => s.replace(/\b([A-Za-z])\s{1,2}([A-Za-z]{2})\b/g, '$1$2');
// A date written year first (2026/12/30) is tried before the day-first form, and neither may start inside a longer number:
// otherwise "2026/12/30" is read from its middle as 26/12/30.
const DATE_IN_TEXT = /((?<!\d)\d{4}[./-]\d{1,2}[./-]\d{1,2}(?!\d)|(?<![\d./-])\d{1,2}[./-]\d{1,2}[./-]\d{2,4}(?!\d)|\d{1,2}[\s-][A-Za-z]{3}[a-z]*[\s-,]+\d{2,4}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[.\s]+\d{1,2}(?:st|nd|rd|th)?\s*,?\s*\d{4})/i;
const AMOUNT_IN_TEXT = /\d{1,3}(?:[,.']\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?/g;
/** A total converted into another currency is not the invoice's total. */
const CONVERTED = /exchange\s*rate|wechselkurs|umrechnung|equivalent|gegenwert/i;
const WORDS: [RegExp, Currency][] = [[/\beuros?\b/i, 'EUR'], [/\bdirhams?\b/i, 'AED'], [/\b(us\s*)?dollars?\b/i, 'USD'], [/\bpounds?\s*sterling\b/i, 'GBP'], [/\byuan\b|\brenminbi\b/i, 'CNY']];
const SYMBOL: [RegExp, Currency][] = [[/€/, 'EUR'], [/£/, 'GBP'], [/\$/, 'USD'], [/¥|RMB/, 'CNY'], [/\bDhs?\b|د\.إ/, 'AED']];

const currencyIn = (s: string): Currency | undefined => {
  const m = s.match(new RegExp(`\\b(${CURRENCIES.join('|')})\\b`));
  if (m) return m[1] as Currency;
  return SYMBOL.find(([re]) => re.test(s))?.[1] || WORDS.find(([re]) => re.test(s))?.[1];
};
const saneDate = (d: string | null) => (d && d >= '2015-01-01' && d <= '2099-12-31' ? d : null);

/** Each line of the file as its cells: a table row, or a PDF line split where the gaps are. */
function cellsOf(loaded: Loaded): unknown[][] {
  if (loaded.kind === 'pdf') return loaded.lines.map(l => l.split(/\s{2,}/));
  return loaded.rows.filter(r => r.some(c => c !== '' && c != null));
}

/** Date, total and currency as far as the text of the file shows them. */
export function readInvoiceText(loaded: Loaded): { date?: string; gross?: number; currency?: Currency; proforma?: boolean } {
  const rows = cellsOf(loaded);
  const text = (r: unknown[]) => r.map(c => (c instanceof Date ? '' : String(c ?? ''))).join('  ');
  const out: { date?: string; gross?: number; currency?: Currency; proforma?: boolean } = {};
  out.proforma = rows.slice(0, 12).some(r => /pro\s*-?\s*forma/i.test(text(r)));

  // Total: the line with the strongest label wins; within it the last number counts.
  for (const label of TOTAL_LABELS) {
    for (let i = rows.length - 1; i >= 0 && out.gross == null; i--) {
      const t = text(rows[i]);
      if (!label.test(t) || NOT_TOTAL.test(t) || CONVERTED.test(t)) continue;
      // A spreadsheet holds the amount as a number of its own; in a PDF it is read from the text after the label.
      const cells = rows[i].filter(c => typeof c === 'number' && isFinite(c)) as number[];
      const after = t.slice(t.search(label)).replace(DATE_IN_TEXT, ' ').replace(/\d+(?:[.,]\d+)?\s*%/g, ' ');
      const nums = (cells.length ? cells : (after.match(AMOUNT_IN_TEXT) || []).map(x => parseAmount(x)).filter((n): n is number => n != null)).filter(n => Math.abs(n) >= 0.01);
      if (!nums.length) continue;
      out.gross = Math.round(Math.abs(nums[nums.length - 1]) * 100) / 100;
      out.currency = currencyIn(t) || currencyIn(text(rows[i - 1] || [])) || currencyIn(text(rows[i + 1] || []));
    }
    if (out.gross != null) break;
  }

  // Date: a line that names the invoice date, else the first date in the file.
  const dateIn = (r: unknown[]) => {
    for (const c of r) { const d = saneDate(c instanceof Date ? parseDate(c) : null); if (d) return d; }
    const m = text(r).match(DATE_IN_TEXT) || joinLetters(text(r)).match(DATE_IN_TEXT);
    return m ? saneDate(parseDate(m[1])) : null;
  };
  for (let i = 0; i < rows.length && !out.date; i++) {
    const t = text(rows[i]);
    // The label counts when it is not one of the other dates; a word like "Delivery" elsewhere in the line does not rule it out.
    if (!DATE_LABEL.test(t.replace(OTHER_DATE, ' '))) continue;
    // The date stands in the line itself or in one of the two below it (a table head, then its values).
    const below = (n: number) => { const s = text(rows[i + n] || []); return s.replace(OTHER_DATE, '') !== s ? null : dateIn(rows[i + n] || []); };
    out.date = dateIn(rows[i].map(c => (c instanceof Date ? c : String(c ?? '').replace(OTHER_DATE, ' ')))) || below(1) || below(2) || undefined;
  }
  for (let i = 0; i < Math.min(rows.length, 60) && !out.date; i++) if (!NOT_DATE.test(text(rows[i]))) out.date = dateIn(rows[i]) || undefined;

  if (!out.currency) {
    const counts = new Map<Currency, number>();
    rows.forEach(r => { const c = currencyIn(text(r)); if (c) counts.set(c, (counts.get(c) || 0) + 1); });
    out.currency = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  }
  return out;
}

export const canRead = (name: string) => READABLE.test(name);

/** The subfolders to leave out, from the field in Settings: names apart by commas. A pasted path counts by its last folder, quotes are dropped. */
export const skipNames = (skip?: string) => (skip || '').split(',')
  .map(s => s.replace(/["']/g, '').trim().replace(/[\\/]+$/, '').split(/[\\/]/).pop()!.trim().toLowerCase()).filter(Boolean);

/** A proforma by its file name: "PI", "Proforma" or "Pro-forma" standing as a word of its own ("PI2173", "Sample PI - …"). */
export const proformaName = (name: string) => /(^|[^a-z])(pi|pro[\s-]?forma)([^a-z]|$)/i.test(name);

const first = (s: string) => norm(s).split(' ')[0];
/** An invoice already in the app with the same amount and the same name or date: most likely this one, entered under another number. */
export function likelySame(d: Data, p: { side: InvoiceRecord['side']; party: string; date: string; gross: string }): InvoiceRecord | undefined {
  const g = Math.abs(parseAmount(p.gross) ?? 0);
  if (!g) return undefined;
  return (d.invoiceBook || []).find(i => i.side === p.side && Math.abs(Math.abs(i.gross) - g) < 0.015
    && ((!!first(p.party) && first(i.party) === first(p.party)) || (!!p.date && i.date === p.date)));
}

/** True when the invoice of these files is in the app already: fetched before, set aside, or entered with the same number. */
export function invoiceKnown(d: Data, group: InvoiceFile[]): boolean {
  const ids = new Set(group.map(f => f.id));
  if ((d.settings.seenInvoiceFiles || []).some(id => ids.has(id))) return true;
  const book = d.invoiceBook || [];
  if (book.some(i => i.sourceFileId && ids.has(i.sourceFileId))) return true;
  const n = fromName(group[0]);
  const key = norm(n.number).replace(/\s/g, '');
  if (key.length < 3) return false;
  return book.some(i => i.side === group[0].side && norm(i.number).replace(/\s/g, '') === key
    && (group[0].side === 'debitor' || !n.party || norm(i.party).split(' ')[0] === norm(n.party).split(' ')[0]));
}

/** The name as it is already written in the app, when the file's name is the same one in another spelling. */
function knownParty(d: Data, side: InvoiceRecord['side'], party: string): string {
  const k = norm(party);
  if (!k) return party;
  const names = [...new Set((d.invoiceBook || []).filter(i => i.side === side).map(i => i.party))];
  return names.find(n => norm(n) === k) || names.find(n => norm(n).startsWith(k) || k.startsWith(norm(n))) || party;
}

export function propose(d: Data, group: InvoiceFile[], loaded?: Loaded, problem?: string): Proposal {
  const f = group[0];
  const n = fromName(f);
  const r = loaded ? readInvoiceText(loaded) : {};
  const read: Proposal['read'] = [];
  if (r.date) read.push('date');
  if (r.gross != null) read.push('total');
  if (r.currency) read.push('currency');
  const p: Proposal = {
    id: f.id, fileIds: group.map(x => x.id), fileName: f.name, folder: f.sub.join(' / '), side: f.side,
    party: knownParty(d, f.side, n.party), number: n.number,
    date: r.date || '', currency: r.currency || 'USD', gross: r.gross != null ? String(r.gross) : '',
    read, problem, cancelled: n.cancelled, proforma: !!r.proforma || /^(pi|proforma)[\s_-]/i.test(f.name),
  };
  const same = likelySame(d, p);
  if (same) p.likely = `${same.number || 'no number'} · ${same.date}`;
  return p;
}

export const proposalReady = (p: Proposal) => !!p.party.trim() && !!p.date && (parseAmount(p.gross) ?? 0) !== 0;
