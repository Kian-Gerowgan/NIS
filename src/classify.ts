// Decides business / private for every transaction that wasn't chosen by hand. Order of evidence:
//   1. chosen by hand (never touched here)
//   2. "Always" rules (counterparty name contains the rule, e.g. "lufthansa")
//   3. the matching row in the Excel list
//   4. learned: earlier choices for the same counterparty and direction (by hand or from Excel) — only when
//      they all agree; if you once chose business and once private, the app asks again
//   5. the account's default (bank = business, card = to review)
import type { Account, Data, RefEntry, Rule, Tx, TxType } from './types';
import { norm } from './util';

const squash = (s: string) => norm(s).replace(/ /g, '');

/** The "Always" rule for a counterparty: the longest rule text contained in the name (spaces ignored). */
export function ruleFor(counterparty: string, rules: Rule[]): Rule | undefined {
  const n = squash(counterparty);
  let best: Rule | undefined;
  for (const r of rules) {
    const m = squash(r.match);
    if (m.length >= 3 && n.includes(m) && (!best || m.length > squash(best.match).length)) best = r;
  }
  return best;
}

export interface Learned { key: string; label: string; dir: 'in' | 'out'; B: number; P: number; }
const dir = (amount: number): 'in' | 'out' => (amount < 0 ? 'out' : 'in');
export const learnKey = (counterparty: string, amount: number) => `${norm(counterparty)}|${dir(amount)}`;

/** What the app has learned per counterparty + direction from decisions made by hand or by the Excel list. */
export function learnedFrom(txs: Tx[]): Map<string, Learned> {
  const out = new Map<string, Learned>();
  for (const t of txs) {
    if (t.internal || t.type === 'U' || (t.typeBy !== 'manual' && t.typeBy !== 'excel')) continue;
    const key = learnKey(t.counterparty, t.amount);
    const e = out.get(key) || { key, label: t.counterparty, dir: dir(t.amount), B: 0, P: 0 };
    e[t.type]++;
    out.set(key, e);
  }
  return out;
}
export const learnedType = (e?: Learned): 'B' | 'P' | null => (!e ? null : e.B && !e.P ? 'B' : e.P && !e.B ? 'P' : null);

type Decision = { type: TxType; typeBy: NonNullable<Tx['typeBy']> };
function decide(t: { counterparty: string; amount: number; refId?: string }, rules: Rule[], refs: Map<string, RefEntry>, learned: Map<string, Learned>, acc?: Account): Decision {
  const r = ruleFor(t.counterparty, rules);
  if (r) return { type: r.type, typeBy: 'rule' };
  const ref = t.refId ? refs.get(t.refId) : undefined;
  if (ref) return { type: ref.type, typeBy: 'excel' };
  const l = learnedType(learned.get(learnKey(t.counterparty, t.amount)));
  if (l) return { type: l, typeBy: 'learned' };
  return { type: acc?.defaultType || 'U', typeBy: 'auto' };
}

/** Type a not-yet-imported transaction would get (import preview). */
export function typeFor(t: { counterparty: string; amount: number }, acc: Account | undefined, d: Data): Decision {
  return decide(t, d.rules, new Map(), learnedFrom(d.transactions), acc);
}

/** True when the counterparty is one of your own accounts (Settings › Own accounts). */
export function isOwnAccount(counterparty: string, own: string[] = []) {
  const n = squash(counterparty);
  return own.some(o => { const m = squash(o); return m.length >= 3 && n.includes(m); });
}

/** Re-decides every transaction not chosen by hand. Returns the same object when nothing changed. */
export function classify(d: Data): Data {
  const refs = new Map((d.reference || []).map(r => [r.id, r]));
  const accs = new Map(d.accounts.map(a => [a.id, a]));
  const own = d.settings.ownAccounts || [];
  let changed = false;
  // Transfers to / from your own accounts first: they are neither business nor private.
  let txs = d.transactions.map(t => {
    const isOwn = isOwnAccount(t.counterparty, own);
    if (isOwn && !t.internal) { changed = true; return { ...t, internal: true, ownTransfer: true }; }
    if (!isOwn && t.ownTransfer) { changed = true; const { ownTransfer: _o, internal: _i, ...rest } = t; return rest as Tx; }
    return t;
  });
  const learned = learnedFrom(txs);
  txs = txs.map(t => {
    if (t.internal || t.typeBy === 'manual' || (t.source === 'manual' && !t.typeBy)) return t;
    const n = decide(t, d.rules, refs, learned, accs.get(t.accountId));
    if (n.type === t.type && n.typeBy === t.typeBy) return t;
    changed = true;
    return { ...t, ...n };
  });
  return changed ? { ...d, transactions: txs } : d;
}
