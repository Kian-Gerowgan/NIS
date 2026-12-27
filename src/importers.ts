// Turns uploaded files into draft transactions the user checks before importing:
//  - the existing Excel ledger (columns Betreff / Land / Datum / PI # / a business group … / a private group …)
//  - any bank CSV or Excel export (columns detected by their headings, adjustable)
//  - PDF statements (text lines that start with a date and contain an amount; best effort)
import type { Account, Currency, RefEntry } from './types';
import { CURRENCIES, rateOf } from './types';
import { parseAmount, parseDate } from './util';

export interface Draft {
  key: string;
  date: string;
  counterparty: string;
  note?: string;
  pi?: string;
  amount: number;
  currency: Currency;
  chargedAed?: number;
  fee?: number;
  /** Fees already split by kind (Wio statements). */
  txFee?: number;
  fxFee?: number;
  feeNative?: number;
  ref?: string;
  internal?: boolean;
  accountId: string;
  balance?: number;
  include: boolean;
}

export type Loaded =
  | { kind: 'table'; rows: unknown[][]; sheet: string; sheets: string[]; wb?: any }
  | { kind: 'pdf'; lines: string[] };

export async function loadFile(file: File, sheetName?: string, /** opens a protected PDF; never stored */ password?: string): Promise<Loaded> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.pdf') || file.type === 'application/pdf') return { kind: 'pdf', lines: await pdfLines(file, password) };
  const XLSX: any = await import('xlsx');
  const buf = await file.arrayBuffer();
  const wb = name.endsWith('.csv') || name.endsWith('.txt')
    ? XLSX.read(new TextDecoder().decode(buf), { type: 'string', raw: true })
    : XLSX.read(buf, { type: 'array', cellDates: true });
  const sheets: string[] = wb.SheetNames;
  const sheet = sheetName && sheets.includes(sheetName) ? sheetName : bestSheet(XLSX, wb);
  const rows: unknown[][] = XLSX.utils.sheet_to_json(wb.Sheets[sheet], { header: 1, raw: true, defval: '' });
  return { kind: 'table', rows, sheet, sheets, wb };
}

function bestSheet(XLSX: any, wb: any): string {
  let best = wb.SheetNames[0], bestN = -1;
  for (const s of wb.SheetNames) {
    const ref = wb.Sheets[s]['!ref'];
    const n = ref ? XLSX.utils.decode_range(ref).e.r : 0;
    if (n > bestN) { best = s; bestN = n; }
  }
  return best;
}

const str = (v: unknown) => (v == null ? '' : v instanceof Date ? v.toISOString() : String(v)).trim();

/* ---------------- Excel ledger (the existing manual sheet) ---------------- */

export interface LedgerGroup { name: string; cols: Partial<Record<Currency, number>>; comment?: number; fee?: number; }
export interface LedgerLayout { header: number; subject: number; land?: number; date: number; pi?: number; groups: LedgerGroup[]; }

export function detectLedger(rows: unknown[][]): LedgerLayout | null {
  for (let h = 0; h < Math.min(rows.length, 30); h++) {
    const r = rows[h].map(c => str(c).toLowerCase());
    const subject = r.findIndex(c => c === 'betreff');
    const date = r.findIndex(c => c === 'datum');
    if (subject < 0 || date < 0) continue;
    const groups: LedgerGroup[] = [];
    let cur: (LedgerGroup & { closed?: boolean }) | null = null;
    r.forEach((c, i) => {
      const up = c.toUpperCase();
      if ((CURRENCIES as string[]).includes(up)) {
        if (!cur || cur.closed) { cur = { name: groupName(rows[h - 1], i) || `Group ${groups.length + 1}`, cols: {} }; groups.push(cur); }
        cur.cols[up as Currency] = i;
      } else if (cur && c.startsWith('comment')) { cur.comment = i; cur.closed = true; }
      else if (cur && c.startsWith('fee')) { cur.fee = i; cur.closed = true; }
    });
    if (!groups.length) continue;
    return { header: h, subject, date, land: idx(r, 'land'), pi: r.findIndex(c => c.startsWith('pi')) >= 0 ? r.findIndex(c => c.startsWith('pi')) : undefined, groups };
  }
  return null;
}
const idx = (r: string[], k: string) => { const i = r.indexOf(k); return i >= 0 ? i : undefined; };
function groupName(row: unknown[] | undefined, col: number) {
  if (!row) return '';
  for (let i = col; i >= Math.max(0, col - 4); i--) { const s = str(row[i]); if (s) return s; }
  return '';
}

/** Where each column group goes: "bank" = the bank account of the same currency, or a fixed account id. */
export type GroupTarget = 'bank' | string;

// A column group of the Excel is the company's when its heading says so; a later group with another heading
// (a person's name, say) is the private one.
const BUSINESS_GROUP = /wio|nexium|bank|business|company|firma/i;
export function defaultTargets(layout: LedgerLayout, accounts: Account[]): GroupTarget[] {
  const card = accounts.find(a => a.kind === 'card');
  return layout.groups.map((g, i) => (BUSINESS_GROUP.test(g.name) || (i === 0 && !/privat|card|karte/i.test(g.name)) ? 'bank' : card?.id || 'bank'));
}

export function parseLedger(rows: unknown[][], L: LedgerLayout, targets: GroupTarget[], accounts: Account[]): Draft[] {
  const out: Draft[] = [];
  for (let i = L.header + 1; i < rows.length; i++) {
    const r = rows[i];
    const date = parseDate(r[L.date]);
    const subject = str(r[L.subject]);
    if (!date || !subject) continue;
    const land = L.land != null ? str(r[L.land]) : '';
    const pi = L.pi != null ? str(r[L.pi]) : '';
    L.groups.forEach((g, gi) => {
      const comment = g.comment != null ? str(r[g.comment]) : '';
      const fee = g.fee != null ? parseAmount(r[g.fee]) : null;
      (Object.keys(g.cols) as Currency[]).forEach((cur, ci) => {
        const amount = parseAmount(r[g.cols[cur]!]);
        if (amount == null || amount === 0) return;
        const target = targets[gi];
        const acc = target === 'bank'
          ? accounts.find(a => a.kind === 'bank' && a.currency === cur) || accounts.find(a => a.kind === 'bank')
          : accounts.find(a => a.id === target);
        out.push({
          key: `${i}-${gi}-${cur}`, date, counterparty: subject,
          note: [comment, land].filter(Boolean).join(' · ') || undefined, pi: pi || undefined,
          amount, currency: cur, fee: ci === 0 && fee ? Math.abs(fee) : undefined,
          accountId: acc?.id || accounts[0]?.id || '', include: true,
        });
      });
    });
  }
  return out;
}

/** The company's group = business, the other group = private (default; adjustable in the import screen). */
export const defaultGroupTypes = (L: LedgerLayout): ('B' | 'P')[] => L.groups.map((g, i) => (/privat/i.test(g.name) || (i > 0 && !BUSINESS_GROUP.test(g.name) && !/card|karte/i.test(g.name)) ? 'P' : 'B'));

/** Reads the Excel ledger as a reference list (not as transactions). */
export function parseReference(rows: unknown[][], L: LedgerLayout, groupTypes: ('B' | 'P')[]): RefEntry[] {
  const out: RefEntry[] = [];
  const seen = new Map<string, number>();
  for (let i = L.header + 1; i < rows.length; i++) {
    const r = rows[i];
    const date = parseDate(r[L.date]);
    const subject = str(r[L.subject]);
    if (!date || !subject) continue;
    const pi = L.pi != null ? str(r[L.pi]) : '';
    const land = L.land != null ? str(r[L.land]) : '';
    L.groups.forEach((g, gi) => {
      const comment = g.comment != null ? str(r[g.comment]) : '';
      const fee = g.fee != null ? parseAmount(r[g.fee]) : null;
      (Object.keys(g.cols) as Currency[]).forEach(cur => {
        const amount = parseAmount(r[g.cols[cur]!]);
        if (amount == null || amount === 0) return;
        // Stable id from the content, so re-uploading an updated Excel keeps existing rows.
        const base = `${date}|${subject.toLowerCase()}|${amount.toFixed(2)}|${cur}`;
        const n = (seen.get(base) || 0) + 1;
        seen.set(base, n);
        out.push({
          id: 'ref-' + hash(base + '#' + n), date, subject, amount, currency: cur, type: groupTypes[gi] || 'B',
          pi: pi || undefined, note: [comment, land].filter(Boolean).join(' · ') || undefined, fee: fee ? Math.abs(fee) : undefined,
        });
      });
    });
  }
  return out;
}

/** Commission lines of the Excel: rows without a date where a private column holds a positive amount
 *  and the comment names it, e.g. "Commi Customer A" 1,200.00 USD or just "Customer B" 800.00 USD.
 *  Totals and balance lines (the owner's balance line, "… exchanged …") are left out. */
export function parseCommissions(rows: unknown[][], L: LedgerLayout, groupTypes: ('B' | 'P')[]): { label: string; amount: number; currency: Currency; row: number }[] {
  const out: { label: string; amount: number; currency: Currency; row: number }[] = [];
  const priv = L.groups.filter((_, i) => groupTypes[i] === 'P');
  for (let i = L.header + 1; i < rows.length; i++) {
    const r = rows[i];
    if (parseDate(r[L.date])) continue;
    for (const g of priv) {
      const label = g.comment != null ? str(r[g.comment]) : '';
      if (!label || /^[-\d.,\s]+$/.test(label) || /balance|exchanged|total|summe/i.test(label) || /^(USD|EUR|AED)\s*[-\d]/.test(label)) continue;
      for (const cur of Object.keys(g.cols) as Currency[]) {
        const v = parseAmount(r[g.cols[cur]!]);
        if (v && v > 0) out.push({ label, amount: Math.round(v * 100) / 100, currency: cur, row: i + 1 });
      }
    }
  }
  return out;
}

function hash(s: string) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/* ---------------- Generic bank CSV / Excel export ---------------- */

export const ROLES = ['date', 'desc', 'amount', 'debit', 'credit', 'currency', 'fee', 'balance', 'ref'] as const;
export type Role = typeof ROLES[number];
export const ROLE_LABEL: Record<Role, string> = {
  date: 'Date', desc: 'Description / counterparty', amount: 'Amount (signed)', debit: 'Money out', credit: 'Money in',
  currency: 'Currency', fee: 'Fee', balance: 'Balance', ref: 'Reference',
};
export type ColumnMap = Partial<Record<Role, number>>;

const PATTERNS: [Role, RegExp][] = [
  ['date', /^(transaction |posting |booking |value )?date|datum|buchungstag/i],
  ['debit', /debit|withdrawal|money out|paid out|^out$|soll|ausgang/i],
  ['credit', /credit|deposit|money in|paid in|^in$|haben|eingang/i],
  ['fee', /fee|charge|commission|gebühr/i],
  ['balance', /balance|saldo|running/i],
  ['currency', /^currency$|^ccy$|währung/i],
  ['amount', /amount|betrag|value/i],
  ['desc', /description|details|narrative|merchant|payee|counterparty|beneficiary|beschreibung|verwendungszweck|particulars|remarks|name/i],
  ['ref', /reference|^ref|invoice/i],
];

export function detectHeader(rows: unknown[][]): number {
  for (let i = 0; i < Math.min(rows.length, 40); i++) {
    const cells = rows[i].map(str).filter(Boolean);
    if (cells.length >= 3 && cells.some(c => /date|datum/i.test(c)) && cells.some(c => /amount|debit|credit|betrag|withdrawal|deposit/i.test(c))) return i;
  }
  return 0;
}

export function detectColumns(header: unknown[]): ColumnMap {
  const map: ColumnMap = {};
  header.forEach((h, i) => {
    const s = str(h);
    if (!s) return;
    for (const [role, re] of PATTERNS) {
      if (map[role] == null && re.test(s)) { map[role] = i; return; }
    }
  });
  if (map.debit != null || map.credit != null) { if (map.amount != null && (map.amount === map.debit || map.amount === map.credit)) delete map.amount; }
  return map;
}

export function parseGeneric(rows: unknown[][], header: number, map: ColumnMap, account: Account, invertSign: boolean): Draft[] {
  const out: Draft[] = [];
  for (let i = header + 1; i < rows.length; i++) {
    const r = rows[i];
    const date = map.date != null ? parseDate(r[map.date]) : null;
    if (!date) continue;
    let amount: number | null = null;
    if (map.amount != null) amount = parseAmount(r[map.amount]);
    if (amount == null && (map.debit != null || map.credit != null)) {
      const dv = map.debit != null ? parseAmount(r[map.debit]) : null;
      const cv = map.credit != null ? parseAmount(r[map.credit]) : null;
      if (dv || cv) amount = Math.abs(cv || 0) - Math.abs(dv || 0);
    }
    if (amount == null || amount === 0) continue;
    if (invertSign) amount = -amount;
    const cur = map.currency != null ? (str(r[map.currency]).toUpperCase() as Currency) : account.currency;
    const fee = map.fee != null ? parseAmount(r[map.fee]) : null;
    const bal = map.balance != null ? parseAmount(r[map.balance]) : null;
    out.push({
      key: String(i), date, counterparty: (map.desc != null ? str(r[map.desc]) : '') || 'Unknown',
      note: map.ref != null ? str(r[map.ref]) || undefined : undefined,
      amount, currency: (CURRENCIES as string[]).includes(cur) ? cur : account.currency,
      fee: fee ? Math.abs(fee) : undefined, balance: bal ?? undefined, accountId: account.id, include: true,
    });
  }
  return out;
}

/* ---------------- PDF statements (best effort) ---------------- */

export async function pdfLines(file: File, password?: string): Promise<string[]> {
  const pdfjs: any = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const workerUrl = (await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), ...(password ? { password } : {}) }).promise;
  const lines: string[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    const rows = new Map<number, { x: number; s: string }[]>();
    for (const it of content.items as any[]) {
      if (!it.str?.trim()) continue;
      const y = Math.round(it.transform[5] / 3) * 3;
      if (!rows.has(y)) rows.set(y, []);
      rows.get(y)!.push({ x: it.transform[4], s: it.str });
    }
    [...rows.entries()].sort((a, b) => b[0] - a[0]).forEach(([, parts]) => lines.push(parts.sort((a, b) => a.x - b.x).map(p => p.s).join('  ').replace(/\s{3,}/g, '  ').trim()));
  }
  return lines;
}

const DATE_RE = /^(\d{1,2}[./-]\d{1,2}[./-]\d{2,4}|\d{4}-\d{2}-\d{2}|\d{1,2}[\s-][A-Za-z]{3}[a-z]*[\s-]\d{2,4})/;
const AMT_RE = /\(?[-−]?\s?(?:AED|USD|EUR|GBP)?\s?\d{1,3}(?:[,.' ]\d{3})*[.,]\d{2}\)?(?:\s?(?:CR|DR))?/g;

/** Lines that start with a date and contain an amount. With a running balance the sign comes from the balance change. */
export function parsePdf(lines: string[], account: Account, defaultOutgoing: boolean): Draft[] {
  const out: Draft[] = [];
  let prevBal: number | null = null;
  lines.forEach((line, i) => {
    const dm = line.match(DATE_RE);
    if (!dm) return;
    const date = parseDate(dm[1]);
    if (!date) return;
    let rest = line.slice(dm[0].length).trim();
    const second = rest.match(DATE_RE);
    if (second) rest = rest.slice(second[0].length).trim();
    const amounts = [...rest.matchAll(AMT_RE)].map(m => ({ s: m[0], i: m.index ?? 0 }));
    if (!amounts.length) return;
    const desc = rest.slice(0, amounts[0].i).replace(/\s{2,}/g, ' ').trim() || 'Unknown';
    const first = parseAmount(amounts[0].s)!;
    const bal = amounts.length >= 2 ? parseAmount(amounts[amounts.length - 1].s) : null;
    let amount = first;
    const explicit = /[-−(]|DR/.test(amounts[0].s) || /CR/.test(amounts[0].s);
    if (!explicit) {
      if (bal != null && prevBal != null && Math.abs(Math.abs(bal - prevBal) - Math.abs(first)) < 0.02) amount = Math.sign(bal - prevBal) * Math.abs(first);
      else amount = defaultOutgoing ? -Math.abs(first) : Math.abs(first);
    }
    if (bal != null) prevBal = bal;
    const cm = line.match(/\b(AED|USD|EUR|GBP)\b/);
    out.push({ key: 'p' + i, date, counterparty: desc.slice(0, 80), amount, currency: (cm?.[1] as Currency) || account.currency, balance: bal ?? undefined, accountId: account.id, include: true });
  });
  return out;
}


/* ---------------- Wio Business statements (PDF) ---------------- */
// One Wio PDF holds every account (AED, EUR, USD, GBP) for the period. Card payments sit in the AED
// account as "Merchant (rate: 4.2009)" with the AED amount; fees come as separate lines right after
// ("Foreign exchange transaction fee", "ATM withdrawal fee", "Swift International Transaction Fee")
// and are attached to their payment here. "USD to AED" lines are conversions between own accounts.

export const isWio = (lines: string[]) => lines.some(l => /Wio Bank/i.test(l)) && lines.some(l => /^ACCOUNT STATEMENT/.test(l));

export interface WioResult { drafts: Draft[]; balances: { accountId: string; currency: Currency; value: number; date: string }[]; period?: { from: string; to: string }; unknownAccounts: Currency[] }

const WIO_TX = /^(\d{2}\/\d{2}\/\d{4})\s{2,}(\S+)\s{2,}(.+?)\s{2,}(-?[\d,]+(?:\.\d+)?)\s{2,}(-?[\d,]+(?:\.\d+)?)$/;
const RATE = /\s*\(rate:\s*([\d.]+)\)\s*$/i;

/** Currency of a card payment, guessed from the AED rate Wio shows (the statement doesn't name it). */
function guessCurrency(rate: number): Currency | null {
  if (rate >= 3.6 && rate < 3.8) return 'USD';
  if (rate >= 3.85 && rate < 4.6) return 'EUR';
  if (rate >= 4.6 && rate < 5.4) return 'GBP';
  if (rate >= 0.45 && rate < 0.62) return 'CNY';
  return null;
}
const r2 = (n: number) => Math.round(n * 100) / 100;

export function parseWio(lines: string[], accounts: Account[], rates: Partial<Record<Currency, number>>): WioResult {
  // Wio accounts only (accounts without a bank field: anything not named after another bank).
  const isWioAcc = (a: Account) => (a.bank ? a.bank === 'Wio' : !/\b(nbd|ubl)\b/i.test(a.name));
  const accFor = (c: Currency) => accounts.find(a => a.kind === 'bank' && a.currency === c && isWioAcc(a));
  let cur: Currency | null = null;
  let awaitClosing = false;
  let period: WioResult['period'];
  const rows: { date: string; ref: string; desc: string; amount: number; cur: Currency }[] = [];
  const closing = new Map<Currency, number>();

  for (const line of lines) {
    const p = line.match(/^FROM (\d{2}\/\d{2}\/\d{4}) TO (\d{2}\/\d{2}\/\d{4})/);
    if (p && !period) period = { from: parseDate(p[1])!, to: parseDate(p[2])! };
    const c = line.match(/\s{2}(AED|USD|EUR|GBP)\s{2}\d+(?:\.\d+)?%$/);
    if (c) { cur = c[1] as Currency; awaitClosing = false; continue; }
    if (/CLOSING BALANCE/.test(line)) { awaitClosing = !!cur; continue; }
    if (awaitClosing && cur) {
      const b = line.match(/^(-?[\d,]+(?:\.\d+)?)\s{2,}(-?[\d,]+(?:\.\d+)?)$/);
      if (b) { closing.set(cur, parseAmount(b[2])!); awaitClosing = false; continue; }
    }
    const m = line.match(WIO_TX);
    if (m && cur) rows.push({ date: parseDate(m[1])!, ref: m[2], desc: m[3].trim(), amount: parseAmount(m[4])!, cur });
  }

  const out: Draft[] = [];
  const unknown = new Set<Currency>();
  for (const row of rows) {
    const acc = accFor(row.cur);
    if (!acc) unknown.add(row.cur);
    const fx = /^Foreign exchange transaction fee/i.test(row.desc);
    const atm = /^ATM withdrawal fee/i.test(row.desc);
    const swift = /^Swift.*fee/i.test(row.desc);
    if (fx || atm || swift) {
      const fee = Math.abs(row.amount);
      // Candidates: earlier payments of the same account and day that don't carry this kind of fee yet.
      const same = out.filter(d => d.date === row.date && d.accountId === (acc?.id || '') && !d.internal);
      let target: Draft | undefined;
      if (fx) {
        // Wio's FX fee is 2% of the AED amount: pick the payment that fits best (the most recent one on a tie).
        const misfit = (d: Draft) => Math.abs(Math.abs(d.chargedAed ?? d.amount) * 0.02 - fee);
        target = same.filter(d => !d.fxFee).reverse().sort((a, b) => misfit(a) - misfit(b))[0];
      } else {
        target = [...same].reverse().find(d => !d.txFee && !d.feeNative);
      }
      if (target) {
        const aedFee = row.cur === 'AED' ? fee : r2(fee * rateOf(rates, row.cur));
        if (fx) target.fxFee = r2((target.fxFee || 0) + aedFee);
        else { target.txFee = r2((target.txFee || 0) + aedFee); if (row.cur !== 'AED') target.feeNative = r2((target.feeNative || 0) + fee); }
        continue;
      }
    }
    const rm = row.desc.match(RATE);
    const rate = rm ? parseFloat(rm[1]) : null;
    const clean = row.desc.replace(RATE, '').trim();
    const conv = /^(AED|USD|EUR|GBP) to (AED|USD|EUR|GBP)$/i.test(clean);
    const d: Draft = {
      key: row.ref, ref: row.ref, date: row.date, accountId: acc?.id || '', include: !!acc,
      counterparty: clean.replace(/^(To|From)\s+/, ''), amount: row.amount, currency: row.cur,
      note: conv ? 'Currency exchange' : /^To /.test(clean) ? 'Transfer out' : /^From /.test(clean) ? 'Transfer in' : undefined,
      internal: conv || undefined,
    };
    if (conv) d.counterparty = clean;
    if (row.cur === 'AED' && rate && Math.abs(rate - 1) > 1e-6 && !conv) {
      const g = guessCurrency(rate);
      if (g) { d.chargedAed = row.amount; d.amount = r2(row.amount / rate); d.currency = g; }
      else d.note = `Paid in another currency (rate ${rate})`;
    }
    out.push(d);
  }

  const balances: WioResult['balances'] = [];
  closing.forEach((value, c) => { const a = accFor(c); if (a && period) balances.push({ accountId: a.id, currency: c, value, date: period.to }); });
  return { drafts: out, balances, period, unknownAccounts: [...unknown] };
}