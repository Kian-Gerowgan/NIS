// Where the company stands, at the top of the Overview:
//   today       cash, open receivables and payables (from the Invoices page, due 30 days after the invoice date)
//   this year   revenue, gross profit, operating costs and EBITDA against the budget
//   ahead       free cash at three month ends, where the revenue comes from, obligations entered by hand
import { useMemo, useState, type ReactNode } from 'react';
import { useStore } from '../store';
import { budgetActuals } from '../budget';
import { agreementPayments, allDeals, convert, dealSplit, settleCur } from '../finance';
import { invoicePaid } from './Invoices';
import { CURRENCIES, type Budget, type Currency, type InvoiceRecord, type Obligation } from '../types';
import { Modal, ask } from '../ui';
import { longDate, money, monthLabel, parseAmount, shortDate, today, uid } from '../util';
import type { Page } from '../App';

export const TERM_DAYS = 30;
/** What is still open on an invoice. Paid short by less than a tenth: the banks kept the rest as fees, nothing is open. */
const SHORT = 0.1;
export const openOf = (i: InvoiceRecord) => { const paid = invoicePaid(i), gap = i.gross - paid; return gap > 0.005 && !(paid > 0 && gap < i.gross * SHORT) ? gap : 0; };
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
/** A date that is not a real day (as some read invoices carry) is handed back unchanged instead of stopping the page. */
const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00Z`); if (isNaN(d.getTime())) return iso; d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);
const whole = (n: number, signed = false) => money(Math.round(n), signed).replace(/\.00$/, '');
const short = (n: number) => (Math.abs(n) >= 1000 ? `${n < 0 ? '−' : ''}${Math.round(Math.abs(n) / 1000)}k` : whole(n));
const pct = (part: number, of: number) => (of > 0 ? `${Math.round((part / of) * 100)} %` : '—');

/** Notes of a budget line that say it is paid every month, and the month names a yearly line is paid in. */
const MONTHLY = /\/\s*month|monthly|per month/i;
const MONTH_KEYS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_NAME = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i;
const GRID = 'grid gap-3 grid-cols-1 sm:grid-cols-2 xl:grid-cols-4';
/** The row of today's figures: three tiles, Free cash below them over the full width. */
const GRID3 = 'grid gap-3 grid-cols-1 sm:grid-cols-2 xl:grid-cols-3';
const Head = ({ children }: { children: ReactNode }) => <div className="text-xs font-semibold tracking-[.08em] uppercase text-note mt-2">{children}</div>;

function Tile({ label, value, unit, tone, sub, bar, onClick, className = '' }: { className?: string; label: string; value: string; unit?: string; tone?: string; sub?: ReactNode; bar?: number | null; onClick?: () => void }) {
  const body = (
    <>
      <div className="kpi-label">{label}</div>
      <div className={`kpi-value ${tone || ''}`}>{value}{unit && value !== '—' && <span className="kpi-unit">{unit}</span>}</div>
      {bar !== undefined && <div className="mt-2.5 h-1.5 rounded-full bg-line overflow-hidden"><div className="h-full rounded-full bg-nfi" style={{ width: `${Math.max(0, Math.min(100, bar || 0))}%` }} /></div>}
      {sub && <div className="kpi-sub">{sub}</div>}
    </>
  );
  return onClick ? <button type="button" onClick={onClick} className={`kpi text-left hover:border-edge ${className}`}>{body}</button> : <div className={`kpi ${className}`}>{body}</div>;
}

/** meeting: the view shown to others, without the controls for entering data. */
export function CompanyStatus({ go, meeting }: { go: (p: Page) => void; meeting?: boolean }) {
  const { data } = useStore();
  const [edit, setEdit] = useState<Obligation | null | undefined>(undefined);
  const [costsOpen, setCostsOpen] = useState(false);
  const cur = settleCur(data);
  const rates = data.settings.rates;
  const now = today();
  const year = now.slice(0, 4);

  const c = useMemo(() => {
    const to = (v: number, from: Currency, target: Currency = cur) => convert(v, from, target, rates);

    // Cash and how fresh the statements are.
    const banks = data.accounts.filter(a => a.kind === 'bank' && !a.closed);
    const cash = sum(banks.map(a => to(a.balance || 0, a.currency)));
    const noBalance = banks.filter(a => a.balance == null).length;
    const dataTo = data.transactions.filter(t => t.source === 'import').reduce((m, t) => (t.date > m ? t.date : m), '');

    // Open invoices: what is not paid yet, due 30 days after the invoice date; plus the lines entered by hand.
    const open = [
      ...(data.invoiceBook || []).filter(i => !i.cancelled && !i.proforma && openOf(i) > 0)
        .map(i => ({ rec: i.side === 'debitor', due: addDays(i.date, TERM_DAYS), v: to(openOf(i), i.currency) })),
      ...(data.invoices || []).filter(i => !i.done).map(i => ({ rec: i.kind === 'receivable', due: i.date, v: to(i.amount, i.currency) })),
    ];
    const side = (rec: boolean) => {
      const list = open.filter(o => o.rec === rec);
      const overdue = list.filter(o => o.due < now);
      const soon = list.filter(o => o.due >= now && o.due <= addDays(now, 14));
      return { total: sum(list.map(o => o.v)), count: list.length, overdue: sum(overdue.map(o => o.v)), overdueCount: overdue.length, soon: sum(soon.map(o => o.v)) };
    };
    const rec = side(true), pay = side(false);

    // This year against the budget (in the budget's currency). One-off deals of the budget are left out,
    // so the year is measured against the running business.
    const budget = (data.budgets || []).find(b => b.year === year);
    const b: Budget = budget || { id: '', year, title: '', currency: cur, projects: [], costs: [], income: [] };
    const act = budgetActuals(data, b, true);
    const oneOff = b.projects.some(p => (p.parts || []).some(x => x.oneOff));
    const assigned = act.lines.some(l => l.match.trim());
    const year$ = {
      cur: b.currency, has: !!budget, upto: act.upto, assigned, oneOff,
      revenue: sum(act.revenue), gp: sum(act.gp), gpOpen: sum(act.gpOpen), costs: sum(act.costs),
      bRevenue: sum(act.projects.map(p => p.budgetRevenue)), bGp: sum(act.projects.map(p => p.budgetGp)), bCosts: sum(b.costs.map(x => x.amount)),
    };

    // Where the revenue and the gross profit come from this year.
    const byParty = new Map<string, number>();
    for (const i of data.invoiceBook || []) {
      if (i.side !== 'debitor' || i.cancelled || i.proforma || !i.date.startsWith(year)) continue;
      byParty.set(i.party, (byParty.get(i.party) || 0) + to(i.net ?? i.gross, i.currency));
    }
    const parties = [...byParty.values()].sort((x, y) => y - x);
    const byProject = new Map<string, number>();
    for (const d of allDeals(data)) {
      if (!d.date.startsWith(year)) continue;
      byProject.set(d.projectId, (byProject.get(d.projectId) || 0) + to(dealSplit(d).nexium, d.currency));
    }
    const projects = [...byProject.values()].filter(v => v > 0).sort((x, y) => y - x);
    const share = (part: number, all: number[]) => (sum(all) > 0 ? part / sum(all) : null);
    const mix = { top1: share(parties[0] || 0, parties), top3: share(sum(parties.slice(0, 3)), parties), project: share(projects[0] || 0, projects) };

    // Obligations entered by hand.
    const duties = (data.obligations || []).filter(o => !o.done).sort((x, y) => ((x.due || '9') < (y.due || '9') ? -1 : 1));

    // Free cash at the end of this month and the two after: cash + receivables due − payables due − running costs − obligations due.
    // Running costs: the operating costs of the budget (its month, else its quarter, else a twelfth of the year) plus the agreements.
    const months = [0, 1, 2].map(n => { const d = new Date(Date.UTC(+year, +now.slice(5, 7) - 1 + n, 1)); return d.toISOString().slice(0, 7); });
    const budgets = (data.budgets || []).filter(x => sum(x.costs.map(l => l.amount)) > 0).sort((x, y) => (x.year < y.year ? 1 : -1));
    const budgetOf = (m: string) => budgets.find(x => x.year === m.slice(0, 4)) || budgets.find(x => x.year < m.slice(0, 4));
    // A budget line is a monthly cost when its note says so; else it is paid once a year, in the month its note names.
    // A budget without any such note is spread evenly over the year.
    const plain = (bm: Budget) => !bm.costs.some(l => MONTHLY.test(l.note || ''));
    const rhythm = (bm: Budget, l: Budget['costs'][number]): 'monthly' | number | null => {
      if (plain(bm) || MONTHLY.test(l.note || '')) return 'monthly';
      const hit = (l.note || '').match(MONTH_NAME);
      return hit ? MONTH_KEYS.indexOf(hit[1].slice(0, 3).toLowerCase()) : null;
    };
    const planned = (m: string, once = true) => {
      const bm = budgetOf(m);
      if (!bm) return 0;
      const i = +m.slice(5, 7) - 1;
      return to(sum(bm.costs.map(l => { const r = rhythm(bm, l); return r === 'monthly' ? l.amount / 12 : once && r === i ? l.amount : 0; })), bm.currency);
    };
    const running = (data.agreements || []).map(a => ({ a, paid: new Set(agreementPayments(data, a).map(t => a.paidFor?.[t.id] || t.date.slice(0, 7))) }));
    const fixed = (m: string) => sum(running.filter(r => r.a.start <= m && (!r.a.end || r.a.end >= m) && !r.paid.has(m)).map(r => to(r.a.amount, r.a.currency)));
    let level = cash, from = '', agreed = 0;
    const points = [{ label: 'today', v: cash, inv: 0, costs: 0, bare: cash }];
    months.forEach((m, n) => {
      const end = `${m}-31`;
      const inWindow = (due: string) => due > from && due <= end;
      // Of the month that is running, only the days still to come.
      const days = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate();
      const left = n === 0 ? (days - +now.slice(8, 10)) / days : 1;
      const inv = sum(open.filter(o => inWindow(o.due < now ? now : o.due)).map(o => (o.rec ? o.v : -o.v)));
      agreed += fixed(m);
      const costs = planned(m) * left + fixed(m) + sum(duties.filter(o => o.amount && o.due && inWindow(o.due < now ? now : o.due)).map(o => to(o.amount!, o.currency)));
      level += inv - costs;
      // bare: the same figure had the agreements not been paid.
      points.push({ label: monthLabel(m, false), v: level, inv, costs, bare: level + agreed });
      from = end;
    });
    // What the running costs are made of, for the first full month ahead; and what is paid once a year.
    const next = months[1], nb = budgetOf(next);
    const live = running.filter(r => r.a.start <= next && (!r.a.end || r.a.end >= next));
    const made = {
      month: monthLabel(next), budgetYear: nb?.year, planned: planned(next, false), fixed: sum(live.map(r => to(r.a.amount, r.a.currency))),
      monthly: (nb?.costs || []).filter(l => rhythm(nb!, l) === 'monthly').map(l => ({ id: l.id, name: l.name, v: to(l.amount / 12, nb!.currency) })).sort((x, y) => y.v - x.v),
      yearly: (nb?.costs || []).filter(l => rhythm(nb!, l) !== 'monthly').map(l => { const r = rhythm(nb!, l) as number | null; return { id: l.id, name: l.name, v: to(l.amount, nb!.currency), when: r == null ? '' : monthLabel(`${nb!.year}-${String(r + 1).padStart(2, '0')}`, false), inside: r != null && months.some(m => m.startsWith(nb!.year) && +m.slice(5, 7) - 1 === r) }; }).sort((x, y) => y.v - x.v),
      agreements: live.map(r => ({ id: r.a.id, name: r.a.title, v: to(r.a.amount, r.a.currency) })),
      parties: [...new Set(running.filter(r => months.some(m => r.a.start <= m && (!r.a.end || r.a.end >= m))).map(r => r.a.party).filter(Boolean))].join(' and '),
    };
    return { cash, banks: banks.length, noBalance, dataTo, rec, pay, year$, mix, duties, points, made, agreed };
  }, [data, cur, rates, now, year]);

  const amt = (n: number, signed = false) => `${whole(n, signed)} ${cur}`;
  const y = c.year$;
  const age = c.dataTo ? daysBetween(c.dataTo, now) : null;
  const period = y.upto > 1 ? `Jan to ${monthLabel(`${year}-${String(y.upto).padStart(2, '0')}`, false)}` : 'Jan';
  const against = (v: number, budget: number) => (y.has && budget > 0 ? `${pct(v, budget)} of ${whole(budget)} budget` : y.has ? 'no budget for this line' : `no budget for ${year}`);
  const warnAbove = (s: number | null) => (s != null && s > 0.5 ? 'text-warn' : '');
  const ebitda = y.gp - y.costs;

  // From revenue to result: each step starts where the one before ended. Heights are shares of the revenue.
  const top = Math.max(1, y.revenue);
  const part = (v: number) => Math.max(0, Math.min(1, v / top));
  // From gross profit on the bars get their own scale; against the revenue they would be thin lines.
  const part2 = (v: number) => Math.max(0, Math.min(1, v / Math.max(1, y.gp)));
  const plan = (v: number, budget: number) => (y.has && budget > 0 ? `${pct(v, budget)} of budget` : y.has ? 'not budgeted' : `no budget for ${year}`);
  const steps: { k: string; v: number | null; from: number; size: number; fill: string; sub: ReactNode; tone?: string; zoom?: boolean }[] = [
    { k: 'Revenue', v: y.revenue, from: 0, size: part(y.revenue), fill: 'bg-nfi', sub: plan(y.revenue, y.bRevenue) },
    { k: 'Cost of goods', v: -(y.revenue - y.gp), from: part(y.gp), size: part(y.revenue - y.gp), fill: 'bg-edge', sub: 'revenue − gross profit' },
    { k: 'Gross profit', v: y.gp, from: 0, size: part2(y.gp), fill: 'bg-nfi', zoom: true, sub: <>{plan(y.gp, y.bGp)}{y.revenue > 0 && ` · margin ${((y.gp / y.revenue) * 100).toFixed(1)} %`}</> },
    { k: 'Operating costs', v: y.assigned ? -y.costs : null, from: part2(Math.max(0, ebitda)), size: part2(Math.min(y.costs, y.gp)), fill: 'bg-edge', sub: y.assigned ? plan(y.costs, y.bCosts) : <span className="text-warn">{y.has ? 'payees not assigned yet' : `no budget for ${year}`}</span> },
    { k: 'EBITDA', v: y.assigned ? ebitda : null, from: 0, size: part2(Math.abs(ebitda)), fill: ebitda < 0 ? 'bg-danger' : 'bg-earn', tone: ebitda < 0 ? 'text-danger' : '', sub: y.assigned ? (y.has ? `budget ${short(y.bGp - y.bCosts)}` : 'gross profit − costs') : 'needs the operating costs' },
  ];

  // Liquidity chart.
  const W = 200, H = 110, lo = Math.min(0, ...c.points.map(p => p.v)), hi = Math.max(1, ...c.points.map(p => p.v));
  const px = (i: number) => 24 + (i * (W - 48)) / (c.points.length - 1);
  const py = (v: number) => 22 + (1 - (v - lo) / (hi - lo || 1)) * (H - 44);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Head>Where the company stands</Head>
        <button type="button" onClick={() => go('import')} className={`rounded-full border px-3 py-1 text-xs ${age == null || age > 35 ? 'border-warn/50 text-warn' : 'border-line text-note'}`}>
          {c.dataTo ? `Statements up to ${longDate(c.dataTo)} · ${age} day${age === 1 ? '' : 's'} old` : 'No statements imported yet'}
        </button>
      </div>
      <div className={GRID3}>
        <Tile className="sm:col-span-2 xl:col-span-1" label="Cash today" value={whole(c.cash)} unit={cur} onClick={() => go('accounts')}
          sub={<>{c.banks} account{c.banks === 1 ? '' : 's'}{c.noBalance > 0 && <span className="text-warn"> · {c.noBalance} without balance</span>}</>} />
        <Tile label="Receivables open" value={whole(c.rec.total)} unit={cur} onClick={() => go('invoices')}
          sub={c.rec.count === 0 ? 'nothing open' : <>{c.rec.overdue > 0 ? <span className="text-danger">{whole(c.rec.overdue)} overdue</span> : 'none overdue'} · {c.rec.count} invoice{c.rec.count === 1 ? '' : 's'}</>} />
        <Tile label="Payables open" value={whole(c.pay.total)} unit={cur} onClick={() => go('invoices')}
          sub={c.pay.count === 0 ? 'nothing open' : <>{c.pay.overdue > 0 ? <span className="text-danger">{whole(c.pay.overdue)} overdue</span> : c.pay.soon > 0 ? <span className="text-warn">{whole(c.pay.soon)} due in 14 days</span> : 'none due soon'} · {c.pay.count} invoice{c.pay.count === 1 ? '' : 's'}</>} />
        <div className="kpi sm:col-span-2 xl:col-span-3" role="group" aria-label={`Free cash: ${c.points.slice(1).map(p => `end of ${p.label} ${whole(p.v, true)}`).join(', ')} ${cur}`}>
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <div className="kpi-label">Free cash</div>
            <div className="text-xs text-note">cash today + invoices due − running costs{c.agreed > 0 && <span className="text-warn"> · incl. the monthly agreements{c.made.parties && ` with ${c.made.parties}`}</span>}</div>
          </div>
          <div className="mt-3 grid grid-cols-3 divide-x divide-line">
            {c.points.slice(1).map((p, i) => (
              <div key={p.label} className={`min-w-0 flex flex-col gap-1 ${i ? 'pl-4' : ''} pr-3`}>
                <div className="text-xs font-semibold text-muted whitespace-nowrap">End of {p.label}</div>
                <div className={`kpi-value !mt-0 ${p.v < 0 ? 'text-danger' : ''}`}>{whole(p.v)}<span className="kpi-unit">{cur}</span></div>
                <div className="text-xs text-note leading-snug"><span className="whitespace-nowrap">invoices {amt(p.inv, true)}</span> · <span className="whitespace-nowrap">costs {amt(-p.costs, true)}</span></div>
              </div>
            ))}
          </div>
          <div className="mt-3 pt-3 border-t border-line flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-xs text-note">
            {c.made.planned + c.made.fixed > 0
              ? <span>Running costs per month, as of {c.made.month}: <span className="text-soft font-semibold tnum">{amt(c.made.planned + c.made.fixed)}</span>{c.made.planned > 0 && <> · budget {c.made.budgetYear} {amt(c.made.planned)}</>}{c.made.fixed > 0 && <> · agreements {amt(c.made.fixed)}</>}</span>
              : <span className="text-warn">No running costs known: no budget and no agreements.</span>}
            {c.made.planned + c.made.fixed > 0 && <button type="button" className="underline hover:text-ink" aria-expanded={costsOpen} onClick={() => setCostsOpen(o => !o)}>{costsOpen ? 'Hide what is in it' : 'What is in it'}</button>}
          </div>
          {costsOpen && (
            <div className="mt-3 grid gap-x-8 gap-y-4 sm:grid-cols-2 text-xs">
              {c.made.monthly.length > 0 && (
                <div>
                  <div className="font-semibold text-muted mb-1">Budget {c.made.budgetYear} · costs per month</div>
                  {c.made.monthly.map(g => <div key={g.id} className="flex justify-between gap-3 py-0.5"><span className="text-soft">{g.name}</span><span className="tnum whitespace-nowrap">{amt(g.v)}</span></div>)}
                  <div className="flex justify-between gap-3 pt-1 mt-1 border-t border-line font-semibold"><span>Per month</span><span className="tnum whitespace-nowrap">{amt(c.made.planned)}</span></div>
                </div>
              )}
              {c.made.agreements.length > 0 && (
                <div>
                  <div className="font-semibold text-muted mb-1">Agreements{c.made.parties && ` with ${c.made.parties}`} · per month</div>
                  {c.made.agreements.map(a => <div key={a.id} className="flex justify-between gap-3 py-0.5"><span className="text-soft">{a.name}</span><span className="tnum whitespace-nowrap">{amt(a.v)}</span></div>)}
                  <div className="mt-1 text-note">Not in the budget's costs. A month already paid is not counted again.</div>
                </div>
              )}
              {c.made.yearly.length > 0 && (
                <div className="sm:col-span-2">
                  <div className="font-semibold text-muted mb-1">Budget {c.made.budgetYear} · paid once a year</div>
                  {c.made.yearly.map(g => <div key={g.id} className="flex justify-between gap-3 py-0.5"><span className="text-soft">{g.name}<span className={g.inside ? 'text-warn' : 'text-note'}> · {g.when ? `in ${g.when}${g.inside ? ', counted above' : ''}` : 'month not set, not counted'}</span></span><span className="tnum whitespace-nowrap">{amt(g.v)}</span></div>)}
                  <div className="mt-1 text-note">Not a monthly cost: counted in full in the month it is paid, and only when that month is one of the three above.</div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <Head>From revenue to result · {year} against budget{y.upto ? ` · ${period}` : ''}{y.oneOff && ' · without the one-off deal'}</Head>
      <button type="button" onClick={() => go('budgets')} className="kpi text-left hover:border-edge" aria-label={`From revenue to result in ${year}: revenue ${whole(y.revenue)}, gross profit ${whole(y.gp)}${y.assigned ? `, operating costs ${whole(y.costs)}, EBITDA ${whole(ebitda, true)}` : ''} ${y.cur}`}>
        <div className="grid grid-cols-5 gap-2 sm:gap-4">
          {steps.map(st => (
            <div key={st.k} className={`min-w-0 flex flex-col ${st.zoom ? 'border-l border-dashed border-edge pl-2 sm:pl-4' : ''}`}>
              <div className={`text-[15px] font-semibold tnum whitespace-nowrap ${st.tone || ''}`}>{st.v == null ? '—' : short(st.v)}</div>
              <div className="relative h-[130px] mt-1.5 border-b border-line">
                {st.v != null && <div className={`absolute inset-x-0 rounded-sm ${st.fill}`} style={{ bottom: `${st.from * 100}%`, height: `max(3px, ${st.size * 100}%)` }} />}
              </div>
              <div className="mt-1.5 text-[13px] text-ink">{st.k}</div>
              <div className="text-[13px] text-note">{st.sub}</div>
            </div>
          ))}
        </div>
        <div className="kpi-sub">in {y.cur} · light bars are what is left, dark bars what goes out · right of the dashed line the bars are enlarged, measured against the gross profit{y.gpOpen > 0 && ` · ${whole(y.gpOpen)} gross profit still open`}</div>
      </button>

      <Head>Looking ahead</Head>
      <div className="grid gap-3 grid-cols-1 lg:grid-cols-3">
        <div className="kpi">
          <div className="kpi-label">Free cash · the course</div>
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full mt-2" role="img" aria-label={`Expected cash: ${c.points.map(p => `${p.label} ${short(p.v)}`).join(', ')} ${cur}`}>
            <line x1="0" y1={py(0)} x2={W} y2={py(0)} className="stroke-line" />
            <polyline points={c.points.map((p, i) => `${px(i)},${py(p.v)}`).join(' ')} fill="none" className="stroke-nfi" strokeWidth="2" />
            {c.points.map((p, i) => (
              <g key={p.label}>
                <circle cx={px(i)} cy={py(p.v)} r="3" className={p.v < 0 ? 'fill-danger' : 'fill-nfi'} />
                <text x={px(i)} y={py(p.v) - 8} textAnchor="middle" fontSize="12" className={p.v < 0 ? 'fill-danger' : 'fill-ink'}>{short(p.v)}</text>
                <text x={px(i)} y={H - 2} textAnchor="middle" fontSize="12" className="fill-note">{p.label}</text>
              </g>
            ))}
          </svg>
          <div className="kpi-sub">in {cur} · today and the three month ends of Free cash above</div>
        </div>

        <div className="kpi">
          <div className="kpi-label">Where {year} comes from</div>
          <div className="mt-2 flex flex-col text-[13px]">
            {([['Largest customer · revenue', c.mix.top1], ['Top 3 customers · revenue', c.mix.top3], ['Largest project · gross profit', c.mix.project]] as const).map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3 py-1.5 border-t border-line2 first:border-t-0"><span>{k}</span><span className={`tnum ${warnAbove(k.startsWith('Top') ? null : v)}`}>{v == null ? '—' : `${Math.round(v * 100)} %`}</span></div>
            ))}
          </div>
          <div className="kpi-sub">amber when one customer or project is above 50 %</div>
        </div>

        <div className="kpi">
          <div className="flex justify-between items-baseline gap-2"><div className="kpi-label">Obligations</div>{!meeting && <button type="button" className="text-[13px] text-note underline underline-offset-2" onClick={() => setEdit(null)}>Add</button>}</div>
          {c.duties.length === 0 ? <div className="mt-2 text-[13px] text-soft">{meeting ? 'Nothing entered.' : 'Nothing entered. Taxes and loans can be listed here.'}</div> : (
            <div className="mt-2 flex flex-col text-[13px]">
              {c.duties.map(o => (
                <button type="button" key={o.id} onClick={() => setEdit(o)} className="flex justify-between gap-3 py-1.5 border-t border-line2 first:border-t-0 text-left hover:text-ink">
                  <span className="min-w-0 truncate">{o.title}{o.due && <span className={`ml-2 text-xs ${o.due < now ? 'text-danger' : 'text-note'}`}>{o.due < now ? 'overdue' : 'due'} {shortDate(o.due)} {o.due.slice(0, 4)}</span>}</span>
                  <span className="tnum whitespace-nowrap">{o.amount ? `${whole(o.amount)} ${o.currency}` : <span className="text-note">not known yet</span>}</span>
                </button>
              ))}
            </div>
          )}
          <div className="kpi-sub">entered by hand</div>
        </div>
      </div>
      {edit !== undefined && <ObligationEditor item={edit || undefined} onClose={() => setEdit(undefined)} />}
    </div>
  );
}

function ObligationEditor({ item, onClose }: { item?: Obligation; onClose: () => void }) {
  const { saveItem, deleteItems } = useStore();
  const [o, setO] = useState<Obligation>(item || { id: uid('obl'), title: '', currency: 'USD' });
  const [amount, setAmount] = useState(item?.amount ? String(item.amount) : '');
  return (
    <Modal title={item ? 'Edit obligation' : 'Add obligation'} onClose={onClose}>
      <form className="grid grid-cols-2 gap-3" onSubmit={ev => { ev.preventDefault(); if (!o.title.trim()) return; const a = parseAmount(amount); saveItem('obligations', { ...o, title: o.title.trim(), amount: a ? Math.abs(a) : undefined }); onClose(); }}>
        <label className="label col-span-2">What<input className="input" value={o.title} onChange={ev => setO({ ...o, title: ev.target.value })} placeholder="VAT, corporate tax, loan" required autoFocus /></label>
        <label className="label">Amount · empty when not known<input className="input tnum" inputMode="decimal" value={amount} onChange={ev => setAmount(ev.target.value)} /></label>
        <label className="label">Currency<select className="input" value={o.currency} onChange={ev => setO({ ...o, currency: ev.target.value as Currency })}>{CURRENCIES.map(x => <option key={x}>{x}</option>)}</select></label>
        <label className="label">Due date<input className="input" type="date" value={o.due || ''} onChange={ev => setO({ ...o, due: ev.target.value || undefined })} /></label>
        <label className="label">Comment<input className="input" value={o.note || ''} onChange={ev => setO({ ...o, note: ev.target.value || undefined })} /></label>
        <label className="col-span-2 flex items-center gap-2 text-[13px] text-soft"><input type="checkbox" className="w-4 h-4" checked={!!o.done} onChange={ev => setO({ ...o, done: ev.target.checked || undefined })} />Paid (no longer listed)</label>
        <div className="col-span-2 flex justify-between gap-2 pt-2">
          {item ? <button type="button" className="btn btn-ghost !text-danger" onClick={async () => { if (await ask('Delete this obligation?')) { deleteItems('obligations', [item.id]); onClose(); } }}>Delete</button> : <span />}
          <div className="flex gap-2"><button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button><button type="submit" className="btn btn-primary">Save</button></div>
        </div>
      </form>
    </Modal>
  );
}
