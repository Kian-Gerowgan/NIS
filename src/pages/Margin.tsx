// Where the gross profit comes from: per project against the planned margin, and revenue per customer.
//   Revenue        invoices issued, net; cancelled and proforma invoices left out
//   Gross profit   what Nexium earned on booked deals (Earnings), by deal date
//   Planned margin the budget's gross profit ÷ revenue of the project, without one-off deals
import { useMemo, useState } from 'react';
import { useStore } from '../store';
import { budgetActuals } from '../budget';
import { allDeals, convert, settleCur } from '../finance';
import type { Budget } from '../types';
import { money, today } from '../util';

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const whole = (n: number, signed = false) => money(Math.round(n), signed).replace(/\.00$/, '');
const rate = (gp: number, revenue: number) => (revenue > 0 ? gp / revenue : null);
const pct = (v: number | null) => (v == null ? '—' : `${(v * 100).toFixed(1)} %`);
const TH = 'px-4 py-2.5 font-semibold';
const TD = 'px-4 py-2 border-t border-line2 whitespace-nowrap';

export function Margin() {
  const { data } = useStore();
  const years = useMemo(() => [...new Set([
    today().slice(0, 4), ...(data.budgets || []).map(b => b.year),
    ...(data.invoiceBook || []).filter(i => i.side === 'debitor').map(i => i.date.slice(0, 4)), ...allDeals(data).map(d => d.date.slice(0, 4)),
  ])].sort().reverse(), [data]);
  const [year, setYear] = useState(today().slice(0, 4));

  const c = useMemo(() => {
    const budgets = data.budgets || [];
    const own = budgets.find(b => b.year === year);
    // A year without a budget: the projects of the nearest budget are used to sort invoices and deals, with no plan.
    const model = own || [...budgets].sort((a, b) => Math.abs(+a.year - +year) - Math.abs(+b.year - +year))[0];
    const b: Budget = own || { id: '', year, title: '', currency: model?.currency || settleCur(data), income: [], costs: [], projects: (model?.projects || []).map(p => ({ ...p, revenue: 0, gp: 0, parts: [] })) };
    const act = budgetActuals(data, b, true);
    const rows = act.projects.map(p => {
      const planned = rate(p.budgetGp, p.budgetRevenue), actual = rate(p.gp, p.revenue);
      return { ...p, planned, actual, atPlan: planned != null ? p.revenue * planned : null };
    });
    const tot = { revenue: sum(rows.map(r => r.revenue)), gp: sum(rows.map(r => r.gp)), gpOpen: sum(rows.map(r => r.gpOpen)), bRevenue: sum(rows.map(r => r.budgetRevenue)), bGp: sum(rows.map(r => r.budgetGp)), atPlan: sum(rows.map(r => r.atPlan || 0)) };

    const parties = new Map<string, { revenue: number; count: number }>();
    for (const i of data.invoiceBook || []) {
      if (i.side !== 'debitor' || i.cancelled || i.proforma || !i.date.startsWith(year)) continue;
      const e = parties.get(i.party) || { revenue: 0, count: 0 };
      e.revenue += convert(i.net ?? i.gross, i.currency, b.currency, data.settings.rates); e.count += 1;
      parties.set(i.party, e);
    }
    const customers = [...parties.entries()].map(([name, v]) => ({ name, ...v })).sort((x, y) => y.revenue - x.revenue);
    return { cur: b.currency, has: !!own, oneOff: !!own && own.projects.some(p => (p.parts || []).some(x => x.oneOff)), rows, tot, customers };
  }, [data, year]);

  const t = c.tot;
  const actual = rate(t.gp, t.revenue), planned = rate(t.bGp, t.bRevenue);
  const gap = t.atPlan - t.gp;
  const U = <span className="kpi-unit">{c.cur}</span>;
  const tone = (a: number | null, p: number | null) => (a == null || p == null ? '' : a < p ? 'text-danger' : 'text-earn-strong');

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="m-0 text-2xl font-bold">Margin</h1>
          <div className="text-note mt-1">Gross profit per project against the planned margin, and revenue per customer</div>
        </div>
        <select className="input !w-auto" value={year} onChange={e => setYear(e.target.value)} aria-label="Year">{years.map(y => <option key={y}>{y}</option>)}</select>
      </div>

      <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 xl:grid-cols-4">
        <div className="kpi"><div className="kpi-label">Revenue</div><div className="kpi-value">{whole(t.revenue)}{U}</div><div className="kpi-sub">invoices issued in {year}</div></div>
        <div className="kpi"><div className="kpi-label">Gross profit</div><div className="kpi-value">{whole(t.gp)}{U}</div><div className="kpi-sub">{t.gpOpen > 0 ? `booked · ${whole(t.gpOpen)} still open` : 'booked deals'}</div></div>
        <div className="kpi"><div className="kpi-label">Margin</div><div className={`kpi-value ${tone(actual, planned)}`}>{pct(actual)}</div><div className="kpi-sub">{planned != null ? `planned ${pct(planned)}` : `no budget for ${year}`}</div></div>
        <div className="kpi"><div className="kpi-label">Gap to the planned margin</div><div className={`kpi-value ${c.has && gap > 0 ? 'text-danger' : ''}`}>{c.has ? whole(-gap, true) : '—'}{c.has && U}</div><div className="kpi-sub">{c.has ? `at the planned margin: ${whole(t.atPlan)}` : 'needs a budget'}</div></div>
      </div>
      {c.has && <div className="text-xs text-note -mt-2">Gap = what this revenue would have earned at each project's planned margin, minus the gross profit booked.{c.oneOff && ' The budget is taken without its one-off deal.'}</div>}

      <section className="border glass glass-biz rounded-xl overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <h2 className="m-0 text-sm font-semibold text-biz-strong">Per project · {year}</h2>
          <span className="text-xs text-note">in {c.cur} · revenue from the invoices issued, gross profit from the booked deals</span>
        </div>
        {c.rows.length === 0 ? <div className="px-4 pb-4 text-[13px] text-note">Nothing invoiced or booked in {year}.</div> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] border-collapse text-[13px] tnum">
              <thead><tr className="text-xs text-note text-right"><th className={`${TH} text-left`}>Project</th><th className={TH}>Revenue</th><th className={TH}>Gross profit</th><th className={TH}>Open deals</th><th className={TH}>Margin</th><th className={TH}>Planned margin</th><th className={TH}>At planned margin</th><th className={TH}>Gap</th></tr></thead>
              <tbody>
                {c.rows.map(r => (
                  <tr key={r.name} className="text-right">
                    <td className={`${TD} text-left font-semibold`}>{r.name}</td>
                    <td className={TD}>{whole(r.revenue)}</td><td className={TD}>{whole(r.gp)}</td><td className={`${TD} text-note`}>{r.gpOpen ? whole(r.gpOpen) : '—'}</td>
                    <td className={`${TD} font-semibold ${tone(r.actual, r.planned)}`}>{pct(r.actual)}</td><td className={TD}>{pct(r.planned)}</td>
                    <td className={TD}>{r.atPlan != null ? whole(r.atPlan) : '—'}</td>
                    <td className={`${TD} ${r.atPlan != null && r.gp < r.atPlan ? 'text-danger' : ''}`}>{r.atPlan != null ? whole(r.gp - r.atPlan, true) : '—'}</td>
                  </tr>
                ))}
                <tr className="text-right font-bold">
                  <td className={`${TD} text-left`}>Total</td>
                  <td className={TD}>{whole(t.revenue)}</td><td className={TD}>{whole(t.gp)}</td><td className={`${TD} text-note`}>{t.gpOpen ? whole(t.gpOpen) : '—'}</td>
                  <td className={`${TD} ${tone(actual, planned)}`}>{pct(actual)}</td><td className={TD}>{pct(planned)}</td>
                  <td className={TD}>{c.has ? whole(t.atPlan) : '—'}</td><td className={`${TD} ${c.has && gap > 0 ? 'text-danger' : ''}`}>{c.has ? whole(-gap, true) : '—'}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
        <div className="px-4 py-2.5 border-t border-line2 text-xs text-note">A project without invoices shows no margin. “Other” holds invoices and deals that match no project of the budget.</div>
      </section>

      <section className="border glass glass-biz rounded-xl overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <h2 className="m-0 text-sm font-semibold text-biz-strong">Revenue per customer · {year}</h2>
          <span className="text-xs text-note">in {c.cur} · as named on the invoices</span>
        </div>
        {c.customers.length === 0 ? <div className="px-4 pb-4 text-[13px] text-note">No invoices issued in {year}.</div> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] border-collapse text-[13px] tnum">
              <thead><tr className="text-xs text-note text-right"><th className={`${TH} text-left`}>Customer</th><th className={TH}>Invoices</th><th className={TH}>Revenue</th><th className={TH}>Share</th><th className={`${TH} w-[30%]`} aria-hidden="true" /></tr></thead>
              <tbody>
                {c.customers.map(x => {
                  const share = t.revenue > 0 ? x.revenue / t.revenue : 0;
                  return (
                    <tr key={x.name} className="text-right">
                      <td className={`${TD} text-left font-semibold`}>{x.name}</td><td className={TD}>{x.count}</td><td className={TD}>{whole(x.revenue)}</td>
                      <td className={`${TD} ${share > 0.5 ? 'text-warn' : ''}`}>{Math.round(share * 100)} %</td>
                      <td className={TD}><div className="h-1.5 rounded-full bg-line overflow-hidden"><div className={`h-full rounded-full ${share > 0.5 ? 'bg-warn' : 'bg-nfi'}`} style={{ width: `${Math.round(share * 100)}%` }} /></div></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
