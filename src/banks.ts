// Statement readers per bank. Each one recognises its bank's PDF layout, finds the right account
// (by account number, else bank + currency) and returns the transactions plus the account balances.
import type { Account, Currency } from './types';
import { rateOf } from './types';
import { parseDate, parseAmount } from './util';
import { isWio, parseWio, type Draft, type Loaded } from './importers';

export const BANKS = ['Wio', 'NBD', 'UBL'] as const;

/** Bank of an account: the saved field, else guessed from its name (accounts created before banks were tracked). */
export function bankOf(a: Account): string | undefined {
  if (a.bank) return a.bank;
  const n = a.name.toLowerCase();
  if (/\bwio\b/.test(n)) return 'Wio';
  if (/\bnbd\b|emirates nbd/.test(n)) return 'NBD';
  if (/\bubl\b/.test(n)) return 'UBL';
  return undefined;
}

const digits = (s?: string) => (s || '').replace(/\D/g, '');
/** Finds the account for a statement: same account number (or IBAN ending in it), else same bank and currency. */
export function findAccount(accounts: Account[], bank: string, currency: Currency, number?: string): Account | undefined {
  const n = digits(number);
  if (n) {
    const byNo = accounts.find(a => { const d = digits(a.number); return !!d && (d === n || d.endsWith(n) || n.endsWith(d)); });
    if (byNo) return byNo;
  }
  return accounts.find(a => a.kind === 'bank' && a.currency === currency && bankOf(a) === bank && (!n || !digits(a.number)));
}

/** An account the statement belongs to that doesn't exist in the app yet. */
export interface NewAccount { bank: string; currency: Currency; number?: string; name: string; }
export const newAccountName = (bank: string, currency: Currency) => (bank === 'Wio' ? `Wio Business ${currency}` : `${bank} ${currency}`);

export interface StatementResult {
  bank: string;
  drafts: Draft[];
  balances: { accountId: string; value: number; date: string }[];
  period?: { from: string; to: string };
  unknown: NewAccount[];
}

type Rates = Partial<Record<Currency, number>>;

/** Reads a statement of a known bank (PDF, CSV or Excel); null when the layout isn't one of them. */
export function readStatement(loaded: Loaded, accounts: Account[], rates: Rates, fileName = ''): StatementResult | null {
  if (loaded.kind === 'pdf') {
    const lines = loaded.lines;
    if (isWio(lines)) {
      const r = parseWio(lines, accounts, rates);
      return { bank: 'Wio', drafts: r.drafts, balances: r.balances, period: r.period, unknown: r.unknownAccounts.map(c => ({ bank: 'Wio', currency: c, name: newAccountName('Wio', c) })) };
    }
    if (isNbdAccount(lines)) return parseNbdAccount(lines, accounts, rates);
    if (isNbd(lines)) return parseNbd(lines, accounts);
    if (isUbl(lines)) return parseUbl(lines, accounts);
    return null;
  }
  if (isWioCsv(loaded.rows)) return parseWioCsv(loaded.rows, accounts, rates, fileName);
  if (isNbdSheet(loaded.rows)) return parseNbdSheet(loaded.rows, accounts, rates);
  return null;
}

/** Amount in the account's own currency (a card payment abroad: what the bank charged). */
const accountAmount = (t: { amount: number; chargedAed?: number }) => t.chargedAed ?? t.amount;
const matchKey = (t: { accountId: string; date: string; amount: number; chargedAed?: number }) => `${t.accountId}|${t.date}|${accountAmount(t).toFixed(2)}`;

/** Duplicate check that works across PDF and CSV of the same statement (their reference numbers differ):
 *  same account, same day, same amount. Counts, so two equal payments on one day are both kept. */
export function duplicateFinder(existing: { accountId: string; date: string; amount: number; chargedAed?: number }[]) {
  const count = new Map<string, number>();
  const add = (t: Parameters<typeof matchKey>[0]) => count.set(matchKey(t), (count.get(matchKey(t)) || 0) + 1);
  existing.forEach(add);
  return {
    /** Splits one file's lines into new ones and duplicates; the new ones then count as existing. */
    check<T extends Parameters<typeof matchKey>[0]>(items: T[]) {
      const fresh: T[] = [], dups: T[] = [];
      for (const t of items) {
        const k = matchKey(t), n = count.get(k) || 0;
        if (n > 0) { count.set(k, n - 1); dups.push(t); } else fresh.push(t);
      }
      fresh.forEach(add);
      dups.forEach(add);
      return { fresh, dups };
    },
  };
}

// ---------- Wio CSV export ----------

const isWioCsv = (rows: unknown[][]) => {
  const h = (rows[0] || []).map(c => String(c).trim().toLowerCase());
  return h.includes('account iban') && h.includes('ref. number') && h.includes('original ref. number');
};
const EXCHANGE = /^(AED|USD|EUR|GBP) to (AED|USD|EUR|GBP)$/i;
const r2 = (n: number) => Math.round(n * 100) / 100;
const clean = (v: unknown) => { const s = String(v ?? '').trim(); return s && s !== 'N/A' ? s : ''; };

function parseWioCsv(rows: unknown[][], accounts: Account[], rates: Rates, fileName: string): StatementResult {
  const h = rows[0].map(c => String(c).trim().toLowerCase());
  const col = (name: string) => h.indexOf(name);
  const C = { iban: col('account iban'), cur: col('account currency'), type: col('transaction type'), date: col('date'), ref: col('ref. number'), desc: col('description'), amount: col('amount'), bal: col('balance'), orig: col('original ref. number'), notes: col('notes') };
  const unknown: NewAccount[] = [];
  const byRef = new Map<string, Draft>();
  const drafts: Draft[] = [];
  const lastBal = new Map<string, { value: number; date: string }>();
  const fees: { row: unknown[]; acc?: Account; cur: Currency }[] = [];
  for (const row of rows.slice(1)) {
    if (!row || !clean(row[C.date])) continue;
    const cur = clean(row[C.cur]) as Currency;
    const iban = clean(row[C.iban]);
    const acc = findAccount(accounts, 'Wio', cur, iban);
    if (!acc && !unknown.some(u => u.currency === cur)) unknown.push({ bank: 'Wio', currency: cur, number: iban, name: newAccountName('Wio', cur) });
    const date = parseDate(row[C.date])!;
    const bal = parseAmount(row[C.bal]);
    if (acc && bal != null) lastBal.set(acc.id, { value: bal, date });
    const desc = clean(row[C.desc]);
    if (clean(row[C.type]).toLowerCase() === 'fees' && clean(row[C.orig])) { fees.push({ row, acc, cur }); continue; }
    const amount = parseAmount(row[C.amount]) ?? 0;
    const internal = clean(row[C.type]).toLowerCase() === 'currency exchange' || EXCHANGE.test(desc);
    const notes = clean(row[C.notes]);
    const d: Draft = {
      key: `wcsv-${clean(row[C.ref])}`, ref: clean(row[C.ref]), date, accountId: acc?.id || '', include: !!acc,
      counterparty: internal ? desc : desc.replace(/^(To|From)\s+/, ''), amount, currency: cur,
      note: internal ? 'Currency exchange' : notes && notes !== desc ? notes : /^To /.test(desc) ? 'Transfer out' : /^From /.test(desc) ? 'Transfer in' : undefined,
      internal: internal || undefined,
    };
    byRef.set(d.ref!, d); drafts.push(d);
  }
  // Fees with an "original ref." belong to that payment (same as in the PDF: FX fee, ATM fee, Swift fee).
  for (const { row, acc, cur } of fees) {
    const fee = Math.abs(parseAmount(row[C.amount]) ?? 0);
    const target = byRef.get(clean(row[C.orig]));
    const desc = clean(row[C.desc]);
    if (!target) {
      const d: Draft = { key: `wcsv-${clean(row[C.ref])}`, ref: clean(row[C.ref]), date: parseDate(row[C.date])!, accountId: acc?.id || '', include: !!acc, counterparty: desc, amount: -fee, currency: cur };
      drafts.push(d); continue;
    }
    const aedFee = cur === 'AED' ? fee : r2(fee * rateOf(rates, cur));
    if (/foreign exchange/i.test(desc)) target.fxFee = r2((target.fxFee || 0) + aedFee);
    else { target.txFee = r2((target.txFee || 0) + aedFee); if (cur !== 'AED') target.feeNative = r2((target.feeNative || 0) + fee); }
  }
  // Period: from the file name (YYYY_MM), else the dates in the file.
  const fm = fileName.match(/(20\d{2})[_-](\d{2})/);
  let period: StatementResult['period'];
  if (fm) { const y = +fm[1], m = +fm[2]; period = { from: `${fm[1]}-${fm[2]}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) }; }
  else if (drafts.length) { const ds = drafts.map(d => d.date).sort(); period = { from: ds[0], to: ds[ds.length - 1] }; }
  const balances = [...lastBal.entries()].map(([accountId, b]) => ({ accountId, value: b.value, date: period && period.to > b.date ? period.to : b.date }));
  return { bank: 'Wio', drafts, balances, period, unknown };
}

// ---------- Emirates NBD Excel export ----------

const cellText = (rows: unknown[][]) => rows.slice(0, 25).map(r => (r || []).map(c => String(c ?? '')).join(' | '));
const isNbdSheet = (rows: unknown[][]) => {
  const t = cellText(rows);
  return t.some(l => /^Account Statement/.test(l)) && t.some(l => /Transaction Date \| Value Date \| Narration/.test(l)) && t.some(l => /Account Number\s*:/.test(l));
};
const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** Short counterparty from NBD's long narration (codes and references removed); the full text goes into the note. */
export function nbdName(narr: string) {
  let s = narr.replace(/\s+-\s+AE\d+\s*$/, '').replace(/\bINTERNAL\b.*$/, '');
  const body = s.replace(/^TRANSFER-?/i, '');
  if (/^INWARD REMITTANCE/i.test(s)) return 'Inward remittance';
  if (/^VALUE ADDED TAX/i.test(body)) return /MIN BAL/i.test(body) ? 'VAT on minimum balance fee' : 'VAT on bank charges';
  if (/^CHARGES/i.test(body)) return 'Bank charges';
  if (/NON MAINTENANCE OF BALANCE FEE/i.test(s)) return 'Minimum balance fee';
  if (/^TRANSFERFAILED/i.test(s)) return 'Transfer failed (refund)';
  s = s.replace(/^(UAEPGS Payment|TRANSFER-?|IFT-)/i, '').replace(/\b(DTB|TT REF|TR REF|REF\.?|VD)\b:?/gi, ' ');
  s = s.split(/\s+/).filter(w => !/\d{4,}/.test(w) && !/^[A-Z0-9]{12,}$/.test(w)).join(' ');
  return s.replace(/\s+/g, ' ').trim().slice(0, 60) || 'NBD transaction';
}

function parseNbdSheet(rows: unknown[][], accounts: Account[], rates: Rates): StatementResult {
  const t = cellText(rows);
  const find = (re: RegExp) => { for (const l of t) { const m = l.match(re); if (m) return m[1].trim(); } return undefined; };
  const number = find(/Account Number\s*:\s*(\d+)/);
  const currency = (find(/Currency\s*:\s*([A-Z]{3})/) || 'AED') as Currency;
  const iban = find(/IBAN\s*:\s*([A-Z]{2}\d{2}[A-Z0-9]+)/);
  const current = parseAmount(find(/Current Balance\s*:\s*(-?[\d,.]+)/) || '');
  const g = find(/Report generated on\s+([A-Z]{3} \d{1,2}, \d{4})/i)?.match(/([A-Z]{3}) (\d{1,2}), (\d{4})/i);
  const generated = g ? `${g[3]}-${String(MON.indexOf(g[1].toUpperCase()) + 1).padStart(2, '0')}-${g[2].padStart(2, '0')}` : undefined;
  const pf = find(/From:\s*(\d{2}-\d{2}-\d{4} to \d{2}-\d{2}-\d{4})/)?.split(' to ');
  const period = pf ? { from: parseDate(pf[0])!, to: parseDate(pf[1])! } : undefined;
  const acc = findAccount(accounts, 'NBD', currency, iban || number);
  const unknown: NewAccount[] = acc ? [] : [{ bank: 'NBD', currency, number: iban || number, name: newAccountName('NBD', currency) }];
  const own = accounts.filter(a => bankOf(a) === 'NBD').map(a => digits(a.number).slice(-13)).filter(Boolean);

  const head = rows.findIndex(r => String(r?.[0] ?? '').trim() === 'Transaction Date');
  type Line = { date: string; narr: string; ref: string; amount: number };
  const lines: Line[] = [];
  for (const r of head >= 0 ? rows.slice(head + 1) : []) {
    const date = parseDate(r?.[0]);
    if (!date) continue;
    const debit = parseAmount(r[4]) || 0, credit = parseAmount(r[5]) || 0;
    lines.push({ date, narr: String(r[2] ?? '').trim(), ref: String(r[3] ?? '').trim(), amount: r2(credit - debit) });
  }
  lines.reverse(); // NBD lists newest first
  // Charges and VAT that share the reference of a transfer are that transfer's fees.
  const isFee = (l: Line) => /^(VALUE ADDED TAX|CHARGES)/i.test(l.narr) && l.amount < 0;
  const drafts: Draft[] = [];
  const main = lines.filter(l => !(isFee(l) && lines.some(o => o !== l && !isFee(o) && o.ref === l.ref && /\d/.test(l.ref))));
  main.forEach((l, i) => {
    const internal = own.some(n => n && l.narr.replace(/\s/g, '').includes(n)) || /\bEXCHANGE\b/.test(l.narr) && /NEXIUM/i.test(l.narr.replace(/\s/g, '')) || undefined;
    const d: Draft = {
      key: `nbdx-${l.ref}-${i}`, ref: /\d/.test(l.ref) ? l.ref : undefined, date: l.date, accountId: acc?.id || '', include: !!acc,
      counterparty: internal && !/^INWARD/i.test(l.narr) ? 'Exchange between own NBD accounts' : nbdName(l.narr), amount: l.amount, currency, note: l.narr.slice(0, 200), internal,
    };
    const fee = lines.filter(o => isFee(o) && o.ref === l.ref && /\d/.test(l.ref)).reduce((s, o) => s - o.amount, 0);
    if (fee) { d.txFee = currency === 'AED' ? r2(fee) : r2(fee * rateOf(rates, currency)); if (currency !== 'AED') d.feeNative = r2(fee); }
    drafts.push(d);
  });
  const balances = acc && current != null && (generated || period) ? [{ accountId: acc.id, value: current, date: generated || period!.to }] : [];
  return { bank: 'NBD', drafts, balances, period, unknown };
}
// ---------- Emirates NBD (business online banking "Account Statement") ----------

export const isNbd = (lines: string[]) => lines.some(l => /Emirates NBD/i.test(l)) && lines.some(l => /^Account Number\s/.test(l));

const NUM = /^-?[\d,]+\.\d{2}(?:\s?(?:Cr|Dr|CR|DR))?$/;
const DATE = /^(\d{2}[-/]\d{2}[-/]\d{4}|\d{1,2} [A-Za-z]{3} \d{4})$/;
const CREDIT_WORDS = /\b(credit|deposit|inward|received|from|refund|reversal|interest|salary|incoming)\b/i;

export function parseNbd(lines: string[], accounts: Account[]): StatementResult {
  const field = (re: RegExp) => { for (const l of lines) { const m = l.match(re); if (m) return m[1]; } return undefined; };
  const number = field(/^Account Number\s{2,}(\d+)/);
  const currency = (field(/^Currency\s{2,}([A-Z]{3})\b/) || 'AED') as Currency;
  const iban = field(/\bIBAN\s{2,}([A-Z]{2}\d{2}[A-Z0-9]+)/);
  const current = parseAmount(field(/^Current Balance\s{2,}(-?[\d,]+\.\d{2})/) || '');
  const generated = parseDate(field(/^Generated\s{2,}(\d{1,2} [A-Za-z]{3} \d{4})/) || '');
  const pf = lines.map(l => l.match(/^From:\s{2,}(\S+)\s{2,}to\s{2,}(\S+)/)).find(Boolean);
  const period = pf ? { from: parseDate(pf[1])!, to: parseDate(pf[2])! } : undefined;

  const acc = findAccount(accounts, 'NBD', currency, number);
  const unknown: NewAccount[] = acc ? [] : [{ bank: 'NBD', currency, number: iban || number, name: newAccountName('NBD', currency) }];

  // Transaction rows: "date  [value date]  narration  amount(s)  running balance"; narration may wrap onto the next lines.
  type Row = { date: string; text: string[]; nums: number[]; credit?: boolean };
  const rows: Row[] = [];
  let inTable = false;
  for (const line of lines) {
    if (/^Value Date\s/.test(line) || /^Transaction\s{2,}Running/.test(line)) { inTable = true; continue; }
    if (/^Emirates NBD Bank PJSC|^For Business Banking|^----- page/.test(line)) { inTable = false; continue; }
    if (!inTable || /^Date\s{2,}Balance$|^No Data$/.test(line)) continue;
    const parts = line.split(/\s{2,}/);
    if (DATE.test(parts[0])) {
      let i = 1;
      if (parts[1] && DATE.test(parts[1])) i = 2;
      const nums: number[] = [];
      let credit: boolean | undefined;
      while (parts.length > i && NUM.test(parts[parts.length - 1])) {
        const p = parts.pop()!;
        if (/cr$/i.test(p)) credit = true; else if (/dr$/i.test(p)) credit = false;
        nums.unshift(parseAmount(p.replace(/\s?(cr|dr)$/i, ''))!);
      }
      rows.push({ date: parseDate(parts[0])!, text: parts.slice(i), nums, credit });
    } else if (rows.length) {
      rows[rows.length - 1].text.push(line.trim());
    }
  }

  // Oldest first, so each running balance can tell whether a line was money in or out.
  if (rows.length > 1 && rows[0].date > rows[rows.length - 1].date) rows.reverse();
  const drafts: Draft[] = [];
  let prevBal: number | undefined;
  rows.forEach((r, i) => {
    if (r.nums.length === 0) return;
    const bal = r.nums.length >= 2 ? r.nums[r.nums.length - 1] : undefined;
    const amt = Math.abs(r.nums.length >= 2 ? r.nums[r.nums.length - 2] : r.nums[0]);
    let sign: number;
    if (bal != null && prevBal != null && Math.abs(Math.abs(bal - prevBal) - amt) < 0.01) sign = bal >= prevBal ? 1 : -1;
    else if (r.credit != null) sign = r.credit ? 1 : -1;
    else sign = CREDIT_WORDS.test(r.text.join(' ')) ? 1 : -1;
    if (bal != null) prevBal = bal;
    const text = r.text.join(' ').replace(/\s+/g, ' ').trim();
    drafts.push({
      key: `nbd-${i}`, date: r.date, accountId: acc?.id || '', include: !!acc,
      counterparty: text || 'NBD transaction', amount: sign * amt, currency, balance: bal,
      note: sign > 0 ? 'Money in' : undefined,
    });
  });

  // Balance: the "Current Balance" at the moment the statement was downloaded.
  const balances: StatementResult['balances'] = acc && current != null && (generated || period)
    ? [{ accountId: acc.id, value: current, date: generated || period!.to }] : [];
  return { bank: 'NBD', drafts, balances, period, unknown };
}

// ---------- Emirates NBD ("Statement of account", the download of the newer online banking) ----------
// Head: "Account number  <no>  Current balance  <amount> <cur>" and "Statement date range  From … to …".
// Each transaction is a line "date  value date  [text]  amount  running balance", newest first; its text wraps
// onto the lines above and below and ends with the bank's reference ("- S…", "- AE…").

export const isNbdAccount = (lines: string[]) => lines.some(l => /^Statement of account$/i.test(l)) && lines.some(l => /^Account number\s{2,}\d+\s{2,}Current balance/.test(l));

const ARABIC = /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const NBD_ROW = /^(\d{1,2} [A-Za-z]{3} \d{4})\s{2,}\d{1,2} [A-Za-z]{3} \d{4}(?:\s{2,}(.*?))?\s{2,}([\d,]+\.\d{2})\s{2,}(-?[\d,]+\.\d{2})$/;
const NBD_REF = /(?:^|-\s*)([A-Z]{1,2}\d{6,})$/;
const NBD_FEE = /^(VALUE ADDED TAX|CHARGES|SERVICE CHGS)/i;

/** Short name for a line of the newer NBD statement; the full text goes into the note. */
function nbdAccountName(before: string[], narr: string) {
  const first = before[0] || narr;
  if (NBD_FEE.test(first)) return /^VALUE ADDED TAX/i.test(first) || /Value Added Tax/i.test(first) ? 'VAT on bank charges' : 'Bank charges';
  if (/^POS-PURCHASE/i.test(first)) return first.replace(/^POS-PURCHASE/i, '').trim().slice(0, 60) || 'Card payment';
  if (/^DR ATM TRANSACTION/i.test(first)) return `ATM withdrawal · ${first.replace(/^DR ATM TRANSACTION/i, '').trim()}`.slice(0, 60);
  if (/TT REF/i.test(first) && before[1]) {
    // "<reference> <name> <purpose code> <purpose>": the name is what stands before the three-letter code.
    const words = before[1].replace(/^\d+\s+/, '').split(/\s+/);
    const cut = words.findIndex((w, i) => i > 0 && /^[A-Z]{3}$/.test(w));
    return (cut > 0 ? words.slice(0, cut) : words).join(' ').slice(0, 60) || 'Transfer';
  }
  return nbdName(narr);
}

export function parseNbdAccount(lines: string[], accounts: Account[], rates: Rates): StatementResult {
  const field = (re: RegExp) => { for (const l of lines) { const m = l.match(re); if (m) return m[1]; } return undefined; };
  const number = field(/^Account number\s{2,}(\d+)/);
  const iban = field(/\bIBAN\s{2,}([A-Z]{2}\d{2}[A-Z0-9]+)/);
  const head = lines.map(l => l.match(/Current balance\s{2,}(-?[\d,]+(?:\.\d{1,2})?)\s+([A-Z]{3})\b/)).find(Boolean);
  // The bank calls its yuan account CNH (yuan held outside China); the app knows it as CNY.
  const code = field(/^Currency\s{2,}([A-Z]{3})\b/) || head?.[2] || 'AED';
  const currency = (code === 'CNH' ? 'CNY' : code) as Currency;
  const current = parseAmount(head?.[1] || '');
  const pf = lines.map(l => l.match(/^Statement date range\s{2,}From (\d{1,2} [A-Za-z]{3} \d{4}) to (\d{1,2} [A-Za-z]{3} \d{4})/)).find(Boolean);
  const period = pf ? { from: parseDate(pf[1])!, to: parseDate(pf[2])! } : undefined;
  // "12 records in total  1,234 .  50 AED  0 .  00 AED": total debit, then total credit.
  const tot = (field(/records in total\s{2,}(.*)$/) || '').replace(/\s*\.\s*/g, '.').match(/[\d,]+\.\d{2}/g)?.map(x => parseAmount(x) || 0);

  const acc = findAccount(accounts, 'NBD', currency, iban || number);
  const unknown: NewAccount[] = acc ? [] : [{ bank: 'NBD', currency, number: iban || number, name: newAccountName('NBD', currency) }];

  type Row = { date: string; before: string[]; text: string[]; amount: number; balance: number; ref?: string };
  const rows: Row[] = [];
  let inTable = false, before: string[] = [], open: Row | null = null;
  const close = () => { if (open) rows.push(open); open = null; };
  for (const line of lines) {
    if (/^Transaction date\s{2,}Value date/.test(line)) { inTable = true; before = []; continue; }
    if (/^Page \d+ of \d+$/.test(line) || /^Con\s*fi\s*rmation of the correctness/.test(line)) { close(); inTable = false; before = []; continue; }
    if (!inTable || ARABIC.test(line) || /^No transactions$/i.test(line)) continue;
    const m = line.match(NBD_ROW);
    if (m) {
      close();
      open = { date: parseDate(m[1])!, before, text: [...before, m[2] || ''], amount: parseAmount(m[3])!, balance: parseAmount(m[4])! };
      before = [];
    } else if (open) {
      open.text.push(line);
      const ref = line.match(NBD_REF);
      if (ref) { open.ref = ref[1]; close(); }
    } else before.push(line);
  }
  close();

  rows.reverse(); // the statement lists the newest first
  // Money in or out: from the change of the running balance; the oldest line from the statement's totals.
  const signs: number[] = rows.map((r, i) => (i === 0 ? 0 : Math.abs(r2(r.balance - rows[i - 1].balance) - r.amount) < 0.01 ? 1 : -1));
  if (rows.length) {
    const debit = r2(rows.reduce((s, r, i) => s + (signs[i] < 0 ? r.amount : 0), 0));
    signs[0] = tot && tot.length >= 2 && Math.abs(debit - tot[0]) < 0.01 ? 1 : -1;
  }
  const narr = (r: Row) => r.text.join(' ').replace(/\s*−\s*/g, '-').replace(/\s+/g, ' ').trim();
  const isFee = (r: Row, i: number) => NBD_FEE.test(r.before[0] || narr(r)) && signs[i] < 0;
  const drafts: Draft[] = [];
  rows.forEach((r, i) => {
    // Charges and VAT with the reference of a payment are that payment's fees.
    if (isFee(r, i) && r.ref && rows.some((o, j) => j !== i && o.ref === r.ref && !isFee(o, j))) return;
    const text = narr(r);
    const internal = /\bOAT\b|Own Account/i.test(text) || undefined;
    const d: Draft = {
      key: `nbda-${r.ref || ''}-${i}`, ref: r.ref, date: r.date, accountId: acc?.id || '', include: !!acc,
      counterparty: nbdAccountName(r.before, text), amount: signs[i] * r.amount, currency, balance: r.balance, note: text.slice(0, 200), internal,
    };
    const fee = r.ref ? rows.reduce((s, o, j) => s + (j !== i && o.ref === r.ref && isFee(o, j) && !isFee(r, i) ? o.amount : 0), 0) : 0;
    if (fee) { d.txFee = currency === 'AED' ? r2(fee) : r2(fee * rateOf(rates, currency)); if (currency !== 'AED') d.feeNative = r2(fee); }
    drafts.push(d);
  });

  const balances: StatementResult['balances'] = acc && current != null && period ? [{ accountId: acc.id, value: current, date: period.to }] : [];
  return { bank: 'NBD', drafts, balances, period, unknown };
}

// ── UBL (United Bank) ────────────────────────────────────────────────────────────────────────────────
// Two layouts: the monthly statement ("Statement Period: From … to …") and the account summary printed at
// the branch ("Account Number:  <no>  <from>  -  <to>"). Both list "date  particulars  [inst. no.]  debit or
// credit  balance" between an opening and a closing balance line; particulars may wrap onto the next line.
export const isUbl = (lines: string[]) => lines.some(l => /\bUBL\b|ubldigital/i.test(l)) && lines.some(l => /^Account Number:/.test(l)) && lines.some(l => /OPENING BALANCE/i.test(l));

const UBL_DATE = /^\d{2}-[A-Za-z]{3}-\d{4}$/;
const UBL_NUM = /^(?:[\d,]*\.\d{2}|0)$/;
const UBL_CURRENCY: [RegExp, Currency][] = [[/DIRHAM|\bAED\b/i, 'AED'], [/DOLLAR|\bUSD\b/i, 'USD'], [/EURO|\bEUR\b/i, 'EUR'], [/POUND|STERLING|\bGBP\b/i, 'GBP']];

export function parseUbl(lines: string[], accounts: Account[]): StatementResult {
  const field = (re: RegExp) => { for (const l of lines) { const m = l.match(re); if (m) return m[1]; } return undefined; };
  const number = field(/^Account Number:\s+(\d+)/);
  const iban = (field(/\bIBAN(?: No)?:\s+(AE[\d ]+\d)/) || '').replace(/\s/g, '') || undefined;
  const curText = field(/^Currency:\s+(.+)$/) || '';
  const currency = (UBL_CURRENCY.find(([re]) => re.test(curText))?.[1] || 'AED') as Currency;
  const pm = lines.map(l => l.match(/From\s+(\d{2}-[A-Za-z]{3}-\d{4})\s+to\s+(\d{2}-[A-Za-z]{3}-\d{4})/) || l.match(/^Account Number:\s+\d+\s+(\d{2}-[A-Za-z]{3}-\d{4})\s+-\s+(\d{2}-[A-Za-z]{3}-\d{4})/)).find(Boolean);
  const period = pm && parseDate(pm[1]) && parseDate(pm[2]) ? { from: parseDate(pm[1])!, to: parseDate(pm[2])! } : undefined;

  const acc = findAccount(accounts, 'UBL', currency, iban || number);
  const unknown: NewAccount[] = acc ? [] : [{ bank: 'UBL', currency, number: iban || number, name: newAccountName('UBL', currency) }];

  type Row = { date: string; text: string[]; nums: number[] };
  const rows: Row[] = [];
  let prevBal: number | undefined;
  let closing: { value: number; date: string } | undefined;
  let inTable = false;
  for (const line of lines) {
    if (/^Date\s{2,}Particulars/i.test(line)) { inTable = true; continue; }
    if (!inTable) continue;
    if (/^\*\*\s*TOTAL|^UBL now offers|^For latest schedule|^This is system generated/i.test(line)) { inTable = false; continue; }
    const parts = line.split(/\s{2,}/);
    if (!UBL_DATE.test(parts[0])) { if (rows.length && !closing) rows[rows.length - 1].text.push(line.trim()); continue; }
    const date = parseDate(parts[0]);
    const nums: number[] = [];
    while (parts.length > 1 && UBL_NUM.test(parts[parts.length - 1])) nums.unshift(parseAmount(parts.pop()!) ?? 0);
    const text = parts.slice(1);
    if (!date || !nums.length) continue;
    if (/OPENING BALANCE/i.test(line)) { if (prevBal == null) prevBal = nums[nums.length - 1]; continue; }
    if (/CLOSING BALANCE/i.test(line)) { closing = { value: nums[nums.length - 1], date }; continue; }
    rows.push({ date, text, nums });
  }

  const drafts: Draft[] = [];
  rows.forEach((r, i) => {
    const bal = r.nums.length >= 2 ? r.nums[r.nums.length - 1] : undefined;
    // The amount is the debit or credit column; the summary layout prints the empty one as "0".
    const amt = Math.abs((r.nums.length >= 2 ? r.nums.slice(0, -1) : r.nums).find(n => Math.abs(n) >= 0.005) ?? 0);
    if (!amt) { if (bal != null) prevBal = bal; return; }
    // An instrument number sits between the particulars and the amounts.
    const text = r.text.filter((p, j) => !(j > 0 && /^\d{5,}$/.test(p))).join(' ').replace(/\s+/g, ' ').replace(/\(\s*Ref #\s*/i, '(Ref # ').trim();
    let sign: number;
    if (bal != null && prevBal != null && Math.abs(Math.abs(bal - prevBal) - amt) < 0.01) sign = bal >= prevBal ? 1 : -1;
    else sign = CREDIT_WORDS.test(text) ? 1 : -1;
    if (bal != null) prevBal = bal;
    const ref = text.match(/Ref #\s*(\d+)/i)?.[1];
    // "OAT" is a transfer between the company's own accounts, e.g. "OAT AED TO USD".
    const internal = /^OAT\b/i.test(text);
    drafts.push({
      key: `ubl-${i}`, date: r.date, accountId: acc?.id || '', include: !!acc,
      counterparty: text.replace(/\s*\(Ref #[^)]*\)?\s*$/i, '').trim() || 'UBL transaction', amount: sign * amt, currency, balance: bal, ref,
      note: internal ? 'Own account transfer' : sign > 0 ? 'Money in' : undefined, internal: internal || undefined,
    });
  });

  const balances: StatementResult['balances'] = acc && closing ? [{ accountId: acc.id, value: closing.value, date: closing.date }] : [];
  return { bank: 'UBL', drafts, balances, period, unknown };
}

/** A new app account for a statement's account. */
export function accountFrom(n: NewAccount): Account {
  return { id: `acc-${n.bank.toLowerCase()}-${n.currency.toLowerCase()}-${Math.random().toString(36).slice(2, 7)}`, name: n.name, bank: n.bank, number: n.number, currency: n.currency, kind: 'bank', defaultType: 'B' };
}
