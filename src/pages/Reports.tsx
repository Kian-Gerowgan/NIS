import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../store';
import { Icon, MonthChart, summarize, fmtAed } from '../ui';
import { U } from './Shipments';
import { aed, download, money, monthKey, monthLabel } from '../util';
import { allDeals, cashflow, convert, dealSplit, orderedProjects, passedOn, settleCur } from '../finance';

type Show = { biz: boolean; priv: boolean; tr: boolean; fx: boolean };
const SHOW_KEY = 'nl:reports:show';
const loadShow = (): Show => {
  try { return { biz: true, priv: true, tr: true, fx: true, ...JSON.parse(localStorage.getItem(SHOW_KEY) || '{}') }; } catch { return { biz: true, priv: true, tr: true, fx: true }; }
};

/** part income: your income and commissions per month (shown under You › Income).
 *  part company: Nexium's money in and out and the spending per month (Company › Cash flow). */
export function Reports({ part }: { part: 'income' | 'company' }) {
  const { data } = useStore();
  const aside = passedOn(data);
  const { transactions: all, settings, accounts } = data;
  const cur = settleCur(data);
  const deals = useMemo(() => allDeals(data), [data]);
  const flow = useMemo(() => cashflow(data), [data]);
  const years = useMemo(() => [...new Set([
    ...all.map(t => t.date.slice(0, 4)), ...deals.map(d => d.date.slice(0, 4)), ...flow.map(f => f.month.slice(0, 4)),
    ...(data.incomeSources || []).flatMap(src => Object.keys(src.received).map(m => m.slice(0, 4))),
  ])].sort().reverse(), [all, deals, flow, data.incomeSources]);
  const [year, setYear] = useState(years[0] || String(new Date().getFullYear()));
  const [show, setShow] = useState<Show>(loadShow);
  useEffect(() => { try { localStorage.setItem(SHOW_KEY, JSON.stringify(show)); } catch { /* storage blocked */ } }, [show]);

  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
  // Fees count only for the types that are shown (business and/or private).
  const fees = (s: ReturnType<typeof summarize>) => ({
    tr: (show.biz ? s.bizTr : 0) + (show.priv ? s.privTr : 0),
    fx: (show.biz ? s.bizFx : 0) + (show.priv ? s.privFx : 0),
  });
  const rows = months.map(m => { const s = summarize(all.filter(t => monthKey(t.date) === m), settings.rates, aside); return { m, ...s, ...fees(s) }; });
  const yearTx = all.filter(t => t.date.startsWith(year));
  const totS = summarize(yearTx, settings.rates, aside);
  const tot = { ...totS, ...fees(totS) };
  const lastWithData = Math.max(...rows.map((r, i) => (r.biz || r.priv ? i : -1)));
  const shown = rows.slice(0, Math.max(6, lastWithData + 1));
  const feeScope = show.biz && show.priv ? 'business + private' : show.biz ? 'business only' : show.priv ? 'private only' : 'none';

  const exportCsv = () => {
    const head = ['Date', 'Counterparty', 'Account', 'Amount', 'Currency', 'Charged AED', 'AED', 'Transfer fee AED', 'FX fee AED', 'Type', 'PI', 'Comment'];
    const q = (s: unknown) => `"${String(s ?? '').replace(/"/g, '""')}"`;
    const lines = [...yearTx].sort((a, b) => (a.date < b.date ? -1 : 1)).map(t => [
      t.date, t.counterparty, accounts.find(a => a.id === t.accountId)?.name, t.amount.toFixed(2), t.currency, t.chargedAed?.toFixed(2) ?? '',
      aed(t, settings.rates).toFixed(2), t.txFee?.toFixed(2) ?? '', t.fxFee?.toFixed(2) ?? '', t.type === 'B' ? 'Business' : t.type === 'P' ? 'Private' : 'Unassigned', t.pi, t.note,
    ].map(q).join(','));
    download(`ledger-${year}.csv`, '﻿' + [head.map(q).join(','), ...lines].join('\r\n'), 'text/csv');
  };

  const toggles: { k: keyof Show; label: string; on: string }[] = [
    { k: 'biz', label: 'Business', on: 'glass glass-biz text-biz-strong' },
    { k: 'priv', label: 'Private', on: 'glass glass-priv text-priv-strong' },
    { k: 'tr', label: 'Transfer fees', on: 'bg-sel border-edge text-ink' },
    { k: 'fx', label: 'FX fees', on: 'bg-sel border-edge text-ink' },
  ];
  const cell = (v: number) => (v ? <>{money(v)}<U c={cur} /></> : '—');
  // The spending table is in AED (as on the statements), not in the settlement currency.
  const aedCell = (v: number) => (v ? <>{money(v)}<U c="AED" /></> : '—');

  // Your income: fixed income counts in the months marked as received, commissions in the month they were booked.
  const fixedIn = (m: string) => (data.incomeSources || []).reduce((t, src) => t + (src.received[m] ? convert(src.amount, src.currency, cur, settings.rates) : 0), 0);
  const booked = deals.map(d => ({ projectId: d.projectId, month: d.date.slice(0, 7), v: convert(dealSplit(d).booked, d.currency, cur, settings.rates) })).filter(x => x.v && x.month.startsWith(year));
  const commIn = (m: string, projectId?: string) => booked.reduce((t, x) => t + (x.month === m && (!projectId || x.projectId === projectId) ? x.v : 0), 0);
  const income = months.map(m => ({ m, fixed: fixedIn(m), comm: commIn(m) }));
  const incomeTot = income.reduce((t, x) => ({ fixed: t.fixed + x.fixed, comm: t.comm + x.comm }), { fixed: 0, comm: 0 });
  const projects = orderedProjects(data).map(p => ({ p, byMonth: months.map(m => commIn(m, p.id)) })).map(x => ({ ...x, total: x.byMonth.reduce((a, b) => a + b, 0) })).filter(x => x.total);
  const flowRows = months.map(m => flow.find(f => f.month === m) || { month: m, in: 0, out: 0, net: 0 });
  const flowTot = flowRows.reduce((t, f) => ({ in: t.in + f.in, out: t.out + f.out, net: t.net + f.net }), { in: 0, out: 0, net: 0 });
  const short = (m: string) => new Date(m + '-01T00:00:00').toLocaleDateString('en-GB', { month: 'short' });
  const TH = 'px-4 py-2.5 font-semibold';
  const TD = 'px-4 py-2 border-t border-line2';

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {part === 'company' ? (
          <div>
            <h1 className="m-0 text-2xl font-bold">Cash flow</h1>
            <div className="text-note mt-1">Nexium money in and out, and spending per month</div>
          </div>
        ) : <h2 className="m-0 text-base font-bold">Per month</h2>}
        <div className="flex gap-2">
          <select className="input !w-auto" value={year} onChange={e => setYear(e.target.value)} aria-label="Year">{(years.length ? years : [year]).map(y => <option key={y}>{y}</option>)}</select>
          {part === 'company' && <button type="button" className="btn btn-ghost" onClick={exportCsv} disabled={!yearTx.length}>Export CSV</button>}
        </div>
      </div>

      {part === 'income' && <>
      <section className="border glass glass-earn rounded-xl overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <h2 className="m-0 text-sm font-semibold text-earn-strong">Your income per month · {year}</h2>
          <span className="text-xs text-note">in {cur} · fixed income as received, commissions as booked</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[480px] border-collapse text-[13px] tnum">
            <thead><tr className="text-xs text-note text-right"><th className={`${TH} text-left`}>Month</th><th className={TH}>Fixed income</th><th className={TH}>Commissions</th><th className={TH}>Total</th></tr></thead>
            <tbody>
              {income.map(x => (
                <tr key={x.m} className="text-right">
                  <td className={`${TD} text-left`}>{monthLabel(x.m)}</td><td className={TD}>{cell(x.fixed)}</td><td className={TD}>{cell(x.comm)}</td><td className={`${TD} font-semibold`}>{cell(x.fixed + x.comm)}</td>
                </tr>
              ))}
              <tr className="text-right font-bold text-earn-strong"><td className={`${TD} text-left`}>{year}</td><td className={TD}>{money(incomeTot.fixed)}<U c={cur} /></td><td className={TD}>{money(incomeTot.comm)}<U c={cur} /></td><td className={TD}>{money(incomeTot.fixed + incomeTot.comm)}<U c={cur} /></td></tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="border glass glass-earn rounded-xl overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <h2 className="m-0 text-sm font-semibold text-earn-strong">Your commissions per project · {year}</h2>
          <span className="text-xs text-note">booked, in {cur} · by booking date</span>
        </div>
        {projects.length === 0 ? <div className="px-4 pb-4 text-[13px] text-note">No commissions booked in {year}.</div> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1380px] border-collapse text-[13px] tnum">
              <thead><tr className="text-xs text-note text-right"><th className={`${TH} text-left`}>Project</th>{months.map(m => <th key={m} className="px-2 py-2.5 font-semibold">{short(m)}</th>)}<th className={TH}>{year}</th></tr></thead>
              <tbody>
                {projects.map(x => (
                  <tr key={x.p.id} className="text-right">
                    <td className={`${TD} text-left font-semibold whitespace-nowrap`}>{x.p.name}</td>
                    {x.byMonth.map((v, i) => <td key={i} className={`px-2 py-2 border-t border-line2 whitespace-nowrap ${v ? '' : 'text-note'}`}>{cell(v)}</td>)}
                    <td className={`${TD} font-semibold whitespace-nowrap`}>{money(x.total)}<U c={cur} /></td>
                  </tr>
                ))}
                <tr className="text-right font-bold text-earn-strong">
                  <td className={`${TD} text-left`}>All projects</td>
                  {months.map((m, i) => <td key={m} className="px-2 py-2 border-t border-line2 whitespace-nowrap">{cell(projects.reduce((t, x) => t + x.byMonth[i], 0))}</td>)}
                  <td className={`${TD} whitespace-nowrap`}>{money(incomeTot.comm)}<U c={cur} /></td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </section>

      </>}

      {part === 'company' && <>
      <section className="border glass glass-biz rounded-xl overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <h2 className="m-0 text-sm font-semibold text-biz-strong">Nexium money in and out · {year}</h2>
          <span className="text-xs text-note">business accounts, in {cur} · incl. bank fees, without moves between own accounts</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[480px] border-collapse text-[13px] tnum">
            <thead><tr className="text-xs text-note text-right"><th className={`${TH} text-left`}>Month</th><th className={TH}>Money in</th><th className={TH}>Money out</th><th className={TH}>Net</th></tr></thead>
            <tbody>
              {flowRows.map(f => (
                <tr key={f.month} className="text-right">
                  <td className={`${TD} text-left`}>{monthLabel(f.month)}</td><td className={TD}>{cell(f.in)}</td><td className={TD}>{f.out ? <>{money(-f.out)}<U c={cur} /></> : '—'}</td>
                  <td className={`${TD} font-semibold ${f.net < 0 ? 'text-danger' : ''}`}>{f.in || f.out ? <>{money(f.net, true)}<U c={cur} /></> : '—'}</td>
                </tr>
              ))}
              <tr className="text-right font-bold"><td className={`${TD} text-left`}>{year}</td><td className={TD}>{money(flowTot.in)}<U c={cur} /></td><td className={TD}>{money(-flowTot.out)}<U c={cur} /></td><td className={`${TD} ${flowTot.net < 0 ? 'text-danger' : ''}`}>{money(flowTot.net, true)}<U c={cur} /></td></tr>
            </tbody>
          </table>
        </div>
      </section>

      <h2 className="m-0 mt-2 text-sm font-semibold text-muted">SPENDING PER MONTH · AED</h2>
      <div role="group" aria-label="Show or hide" className="flex flex-wrap gap-2">
        {toggles.map(t => (
          <button key={t.k} type="button" aria-pressed={show[t.k]} onClick={() => setShow(s => ({ ...s, [t.k]: !s[t.k] }))}
            className={`h-9 px-3 rounded-lg border text-[13px] font-semibold flex items-center gap-2 ${show[t.k] ? t.on : 'bg-card border-line text-muted line-through decoration-1'}`}>
            {show[t.k] ? Icon.eye : Icon.eyeOff}{t.label}
          </button>
        ))}
      </div>

      {(show.biz || show.priv) && <MonthChart months={shown.map(r => r.m)} data={shown} show={{ biz: show.biz, priv: show.priv }} />}

      <div className="bg-card border border-line rounded-xl overflow-x-auto">
        <table className="w-full min-w-[480px] border-collapse tnum">
          <thead>
            <tr className="text-xs text-muted text-right">
              <th className="px-4 py-3 border-b border-line text-left font-semibold">Month</th>
              {show.biz && <th className="px-4 py-3 border-b border-line font-semibold text-biz-strong">Business</th>}
              {show.priv && <th className="px-4 py-3 border-b border-line font-semibold text-priv-strong">Private</th>}
              {show.tr && <th className="px-4 py-3 border-b border-line font-semibold">Transfer fees</th>}
              {show.fx && <th className="px-4 py-3 border-b border-line font-semibold">FX fees</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.m} className="text-right">
                <td className="px-4 py-2.5 border-b border-line2 text-left">{monthLabel(r.m)}</td>
                {show.biz && <td className="px-4 py-2.5 border-b border-line2">{aedCell(r.biz)}</td>}
                {show.priv && <td className="px-4 py-2.5 border-b border-line2">{aedCell(r.priv)}</td>}
                {show.tr && <td className="px-4 py-2.5 border-b border-line2 text-muted">{aedCell(r.tr)}</td>}
                {show.fx && <td className="px-4 py-2.5 border-b border-line2 text-muted">{aedCell(r.fx)}</td>}
              </tr>
            ))}
            <tr className="text-right font-bold">
              <td className="px-4 py-3 text-left">{year}</td>
              {show.biz && <td className="px-4 py-3 text-biz-strong whitespace-nowrap">{fmtAed(tot.biz)}</td>}
              {show.priv && <td className="px-4 py-3 text-priv-strong whitespace-nowrap">{fmtAed(tot.priv)}</td>}
              {show.tr && <td className="px-4 py-3 whitespace-nowrap">{fmtAed(tot.tr)}</td>}
              {show.fx && <td className="px-4 py-3 whitespace-nowrap">{fmtAed(tot.fx)}</td>}
            </tr>
          </tbody>
        </table>
      </div>
      <div className="text-[13px] text-muted">
        {(show.tr || show.fx) && <>Fees shown: {feeScope}. </>}
        {tot.unassigned > 0 && <>{tot.unassigned} unassigned transaction{tot.unassigned === 1 ? ' is' : 's are'} not counted yet.</>}
      </div>
      </>}
    </div>
  );
}
