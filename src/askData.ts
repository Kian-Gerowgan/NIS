// The company's figures for the page "Ask NEXUS-01": a handful of named sets, worked out the same way as on
// the other pages. They are what the assistant gets to read on that page, and what a chart is drawn from.
// Only the company is in here: no income, commission, settlement or private spending of a person, and no
// single cost lines (the operating costs go as one sum).
import { budgetActuals } from './budget';
import { cashflow, convert, settleCur } from './finance';
import { TERM_DAYS, openOf } from './pages/Company';
import type { AskSet, Budget, Data } from './types';
import { today } from './util';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const r0 = (v: number) => Math.round(v);
const r1 = (v: number) => Math.round(v * 10) / 10;
const sum = (xs: number[]) => xs.reduce((t, x) => t + x, 0);
const days = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);

export function companySets(d: Data): { year: string; cur: string; sets: AskSet[] } {
  const now = today(), year = now.slice(0, 4);
  const rates = d.settings.rates;
  const own = (d.budgets || []).find(b => b.year === year);
  // Without a budget for the year the figures are still worked out, against a plan of zero.
  const b: Budget = own || { id: 'none', year, title: '', currency: settleCur(d), projects: [], costs: [], income: [] };
  const cur = b.currency;
  const act = budgetActuals(d, b, true);
  const upto = Math.max(1, act.upto);
  const ps = act.projects;

  const revenue = sum(act.revenue), gp = sum(act.gp), costs = sum(act.costs);
  const bRevenue = sum(ps.map(p => p.budgetRevenue)), bGp = sum(ps.map(p => p.budgetGp)), bCosts = sum(act.lines.map(l => l.budget));
  const assigned = act.lines.some(l => l.payees.length > 0);

  const byCustomer = new Map<string, number>();
  for (const i of d.invoiceBook || []) {
    if (i.side !== 'debitor' || i.cancelled || i.proforma || !i.date.startsWith(year)) continue;
    byCustomer.set(i.party, (byCustomer.get(i.party) || 0) + convert(i.net ?? i.gross, i.currency, cur, rates));
  }
  const customers = [...byCustomer].sort((x, y) => y[1] - x[1]).slice(0, 12);

  const open = (side: 'debitor' | 'creditor') => (d.invoiceBook || [])
    .filter(i => i.side === side && !i.cancelled && !i.proforma && openOf(i) > 0)
    .map(i => ({ label: `${i.party} · ${i.number}`, v: convert(openOf(i), i.currency, cur, rates), late: days(i.date, now) - TERM_DAYS }))
    .sort((x, y) => y.late - x.late).slice(0, 30);
  const rec = open('debitor'), pay = open('creditor');
  const banks = d.accounts.filter(a => a.kind === 'bank' && !a.closed);
  const cash = sum(banks.map(a => convert(a.balance || 0, a.currency, cur as never, rates)));
  const overdue = (xs: { v: number; late: number }[]) => sum(xs.filter(x => x.late > 0).map(x => x.v));

  // Money in and out of the business accounts, as on the page Cash flow: the last twelve months up to this one,
  // so a question about "the last three months" is answered across a turn of the year as well.
  const flow = new Map(cashflow(d).map(f => [f.month, f]));
  const flowCur = settleCur(d);
  const last12 = Array.from({ length: 12 }, (_, k) => {
    const at = new Date(Date.UTC(Number(year), Number(now.slice(5, 7)) - 1 - (11 - k), 1));
    return `${at.getUTCFullYear()}-${String(at.getUTCMonth() + 1).padStart(2, '0')}`;
  });
  const flowOf = (m: string, k: 'in' | 'out' | 'net') => r0(convert(flow.get(m)?.[k] || 0, flowCur, cur, rates));

  const sets: AskSet[] = [
    { id: 'position', title: 'Where the company stands today', unit: cur,
      labels: ['Cash today', 'Receivables open', 'of which overdue', 'Payables open', 'of which overdue', 'Cash after open items'],
      series: [{ name: 'Amount', values: [cash, sum(rec.map(x => x.v)), overdue(rec), sum(pay.map(x => x.v)), overdue(pay), cash + sum(rec.map(x => x.v)) - sum(pay.map(x => x.v))].map(r0) }] },
    { id: 'result', title: `From revenue to result ${year}`, unit: cur, note: `${own ? 'budget without one-off deals' : 'no budget for this year'}${assigned ? '' : '; operating costs are not assigned yet, so they and EBITDA are not known'}`,
      labels: assigned ? ['Revenue', 'Cost of goods', 'Gross profit', 'Operating costs', 'EBITDA'] : ['Revenue', 'Cost of goods', 'Gross profit'],
      series: [
        { name: 'Actual', values: (assigned ? [revenue, revenue - gp, gp, costs, gp - costs] : [revenue, revenue - gp, gp]).map(r0) },
        { name: 'Budget', values: (assigned ? [bRevenue, bRevenue - bGp, bGp, bCosts, bGp - bCosts] : [bRevenue, bRevenue - bGp, bGp]).map(r0) },
      ] },
    { id: 'revenue_by_project', title: `Revenue per project ${year}`, unit: cur, labels: ps.map(p => p.name),
      series: [{ name: 'Actual', values: ps.map(p => r0(p.revenue)) }, { name: 'Budget', values: ps.map(p => r0(p.budgetRevenue)) }] },
    { id: 'gross_profit_by_project', title: `Gross profit per project ${year}`, unit: cur, labels: ps.map(p => p.name),
      series: [{ name: 'Booked', values: ps.map(p => r0(p.gp)) }, { name: 'Still open', values: ps.map(p => r0(p.gpOpen)) }, { name: 'Budget', values: ps.map(p => r0(p.budgetGp)) }] },
    { id: 'margin_by_project', title: `Margin per project ${year}`, unit: '%', note: 'gross profit ÷ revenue', labels: [...ps.map(p => p.name), 'Total'],
      series: [
        { name: 'Actual', values: [...ps.map(p => (p.revenue > 0 ? r1((p.gp / p.revenue) * 100) : 0)), revenue > 0 ? r1((gp / revenue) * 100) : 0] },
        { name: 'Planned', values: [...ps.map(p => (p.budgetRevenue > 0 ? r1((p.budgetGp / p.budgetRevenue) * 100) : 0)), bRevenue > 0 ? r1((bGp / bRevenue) * 100) : 0] },
      ] },
    { id: 'by_month', title: `Revenue and gross profit per month ${year}`, unit: cur, labels: MONTHS.slice(0, upto),
      series: [{ name: 'Revenue', values: act.revenue.slice(0, upto).map(r0) }, { name: 'Gross profit', values: act.gp.slice(0, upto).map(r0) }] },
    { id: 'cashflow_by_month', title: 'Cash flow per month, last 12 months', unit: cur,
      note: 'money that moved on the business accounts, incl. bank fees, without moves between own accounts; money out is written with a minus, as on the page Cash flow; the last month is the current one and not complete; a month with nothing in and nothing out has no bank movements in NFI, which can mean its statements are not imported yet; this is cash, not revenue',
      labels: last12.map(m => `${MONTHS[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`),
      series: [{ name: 'Net', values: last12.map(m => flowOf(m, 'net')) }, { name: 'Money in', values: last12.map(m => flowOf(m, 'in')) }, { name: 'Money out', values: last12.map(m => -flowOf(m, 'out') || 0) }] },
    { id: 'revenue_by_customer', title: `Revenue per customer ${year}`, unit: cur, labels: customers.map(c => c[0]),
      series: [{ name: 'Revenue', values: customers.map(c => r0(c[1])) }, { name: 'Share %', values: customers.map(c => (revenue > 0 ? r1((c[1] / revenue) * 100) : 0)) }] },
    { id: 'receivables_open', title: 'Open receivables', unit: cur, note: `days overdue count from ${TERM_DAYS} days after the invoice date; negative = not due yet`, labels: rec.map(x => x.label),
      series: [{ name: 'Open', values: rec.map(x => r0(x.v)) }, { name: 'Days overdue', values: rec.map(x => x.late) }] },
    { id: 'payables_open', title: 'Open payables', unit: cur, note: `days overdue count from ${TERM_DAYS} days after the invoice date; negative = not due yet`, labels: pay.map(x => x.label),
      series: [{ name: 'Open', values: pay.map(x => r0(x.v)) }, { name: 'Days overdue', values: pay.map(x => x.late) }] },
  ];
  return { year, cur, sets };
}

/** The sets as plain text for the assistant. */
export function setsAsText(sets: AskSet[]): string {
  return sets.map(s => `## ${s.id} — ${s.title} (${s.unit})${s.note ? ` — ${s.note}` : ''}\n${s.labels.length
    ? s.labels.map((l, i) => `${l}: ${s.series.map(x => `${x.name} ${x.values[i]}`).join('; ')}`).join('\n')
    : '(nothing in this set)'}`).join('\n\n');
}

/** The page a set comes from, for the link under an answer. */
export const SET_PAGE: Record<string, { page: string; label: string }> = {
  position: { page: 'overview', label: 'Overview' }, result: { page: 'overview', label: 'Overview' },
  revenue_by_project: { page: 'margin', label: 'Margin' }, gross_profit_by_project: { page: 'margin', label: 'Margin' }, margin_by_project: { page: 'margin', label: 'Margin' },
  by_month: { page: 'budgets', label: 'Budgets' }, cashflow_by_month: { page: 'cashflow', label: 'Cash flow' }, revenue_by_customer: { page: 'margin', label: 'Margin' },
  receivables_open: { page: 'invoices', label: 'Invoices' }, payables_open: { page: 'invoices', label: 'Invoices' },
};
