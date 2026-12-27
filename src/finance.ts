// Calculations for earnings and the settlement between the owner and Nexium, mirroring the Excel:
//   balance = commissions booked (project deals) + manual settlement lines − private spending
// Private spending comes from the Excel list (private columns, amounts incl. fees) for the time before the
// first imported bank statement, and from statement transactions marked Private from then on
// (bank amount + fees), so nothing is counted twice.
import type { Agreement, Currency, Data, Deal, IncomeSource, Project, ShipCur, TradeAccount, Tx } from './types';
import { rateOf } from './types';
import { aed, monthKey, norm, toAed } from './util';
import { isOwnAccount } from './classify';

export const METHOD_LABEL: Record<Deal['method'], string> = {
  margin: 'Margin (revenue − costs) × share',
  savings: 'Savings (previous − new cost) × share',
  percent: 'Percent of an amount',
  fixed: 'Fixed amount',
};
export const FIELD_LABELS: Record<Deal['method'], { a?: string; b?: string; share?: boolean }> = {
  margin: { a: 'Revenue', b: 'Costs', share: true },
  savings: { a: 'Previous cost', b: 'New cost', share: true },
  percent: { a: 'Base amount', share: true },
  fixed: {},
};

const r2 = (v: number) => Math.round(v * 100) / 100;

/** A shipment worked out per product, all in the deal's currency:
 *  saving = (previous landed cost − (CIF price + domestic logistics)) × quantity. */
export function shipCalc(d: Deal) {
  const sh = d.shipment || { rates: {}, lines: [], costs: [], payments: [] };
  const rate = (c: ShipCur) => (c === d.currency ? 1 : sh.rates[c] || 0);
  const applies = (c: { lineIds?: string[] }, id: string) => !c.lineIds?.length || c.lineIds.includes(id);
  const costs = sh.costs.map(cost => {
    const kg = cost.perKg || sh.lines.filter(l => applies(cost, l.id)).reduce((s, l) => s + (l.qty || 0), 0);
    return { cost, kg, perKg: kg ? (cost.amount || 0) / kg : 0, perKgDeal: kg ? ((cost.amount || 0) * rate(cost.currency)) / kg : 0 };
  });
  const lines = sh.lines.map(line => {
    const qty = line.qty || 0;
    const price = (line.price || 0) * rate(line.priceCur);
    const logistics = line.logistics != null ? line.logistics : costs.filter(c => applies(c.cost, line.id)).reduce((s, c) => s + c.perKgDeal, 0);
    const cost = price + logistics;
    const prev = (line.prev || 0) * rate(line.prevCur);
    return { line, qty, price, logistics, cost, prev, savingKg: prev - cost, value: qty * cost, saving: qty * (prev - cost) };
  });
  const sum = (k: 'qty' | 'value' | 'saving') => lines.reduce((s, l) => s + l[k], 0);
  const paid = sh.payments.reduce((s, p) => s + (p.amount || 0) * rate(p.currency), 0);
  const missingRates = [...new Set<ShipCur>([...sh.lines.flatMap(l => [l.priceCur, l.prevCur]), ...sh.costs.map(c => c.currency), ...sh.payments.map(p => p.currency)])].filter(c => c !== d.currency && !sh.rates[c]);
  return { lines, costs, qty: sum('qty'), value: sum('value'), saving: sum('saving'), paid, missingRates, rate };
}

/** A trade order worked out in the deal's currency. Settled (booked): what was really received and paid;
 *  open: the invoice amounts, as what is expected. */
export function orderCalc(d: Deal) {
  const o = d.order || { sales: [], purchases: [] };
  const done = d.status === 'booked';
  const pick = (real?: number, invoiced?: number) => (done ? real ?? invoiced : invoiced ?? real) || 0;
  const rate = (x: { currency: ShipCur; rate?: number }) => (x.currency === d.currency ? 1 : x.rate || 0);
  const sales = o.sales.map(s => ({ s, value: pick(s.received, s.amount) * rate(s), balance: (s.amount || 0) - (s.received || 0) }));
  const purchases = o.purchases.map(p => ({ p, value: pick(p.paid, p.amount) * rate(p), paidDeal: (p.paid || 0) * rate(p), invoiced: (p.amount || 0) * rate(p) }));
  const payments = (o.payments || []).map(p => ({ p, value: (p.amount || 0) * rate(p) }));
  const income = sales.reduce((t, x) => t + x.value, 0);
  const invoiced = purchases.reduce((t, x) => t + x.invoiced, 0);
  // Paid in instalments: the payments list is what was paid; otherwise the "paid" of each invoice.
  const paid = payments.length ? payments.reduce((t, x) => t + x.value, 0) : purchases.reduce((t, x) => t + x.paidDeal, 0);
  const cost = payments.length ? (done ? paid : invoiced) : purchases.reduce((t, x) => t + x.value, 0);
  const missingRates = [...new Set([...o.sales, ...o.purchases, ...(o.payments || [])].filter(x => x.currency !== d.currency && !x.rate).map(x => x.currency))];
  // What your share % applies to: the margin, or the supplier invoices.
  const saving = (o.reference || 0) - cost;
  const base = o.basis === 'cost' ? invoiced : o.basis === 'saving' ? saving : income - cost;
  // What Nexium earned: the margin, or the saving less the customer's own share of it.
  const earned = o.basis === 'saving' ? saving * (1 - (o.partnerShare || 0) / 100) : income - cost;
  return { sales, purchases, payments, income, cost, invoiced, paid, margin: income - cost, saving, earned, base, missingRates };
}

/** the owner's commission for one deal, in the deal's currency. */
export function commission(d: Deal): number {
  const s = (d.share ?? 100) / 100;
  let v = 0;
  if (d.shipment) v = shipCalc(d).saving * s;
  else if (d.order) v = orderCalc(d).base * s;
  else if (d.method === 'margin' || d.method === 'savings') v = ((d.a || 0) - (d.b || 0)) * s;
  else if (d.method === 'percent') v = (d.a || 0) * s;
  else v = d.fixed || 0;
  return Math.round((v + (d.adjust || 0)) * 100) / 100;
}

/** What Nexium earned on a deal in total (deal currency), before the owner's share. */
export function nexiumEarning(d: Deal): number {
  if (d.total != null) return d.total;
  if (d.shipment) return r2(shipCalc(d).saving);
  if (d.order) return r2(orderCalc(d).earned);
  if (d.method === 'margin' || d.method === 'savings') return Math.round(((d.a || 0) - (d.b || 0)) * 100) / 100;
  return commission(d);
}

/** A deal split into what is booked (counts in the settlement) and what is still open.
 *  A shipment is booked product by product: the invoiced ones are booked, the rest is open. */
export function dealSplit(d: Deal): { booked: number; open: number; nexium: number } {
  const full = commission(d);
  if (!d.shipment) return d.status === 'booked' ? { booked: full, open: 0, nexium: nexiumEarning(d) } : { booked: 0, open: full, nexium: 0 };
  const c = shipCalc(d);
  const done = c.lines.filter(l => l.line.booked);
  if (!done.length) return { booked: 0, open: full, nexium: 0 };
  if (done.length === c.lines.length) return { booked: full, open: 0, nexium: nexiumEarning(d) };
  const saving = done.reduce((s, l) => s + l.saving, 0);
  const booked = r2(saving * ((d.share ?? 100) / 100) + (d.adjust || 0));
  return { booked, open: r2(full - booked), nexium: r2(saving) };
}

/** Sums of a customer account; year = only entries dated in that year. */
export function accountCalc(a: TradeAccount, year?: string) {
  const inY = (date: string) => !year || date.startsWith(year);
  const deposits = a.deposits.filter(x => inY(x.date)), invoices = a.invoices.filter(x => inY(x.date)), purchases = a.purchases.filter(x => inY(x.date));
  const sum = <T,>(xs: T[], g: (x: T) => number | undefined) => xs.reduce((t, x) => t + (g(x) || 0), 0);
  const received = sum(deposits, x => x.amount), issued = sum(invoices, x => x.gross), bought = sum(purchases, x => x.gross);
  const fees = sum(deposits, x => x.fee) + sum(purchases, x => x.fee);
  const margin = issued - bought - fees;
  return { deposits, invoices, purchases, received, issued, bought, fees, depositFees: sum(deposits, x => x.fee), purchaseFees: sum(purchases, x => x.fee), balance: received - issued, margin, commission: r2(margin * ((a.share ?? 100) / 100)) };
}

/** A customer account as one booked deal per year, so Earnings and the settlement count it like any other deal. */
export function accountDeals(p: Project): Deal[] {
  const a = p.account;
  if (!a) return [];
  const years = [...new Set([...a.invoices, ...a.purchases, ...a.deposits.filter(x => x.fee)].map(x => x.date.slice(0, 4)).filter(y => /^[0-9]{4}$/.test(y)))].sort();
  return years.map(y => {
    const c = accountCalc(a, y);
    const date = [...c.invoices, ...c.purchases].map(x => x.date).sort().pop() || `${y}-12-31`;
    const last = c.invoices.map(x => x.date).sort().pop() || date;
    return { id: `acct-${p.id}-${y}`, projectId: p.id, title: `Commission ${p.name} · invoices ${y}`, date: last, currency: a.currency, method: 'fixed' as const, fixed: c.commission, total: r2(c.margin), status: 'booked' as const };
  }).filter(d => d.fixed || d.total);
}

/** Every deal: the ones entered one by one, plus the yearly ones worked out from customer accounts. */
export function allDeals(d: Data): Deal[] {
  return [...(d.deals || []), ...(d.projects || []).flatMap(accountDeals)];
}

/** A period for filters: months (YYYY-MM) from and to, both included; null = all time. */
export type Period = { from: string; to: string } | null;
export const inPeriod = (date: string, p: Period) => !p || (date.slice(0, 7) >= p.from && date.slice(0, 7) <= p.to);

/** Converts between currencies through AED with the rates in Settings. */
export function convert(amount: number, from: Currency, to: Currency, rates: Data['settings']['rates']) {
  if (from === to) return amount;
  const inAed = from === 'AED' ? amount : amount * rateOf(rates, from);
  return to === 'AED' ? inAed : inAed / rateOf(rates, to);
}

/** Active projects in the order chosen under Earnings. */
export function orderedProjects(d: Data) {
  const list = (d.projects || []).filter(p => !p.archived);
  return list.map((p, i) => ({ p, k: p.order ?? 1000 + i })).sort((a, b) => a.k - b.k).map(x => x.p);
}

export const settleCur =(d: Data): Currency => d.settings.settleCurrency || 'USD';

/** Months (YYYY-MM) an income source is due, up to and including `until`. */
export function dueMonths(s: IncomeSource, until: string): string[] {
  const out: string[] = [];
  let [y, m] = s.start.split('-').map(Number);
  const end = s.end && s.end < until ? s.end : until;
  for (let i = 0; i < 600; i++) {
    const k = `${y}-${String(m).padStart(2, '0')}`;
    if (k > end) break;
    out.push(k);
    m++; if (m > 12) { m = 1; y++; }
  }
  return out;
}

export interface LedgerLine { date: string; title: string; detail?: string; amount: number; kind: 'commission' | 'private' | 'entry'; }

/** Excel rows already matched to an imported statement transaction. They are counted through the
 *  statement, even when the Excel date falls before the first statement (e.g. booked 29 Sep, cleared 1 Oct). */
function matchedRefs(d: Data) {
  return new Set(d.transactions.filter(t => t.source === 'import' && t.refId).map(t => t.refId!));
}

/** The settlement account with Nexium, in the settlement currency. */
export function settlement(d: Data) {
  const cur = settleCur(d);
  const rates = d.settings.rates;
  const imported = d.transactions.filter(t => t.source === 'import');
  const cutoff = imported.length ? imported.reduce((m, t) => (t.date < m ? t.date : m), imported[0].date) : null;

  const lines: LedgerLine[] = [];
  // Commissions booked
  const projects = new Map((d.projects || []).map(p => [p.id, p.name]));
  let commissions = 0, openCommissions = 0;
  for (const deal of allDeals(d)) {
    const sp = dealSplit(deal);
    const v = convert(sp.booked, deal.currency, cur, rates);
    if (sp.booked) {
      commissions += v;
      lines.push({ date: deal.date, title: projects.get(deal.projectId) || 'Project', detail: deal.title + (sp.open ? ' (invoiced part)' : ''), amount: v, kind: 'commission' });
    }
    openCommissions += convert(sp.open, deal.currency, cur, rates);
  }
  // Private spending, grouped per month
  const perMonth = new Map<string, { excel: number; bank: number }>();
  const add = (date: string, k: 'excel' | 'bank', v: number) => {
    const m = monthKey(date);
    const e = perMonth.get(m) || { excel: 0, bank: 0 };
    e[k] += v; perMonth.set(m, e);
  };
  let privateExcel = 0, privateBank = 0;
  const inStatements = matchedRefs(d);
  for (const r of d.reference || []) {
    if (r.type !== 'P' || (cutoff && r.date >= cutoff) || inStatements.has(r.id)) continue;
    const v = convert(r.amount, r.currency, cur, rates);
    privateExcel += v; add(r.date, 'excel', v);
  }
  for (const t of d.transactions) {
    if (t.type !== 'P' || t.internal || (cutoff && t.date < cutoff && t.source !== 'manual')) continue;
    const inAed = aed(t, rates) - (t.txFee || 0) - (t.fxFee || 0);
    const v = convert(inAed, 'AED', cur, rates);
    privateBank += v; add(t.date, 'bank', v);
  }
  [...perMonth.entries()].forEach(([m, e]) => {
    const v = e.excel + e.bank;
    if (v) lines.push({ date: `${m}-28`, title: 'Private spending', detail: e.excel && e.bank ? 'Excel list + bank statements' : e.excel ? 'from the Excel list' : 'from bank statements', amount: v, kind: 'private' });
  });
  // Manual lines
  let entries = 0;
  for (const e of d.settlementEntries || []) {
    const v = convert(e.amount, e.currency, cur, rates);
    entries += v;
    lines.push({ date: e.date, title: e.title, detail: e.note, amount: v, kind: 'entry' });
  }
  lines.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  let run = 0;
  const ledger = lines.map(l => ({ ...l, balance: (run += l.amount) }));
  return { cur, cutoff, commissions, openCommissions, privateExcel, privateBank, entries, balance: commissions + privateExcel + privateBank + entries, ledger };
}

/** The bank payments that belong to an agreement: same currency and amount, counterparty carries the agreement's text. */
export function agreementPayments(d: Data, a: Agreement): Tx[] {
  const m = norm(a.match || '');
  if (!m) return [];
  return d.transactions.filter(t => !t.internal && t.amount < 0 && t.currency === a.currency && Math.abs(-t.amount - a.amount) < 0.005
    && norm(t.counterparty).includes(m) && monthKey(t.date) >= a.start && (!a.end || monthKey(t.date) <= a.end))
    .sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0));
}

/** Transaction id → the part (AED, positive) passed on under a private agreement. It left the bank account,
 *  so it stays in the cash flow, but it is neither business nor private spending. */
export function passedOn(d: Data): Map<string, number> {
  const out = new Map<string, number>();
  for (const a of d.agreements || []) {
    if (a.kind !== 'split' || a.keep == null) continue;
    const rest = Math.max(0, a.amount - a.keep);
    if (rest) for (const t of agreementPayments(d, a)) out.set(t.id, toAed(rest, a.currency, d.settings.rates));
  }
  return out;
}

/** Business or private spending in a year (settlement currency, incl. fees, as a positive number):
 *  Excel list before the first imported statement, bank statements from then on. */
export function spendInYear(d: Data, year: string, type: 'B' | 'P') {
  const cur = settleCur(d);
  const rates = d.settings.rates;
  const imported = d.transactions.filter(t => t.source === 'import');
  const cutoff = imported.length ? imported.reduce((m, t) => (t.date < m ? t.date : m), imported[0].date) : null;
  let sum = 0;
  const aside = passedOn(d);
  const inStatements = matchedRefs(d);
  for (const r of d.reference || []) {
    if (r.type !== type || !r.date.startsWith(year) || (cutoff && r.date >= cutoff) || r.amount >= 0 || inStatements.has(r.id)) continue;
    if (/^(AED|USD|EUR|GBP) to (AED|USD|EUR|GBP)/i.test(r.subject)) continue; // own-account exchanges
    if (/\bexcha?n?ge\b/i.test(r.note || '')) continue; // "Exchange", "Inter Company Exchange": currency moved, not spent
    if (isOwnAccount(r.subject, d.settings.ownAccounts)) continue; // moves to your own accounts
    sum += convert(r.amount, r.currency, cur, rates);
  }
  for (const t of d.transactions) {
    if (t.type !== type || t.internal || !t.date.startsWith(year) || (cutoff && t.date < cutoff && t.source !== 'manual')) continue;
    const v = aed(t, rates) - (t.txFee || 0) - (t.fxFee || 0);
    if (v < 0) sum += convert(Math.min(0, v + (aside.get(t.id) || 0)), 'AED', cur, rates);
  }
  return -sum;
}

/** The single spendings behind spendInYear: date, payee and amount (settlement currency, positive), and where each comes from. */
export function spendItems(d: Data, year: string, type: 'B' | 'P') {
  const cur = settleCur(d);
  const rates = d.settings.rates;
  const imported = d.transactions.filter(t => t.source === 'import');
  const cutoff = imported.length ? imported.reduce((m, t) => (t.date < m ? t.date : m), imported[0].date) : null;
  const out: { date: string; payee: string; amount: number; /** the bank's fees inside the amount */ fee: number; source: 'excel' | 'bank' }[] = [];
  const aside = passedOn(d);
  const inStatements = matchedRefs(d);
  for (const r of d.reference || []) {
    if (r.type !== type || !r.date.startsWith(year) || (cutoff && r.date >= cutoff) || r.amount >= 0 || inStatements.has(r.id)) continue;
    if (/^(AED|USD|EUR|GBP) to (AED|USD|EUR|GBP)/i.test(r.subject)) continue;
    if (/\bexcha?n?ge\b/i.test(r.note || '')) continue;
    if (isOwnAccount(r.subject, d.settings.ownAccounts)) continue;
    out.push({ date: r.date, payee: r.subject, amount: -convert(r.amount, r.currency, cur, rates), fee: 0, source: 'excel' });
  }
  for (const t of d.transactions) {
    if (t.type !== type || t.internal || !t.date.startsWith(year) || (cutoff && t.date < cutoff && t.source !== 'manual')) continue;
    const v = aed(t, rates) - (t.txFee || 0) - (t.fxFee || 0);
    if (v < 0) out.push({ date: t.date, payee: t.counterparty, amount: -convert(Math.min(0, v + (aside.get(t.id) || 0)), 'AED', cur, rates), fee: convert((t.txFee || 0) + (t.fxFee || 0), 'AED', cur, rates), source: 'bank' });
  }
  return out;
}

/** Nexium's cash flow per month (settlement currency): business money in and out, incl. bank fees.
 *  Excel list before the first imported statement, bank statements from then on; moves between own accounts left out. */
export function cashflow(d: Data) {
  const cur = settleCur(d);
  const rates = d.settings.rates;
  const imported = d.transactions.filter(t => t.source === 'import');
  const cutoff = imported.length ? imported.reduce((m, t) => (t.date < m ? t.date : m), imported[0].date) : null;
  const inStatements = matchedRefs(d);
  const months = new Map<string, { in: number; out: number }>();
  const add = (date: string, v: number) => {
    const m = monthKey(date);
    const e = months.get(m) || { in: 0, out: 0 };
    if (v > 0) e.in += v; else e.out -= v;
    months.set(m, e);
  };
  for (const r of d.reference || []) {
    if (r.type !== 'B' || !r.date || (cutoff && r.date >= cutoff) || inStatements.has(r.id)) continue;
    if (/^(AED|USD|EUR|GBP) to (AED|USD|EUR|GBP)/i.test(r.subject) || /excha?n?ge/i.test(r.note || '') || isOwnAccount(r.subject, d.settings.ownAccounts)) continue;
    add(r.date, convert(r.amount, r.currency, cur, rates));
  }
  for (const t of d.transactions) {
    if (t.type !== 'B' || t.internal || (cutoff && t.date < cutoff && t.source !== 'manual')) continue;
    add(t.date, convert(aed(t, rates) - (t.txFee || 0) - (t.fxFee || 0), 'AED', cur, rates));
  }
  return [...months.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([month, v]) => ({ month, ...v, net: v.in - v.out }));
}

/** Earnings in a year (settlement currency): commissions booked + fixed income received. */
export function earningsInYear(d: Data, year: string) {
  const cur = settleCur(d);
  const rates = d.settings.rates;
  const commissions = allDeals(d).filter(x => x.date.startsWith(year)).reduce((s, x) => s + convert(dealSplit(x).booked, x.currency, cur, rates), 0);
  const fixed = (d.incomeSources || []).reduce((s, src) => s + Object.keys(src.received).filter(m => m.startsWith(year)).length * convert(src.amount, src.currency, cur, rates), 0);
  return { commissions, fixed, total: commissions + fixed };
}
