// Budget against what actually happened, per month of a budget's year, in the budget's currency.
//   Revenue          invoices issued (Invoices page), net; cancelled and proforma invoices left out
//   Gross profit     what Nexium earned on booked deals (Earnings), by deal date
//   Operating costs  business payments whose payee is assigned to a cost line of the budget
import type { Budget, BudgetProject, Data } from './types';
import { allDeals, convert, dealSplit, nexiumEarning, passedOn } from './finance';
import { aed, norm } from './util';

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const zeros = () => Array.from({ length: 12 }, () => 0);
const tokens = (s?: string) => (s || '').split(/[,/]/).map(norm).filter(x => x.length > 2);
const oneOffParts = (p: BudgetProject) => (p.parts || []).filter(x => x.oneOff);

/** The budget per month: its own months where given, else each quarter spread over its three months, else the year over twelve. */
export function planMonths(b: Budget, k: 'revenue' | 'gp' | 'costs', withoutOneOff: boolean): number[] {
  const year = k === 'costs' ? sum(b.costs.map(c => c.amount)) : sum(b.projects.map(p => p[k]));
  const out = b.months?.[k]?.length === 12 ? [...b.months[k]!] : b.quarters ? b.quarters[k].flatMap(q => [q / 3, q / 3, q / 3]) : zeros().map(() => year / 12);
  if (withoutOneOff && k !== 'costs') {
    for (const part of b.projects.flatMap(oneOffParts)) {
      const ms = part.quarter ? [0, 1, 2].map(i => (part.quarter! - 1) * 3 + i) : zeros().map((_, i) => i);
      ms.forEach(i => { out[i] -= part[k] / ms.length; });
    }
  }
  return out;
}

export interface ProjectActual { name: string; budgetRevenue: number; budgetGp: number; revenue: number; gp: number; gpOpen: number }
export interface CostActual { group: string; budget: number; actual: number; match: string; payees: string[] }

export function budgetActuals(d: Data, b: Budget, withoutOneOff: boolean) {
  const rates = d.settings.rates;
  const cur = b.currency;
  const inYear = (date?: string) => !!date && date.startsWith(b.year);
  const mi = (date: string) => Number(date.slice(5, 7)) - 1;
  const revenue = zeros(), gp = zeros(), gpOpen = zeros(), costs = zeros();

  const off = (p: BudgetProject, k: 'revenue' | 'gp') => (withoutOneOff ? sum(oneOffParts(p).map(x => x[k])) : 0);
  const projects: ProjectActual[] = b.projects.map(p => ({ name: p.name, budgetRevenue: p.revenue - off(p, 'revenue'), budgetGp: p.gp - off(p, 'gp'), revenue: 0, gp: 0, gpOpen: 0 }));
  const other: ProjectActual = { name: 'Other', budgetRevenue: 0, budgetGp: 0, revenue: 0, gp: 0, gpOpen: 0 };
  const keys = b.projects.map(p => tokens(p.match || p.name));
  const projectOf = (name: string) => {
    const n = norm(name);
    const i = keys.findIndex(ts => ts.some(t => n.includes(t) || (n.length > 2 && t.includes(n))));
    return i >= 0 ? projects[i] : other;
  };

  for (const i of d.invoiceBook || []) {
    if (i.side !== 'debitor' || i.cancelled || i.proforma || !inYear(i.date)) continue;
    const v = convert(i.net ?? i.gross, i.currency, cur, rates);
    revenue[mi(i.date)] += v;
    projectOf(i.party).revenue += v;
  }

  const names = new Map((d.projects || []).map(p => [p.id, p.name]));
  for (const deal of allDeals(d)) {
    if (!inYear(deal.date)) continue;
    const sp = dealSplit(deal);
    const booked = convert(sp.nexium, deal.currency, cur, rates);
    const open = convert(Math.max(0, nexiumEarning(deal) - sp.nexium), deal.currency, cur, rates);
    gp[mi(deal.date)] += booked; gpOpen[mi(deal.date)] += open;
    const p = projectOf(names.get(deal.projectId) || '');
    p.gp += booked; p.gpOpen += open;
  }

  // Operating costs: the Excel list before the first imported statement, bank statements from then on (as everywhere else).
  const groups = [...new Set(b.costs.map(c => c.group))];
  const lines: CostActual[] = groups.map(g => ({ group: g, budget: sum(b.costs.filter(c => c.group === g).map(c => c.amount)), actual: 0, match: b.costMatch?.[g] || '', payees: [] }));
  const lineKeys = lines.map(l => l.match.split(',').map(norm).filter(Boolean));
  const book = (date: string, payee: string, text: string, v: number) => {
    const n = norm(text);
    const i = lineKeys.findIndex(ts => ts.some(t => n.includes(t)));
    if (i < 0 || v <= 0) return;
    costs[mi(date)] += v; lines[i].actual += v;
    if (!lines[i].payees.includes(payee)) lines[i].payees.push(payee);
  };
  const imported = d.transactions.filter(t => t.source === 'import');
  const cutoff = imported.length ? imported.reduce((m, t) => (t.date < m ? t.date : m), imported[0].date) : null;
  const inStatements = new Set(imported.map(t => t.refId).filter(Boolean));
  for (const r of d.reference || []) {
    if (r.type !== 'B' || r.amount >= 0 || !inYear(r.date) || (cutoff && r.date >= cutoff) || inStatements.has(r.id)) continue;
    book(r.date, r.subject, `${r.subject} ${r.note || ''}`, -convert(r.amount, r.currency, cur, rates));
  }
  const aside = passedOn(d);
  for (const t of d.transactions) {
    if (t.type !== 'B' || t.internal || !inYear(t.date) || (cutoff && t.date < cutoff && t.source !== 'manual')) continue;
    const v = Math.min(0, aed(t, rates) - (t.txFee || 0) - (t.fxFee || 0) + (aside.get(t.id) || 0));
    book(t.date, t.counterparty, `${t.counterparty} ${t.note || ''}`, -convert(v, 'AED', cur, rates));
  }

  if (other.revenue || other.gp || other.gpOpen) projects.push(other);
  // Months that can hold actual figures: all of a past year, up to the running month of this year, none of a future one.
  const now = new Date();
  const thisYear = String(now.getFullYear());
  const upto = b.year < thisYear ? 12 : b.year > thisYear ? 0 : now.getMonth() + 1;
  return { revenue, gp, gpOpen, costs, projects, lines, upto };
}
