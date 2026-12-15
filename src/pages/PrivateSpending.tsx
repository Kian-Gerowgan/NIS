// You › Private spending: what you spent privately through the company account, per month and per payee.
// The same figures as the tile on the Overview: the Excel list before the first imported statement,
// bank statements from then on, incl. fees. It is what the settlement with Nexium sets against your commissions.
import { useMemo, useState } from 'react';
import { useStore } from '../store';
import { convert, settleCur, settlement, spendItems } from '../finance';
import { money, monthLabel, today } from '../util';

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const TH = 'px-4 py-2.5 font-semibold';
const TD = 'px-4 py-2 border-t border-line2 whitespace-nowrap';
const TOP = 15;

export function PrivateSpending() {
  const { data } = useStore();
  const cur = settleCur(data);
  const years = useMemo(() => [...new Set([today().slice(0, 4), ...(data.reference || []).filter(r => r.type === 'P').map(r => r.date.slice(0, 4)), ...data.transactions.filter(t => t.type === 'P').map(t => t.date.slice(0, 4))])].sort().reverse(), [data]);
  const [year, setYear] = useState(today().slice(0, 4));
  const [all, setAll] = useState(false);
  const everything = year === 'all';
  const span = everything ? 'all years' : year;

  const c = useMemo(() => {
    const items = spendItems(data, everything ? '' : year, 'P');
    // One row per month of the year, or one per year when all years are shown.
    const months = (everything ? [...years].reverse() : Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`)).map(m => {
      const list = items.filter(x => x.date.startsWith(m));
      return { m, excel: sum(list.filter(x => x.source === 'excel').map(x => x.amount)), bank: sum(list.filter(x => x.source === 'bank').map(x => x.amount)), fees: sum(list.map(x => x.fee)), count: list.length };
    });
    const byPayee = new Map<string, { amount: number; count: number }>();
    for (const x of items) { const e = byPayee.get(x.payee) || { amount: 0, count: 0 }; e.amount += x.amount; e.count += 1; byPayee.set(x.payee, e); }
    const payees = [...byPayee.entries()].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.amount - a.amount);
    const total = sum(items.map(x => x.amount));
    const withData = new Set(items.map(x => x.date.slice(0, 7))).size;
    return { months, payees, total, fees: sum(items.map(x => x.fee)), count: items.length, avg: withData ? total / withData : 0, withData };
  }, [data, year, everything, years]);
  const s = settlement(data);
  const max = Math.max(1, ...c.months.map(x => x.excel + x.bank));
  const U = <span className="kpi-unit">{cur}</span>;
  const C = <span className="ml-1 text-[12px] font-normal text-note">{cur}</span>;
  // The table per month is in AED, as the payments stand on the account; the line under its total repeats it in the settlement currency.
  const A = <span className="ml-1 text-[12px] font-normal text-note">AED</span>;
  const aed = (v: number) => convert(v, cur, 'AED', data.settings.rates);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="m-0 text-2xl font-bold">Private spending</h1>
          <div className="text-note mt-1">What you spent privately through the company account, incl. fees</div>
        </div>
        <select className="input !w-auto" value={year} onChange={e => setYear(e.target.value)} aria-label="Year"><option value="all">All years</option>{years.map(y => <option key={y}>{y}</option>)}</select>
      </div>

      <div className="grid gap-3 grid-cols-1 sm:grid-cols-3">
        <div className="kpi"><div className="kpi-label">Spent in {span}</div><div className="kpi-value text-priv-strong">{money(c.total)}{U}</div><div className="kpi-sub">{c.count} payment{c.count === 1 ? '' : 's'}{c.fees > 0 && <> · of which fees {money(c.fees)} {cur}</>}</div></div>
        <div className="kpi"><div className="kpi-label">Average per month</div><div className="kpi-value">{money(c.avg)}{U}</div><div className="kpi-sub">over {c.withData} month{c.withData === 1 ? '' : 's'} with spending</div></div>
        <a href="#settlement" className="kpi no-underline text-ink hover:border-edge"><div className="kpi-label">Settlement with Nexium</div><div className={`kpi-value ${s.balance < 0 ? 'text-danger' : 'text-earn-strong'}`}>{money(s.balance, true)}<span className="kpi-unit">{s.cur}</span></div><div className="kpi-sub">all time · your commissions minus this spending</div></a>
      </div>

      <section className="bg-card border border-line rounded-xl overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <h2 className="m-0 text-sm font-semibold text-priv-strong">{everything ? 'Per year' : `Per month · ${year}`}</h2>
          <span className="text-xs text-note">in AED · Excel list before the first imported statement, bank statements from then on</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] border-collapse text-[13px] tnum">
            <thead><tr className="text-xs text-note text-right"><th className={`${TH} text-left`}>{everything ? 'Year' : 'Month'}</th><th className={TH}>Payments</th><th className={TH}>Spent</th><th className={TH}>Of which fees</th><th className={`${TH} w-[30%]`} aria-hidden="true" /></tr></thead>
            <tbody>
              {c.months.map(x => {
                const v = x.excel + x.bank;
                return (
                  <tr key={x.m} className="text-right">
                    <td className={`${TD} text-left`}>{everything ? x.m : monthLabel(x.m)}</td><td className={`${TD} ${x.count ? '' : 'text-note'}`}>{x.count || '—'}</td>
                    <td className={`${TD} ${v ? '' : 'text-note'}`}>{v ? <>{money(aed(v))}{A}</> : '—'}</td>
                    <td className={`${TD} text-note`}>{x.fees ? <>{money(aed(x.fees))}{A}</> : '—'}</td>
                    <td className={TD}><div className="h-1.5 rounded-full bg-line overflow-hidden"><div className="h-full rounded-full bg-priv" style={{ width: `${Math.round((v / max) * 100)}%` }} /></div></td>
                  </tr>
                );
              })}
              <tr className="text-right font-bold bg-nfi/10"><td className={`${TD} text-left`}>{everything ? 'All years' : year}</td><td className={TD}>{c.count}</td><td className={`${TD} text-priv-strong`}>{money(aed(c.total))}{A}</td><td className={TD}>{c.fees ? <>{money(aed(c.fees))}{A}</> : '—'}</td><td className={TD} /></tr>
              {cur !== 'AED' && <tr className="text-right font-bold bg-nfi/10"><td className={`${TD} text-left`}>{everything ? 'All years' : year} in {cur}</td><td className={TD} /><td className={`${TD} text-priv-strong`}>{money(c.total)}{C}</td><td className={TD}>{c.fees ? <>{money(c.fees)}{C}</> : '—'}</td><td className={TD} /></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <section className="bg-card border border-line rounded-xl overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <h2 className="m-0 text-sm font-semibold text-priv-strong">Where it went · {span}</h2>
          <span className="text-xs text-note">in AED · by payee, largest first</span>
        </div>
        {c.payees.length === 0 ? <div className="px-4 pb-4 text-[13px] text-note">No private spending in {span}.</div> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] border-collapse text-[13px] tnum">
              <thead><tr className="text-xs text-note text-right"><th className={`${TH} text-left`}>Payee</th><th className={TH}>Payments</th><th className={TH}>Spent</th><th className={TH}>Share</th></tr></thead>
              <tbody>
                {(all ? c.payees : c.payees.slice(0, TOP)).map(p => (
                  <tr key={p.name} className="text-right">
                    <td className={`${TD} text-left !whitespace-normal`}>{p.name}</td><td className={TD}>{p.count}</td><td className={TD}>{money(aed(p.amount))}{A}</td>
                    <td className={`${TD} text-note`}>{c.total > 0 ? `${Math.round((p.amount / c.total) * 100)} %` : '—'}</td>
                  </tr>
                ))}
                <tr className="text-right font-bold bg-nfi/10"><td className={`${TD} text-left`}>All {c.payees.length} payees</td><td className={TD}>{c.count}</td><td className={`${TD} text-priv-strong`}>{money(aed(c.total))}{A}</td><td className={TD}>100 %</td></tr>
                {cur !== 'AED' && <tr className="text-right font-bold bg-nfi/10"><td className={`${TD} text-left`}>All {c.payees.length} payees in {cur}</td><td className={TD} /><td className={`${TD} text-priv-strong`}>{money(c.total)}{C}</td><td className={TD} /></tr>}
              </tbody>
            </table>
          </div>
        )}
        {c.payees.length > TOP && <div className="px-4 py-2.5 border-t border-line2"><button type="button" className="text-[13px] text-note underline underline-offset-2" onClick={() => setAll(v => !v)}>{all ? `Show the largest ${TOP}` : `Show all ${c.payees.length} payees`}</button></div>}
      </section>

      <div className="text-xs text-note">Single payments are under <a href="#transactions" className="text-note underline underline-offset-2">Transactions</a>, where they are sorted into business and private.</div>
    </div>
  );
}
