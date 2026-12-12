// Matches statement transactions with rows of the old Excel ledger, to learn business/private,
// PI # and comment.
//  - Exact: same amount (± 0.05) within 7 days. The Excel often lists card payments in AED including
//    the fees, so the bank amount + fees is tried too; card payments are compared by the AED charged.
//  - Close: amount within 3 % within 7 days AND a similar name (the Excel was sometimes filled in from
//    the card app before the bank's final amount was known).
import type { Data, RefEntry, Tx } from './types';
import { norm } from './util';

export interface Match { txId: string; refId: string; type: 'B' | 'P'; pi?: string; note?: string; days: number; }

const MAX_DAYS = 7;
const TOL = 0.05;
const REL = 0.03;
const dayDiff = (a: string, b: string) => Math.abs((Date.parse(a) - Date.parse(b)) / 864e5);

/** Amount pairs (bank, excel) to compare, with and without fees. */
function amountGap(t: Tx, r: RefEntry): number {
  const cands: { v: number; c: string }[] = [{ v: t.amount, c: t.currency }];
  if (t.chargedAed != null) cands.push({ v: t.chargedAed, c: 'AED' });
  let best = Infinity;
  for (const { v, c } of cands) {
    if (c !== r.currency || Math.sign(v) !== Math.sign(r.amount)) continue;
    const a = Math.abs(v), b = Math.abs(r.amount);
    const fees = c === 'AED' ? [0, (t.txFee || 0) + (t.fxFee || 0), Math.abs(r.fee || 0)] : [0, t.feeNative || 0, Math.abs(r.fee || 0)];
    for (const f of fees) best = Math.min(best, Math.abs(a + f - b));
  }
  return best;
}

const tokens = (s: string) => norm(s).split(' ').filter(w => w.length >= 3);
/** True when a word of one name starts the same as a word of the other ("Northw" ~ "Northwind", "Acme de" ~ "ACME.de"). */
export function similarName(a: string, b: string) {
  const ta = tokens(a), tb = tokens(b);
  return ta.some(x => tb.some(y => (x.length >= 4 && y.length >= 4 ? x.slice(0, Math.min(x.length, y.length, 6)) === y.slice(0, Math.min(x.length, y.length, 6)) : x === y)));
}

/** Pairs each transaction with at most one Excel row (and each row with at most one transaction), best first. */
export function matchAll(txs: Tx[], refs: RefEntry[], alreadyUsed: Set<string> = new Set()): Match[] {
  const cands: { t: Tx; r: RefEntry; days: number; score: number }[] = [];
  for (const t of txs) {
    if (t.internal) continue;
    for (const r of refs) {
      if (alreadyUsed.has(r.id)) continue;
      const days = dayDiff(t.date, r.date);
      if (days > MAX_DAYS) continue;
      const gap = amountGap(t, r);
      if (!isFinite(gap)) continue;
      const name = similarName(t.counterparty, r.subject);
      const exact = gap <= TOL;
      const close = gap <= Math.abs(r.amount) * REL && name;
      if (!exact && !close) continue;
      // Lower is better: exact amounts first, then a matching name, then the closer date.
      cands.push({ t, r, days, score: (exact ? 0 : 100) + (name ? 0 : 20) + days });
    }
  }
  cands.sort((a, b) => a.score - b.score);
  const usedT = new Set<string>(), usedR = new Set<string>();
  const out: Match[] = [];
  for (const c of cands) {
    if (usedT.has(c.t.id) || usedR.has(c.r.id)) continue;
    usedT.add(c.t.id); usedR.add(c.r.id);
    out.push({ txId: c.t.id, refId: c.r.id, type: c.r.type, pi: c.r.pi, note: c.r.note, days: c.days });
  }
  return out;
}

/** Re-matches every transaction against the Excel list. Types set by hand are never changed. */
export function rematch(d: Data): { data: Data; matched: number; changed: number } {
  const refs = d.reference || [];
  const ms = matchAll(d.transactions, refs);
  const byTx = new Map(ms.map(m => [m.txId, m]));
  let changed = 0;
  const transactions = d.transactions.map(t => {
    const m = byTx.get(t.id);
    if (m) {
      const n = applyMatch(t, m);
      if (n.type !== t.type || n.pi !== t.pi || n.note !== t.note || n.refId !== t.refId) changed++;
      return n;
    }
    if (t.refId || t.typeBy === 'excel') {
      // Its Excel row is gone: back to the account's default type (unless chosen by hand).
      const acc = d.accounts.find(a => a.id === t.accountId);
      changed++;
      return { ...t, refId: undefined, ...(t.typeBy === 'manual' ? {} : { type: acc?.defaultType || 'U', typeBy: 'auto' as const }) };
    }
    return t;
  });
  return { data: { ...d, transactions }, matched: ms.length, changed };
}

/** Applies a match: Excel decides business/private unless the type was chosen by hand; PI # and comment only fill empty fields. */
export function applyMatch(t: Tx, m: Match): Tx {
  return {
    ...t,
    refId: m.refId,
    ...(t.typeBy !== 'manual' ? { type: m.type, typeBy: 'excel' as const } : {}),
    pi: t.pi || m.pi,
    note: t.note && !/^Transfer (in|out)$/.test(t.note) ? t.note : m.note || t.note,
  };
}
