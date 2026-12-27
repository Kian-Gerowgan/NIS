import type { Account, Currency, Data, Tx } from './types';
import { rateOf } from './types';

export const uid = (p = 'x') => p + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
export const today = () => new Date().toISOString().slice(0, 10);

const nf = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** 1234.5 → "1,234.50"; signed adds "+"/"−". */
export function money(n: number, signed = false) {
  const s = nf.format(Math.abs(n));
  if (!signed) return (n < 0 ? '−' : '') + s;
  return (n < 0 ? '−' : n > 0 ? '+' : '') + s;
}
export const kfmt = (n: number) => (Math.abs(n) >= 1000 ? (n / 1000).toFixed(1) + 'k' : n.toFixed(0));

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const d = (iso: string) => new Date(iso + 'T12:00:00Z');
export const shortDate = (iso: string) => `${iso.slice(8, 10)} ${MONTHS[+iso.slice(5, 7) - 1]}`;
export const longDate = (iso: string) => `${DAYS[d(iso).getUTCDay()]}, ${iso.slice(8, 10)} ${MONTHS[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`;
export const dayHeading = (iso: string) => `${DAYS[d(iso).getUTCDay()]}, ${iso.slice(8, 10)} ${MONTHS[+iso.slice(5, 7) - 1]}`.toUpperCase();
export const monthKey = (iso: string) => iso.slice(0, 7);
export const monthLabel = (key: string, withYear = true) => MONTHS[+key.slice(5, 7) - 1] + (withYear ? ' ' + key.slice(0, 4) : '');
export function prevMonths(key: string, n: number) {
  let y = +key.slice(0, 4), m = +key.slice(5, 7);
  const out: string[] = [];
  for (let i = 0; i < n; i++) { out.unshift(`${y}-${String(m).padStart(2, '0')}`); m--; if (!m) { m = 12; y--; } }
  return out;
}

/** Normalised counterparty for rules and duplicate checks. */
export const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9äöüß]+/g, ' ').trim();

/** Amount in AED: what the bank charged if known, else converted with the rates in Settings. */
export function aed(t: Tx, rates: Data['settings']['rates']) {
  if (t.chargedAed != null) return t.chargedAed;
  return t.currency === 'AED' ? t.amount : t.amount * rateOf(rates, t.currency);
}
export const feesOf = (t: Tx) => (t.txFee || 0) + (t.fxFee || 0);
export const toAed = (n: number, c: Currency, rates: Data['settings']['rates']) => (c === 'AED' ? n : n * rateOf(rates, c));

export const accountLabel = (a?: Account) => (a ? (a.kind === 'card' ? a.name : `${a.name}`) : 'Unknown account');

export function dupKey(t: Pick<Tx, 'accountId' | 'date' | 'amount' | 'counterparty'> & { ref?: string }) {
  if (t.ref) return `ref:${t.ref}`;
  return `${t.accountId}|${t.date}|${t.amount.toFixed(2)}|${norm(t.counterparty).slice(0, 10)}`;
}

/** Parses many date notations from statements: 22.09.2026, 22/09/2026, 2026-09-22, 22 Sep 2026, Excel serials. */
/** A date only when it can exist: "25.00.28" or "88.35.16" in a file are no dates. */
function realDate(y: number, mo: number, d: number): string | null {
  if (!(y >= 1990 && y <= 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31)) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
export function parseDate(v: unknown): string | null {
  if (v == null || v === '') return null;
  if (v instanceof Date && !isNaN(+v)) return new Date(Date.UTC(v.getFullYear(), v.getMonth(), v.getDate())).toISOString().slice(0, 10);
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    const ms = Math.round((v - 25569) * 864e5);
    return new Date(ms).toISOString().slice(0, 10);
  }
  const s = String(v).trim();
  // Year first, with any of the usual separators: 2026-12-30, 2026/12/30, 2026.12.30.
  let m = s.match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})(?!\d)/);
  if (m) return realDate(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/);
  // Day first; a "month" above 12 means the date was written month first (07/17/2026).
  if (m) { const y = +(m[3].length === 2 ? '20' + m[3] : m[3]); return +m[2] > 12 && +m[1] <= 12 ? realDate(y, +m[1], +m[2]) : realDate(y, +m[2], +m[1]); }
  m = s.match(/^(\d{1,2})[\s-]([A-Za-z]{3})[a-z]*[\s-,]+(\d{2,4})/);
  if (m) {
    const mi = MONTHS.findIndex(x => x.toLowerCase() === m![2].toLowerCase());
    if (mi >= 0) { const y = m[3].length === 2 ? '20' + m[3] : m[3]; return `${y}-${String(mi + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`; }
  }
  // Month name first, with a space or a dot after it and with or without spaces around the comma: "Jun 2, 2026", "June.2,2026".
  m = s.match(/^([A-Za-z]{3})[a-z]*[.\s]+(\d{1,2})(?:st|nd|rd|th)?\s*,?\s*(\d{4})/);
  if (m) {
    const mi = MONTHS.findIndex(x => x.toLowerCase() === m![1].toLowerCase());
    if (mi >= 0) return `${m[3]}-${String(mi + 1).padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  }
  return null;
}

/** Parses "1,234.56", "-1.234,56", "(12.00)", "AED 12.50", "12.50 CR". Returns null if not a number. */
export function parseAmount(v: unknown): number | null {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return isFinite(v) ? v : null;
  let s = String(v).trim();
  if (!s) return null;
  let neg = /^\(.*\)$/.test(s) || /^[-−–]/.test(s) || /[-−–]$/.test(s) || /\bDR\b/i.test(s);
  if (/\bCR\b/i.test(s)) neg = false;
  s = s.replace(/[A-Za-z()\s'−–+-]/g, '');
  if (!s || !/\d/.test(s)) return null;
  const lastDot = s.lastIndexOf('.'), lastComma = s.lastIndexOf(',');
  // "8,925" and "1,024,165" use commas as thousands separators; "12,50" uses a decimal comma.
  const thousandsOnly = lastDot < 0 && /^\d{1,3}(,\d{3})+$/.test(s);
  if (lastComma > lastDot && !thousandsOnly) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(/,/g, '');
  const n = parseFloat(s);
  if (!isFinite(n)) return null;
  return neg ? -Math.abs(n) : n;
}

export function download(name: string, content: string | Blob, type = 'application/json') {
  const blob = typeof content === 'string' ? new Blob([content], { type }) : content;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
