import { Fragment, useEffect, useMemo, useState } from 'react';
import { useStore } from '../store';
import type { Tx } from '../types';
import { Amount, Empty, ExchangeMark, Icon, EyeButton, MASK, MonthChart, Segmented, TONE, TypeMark, TypeToggle, rowTint, summarize } from '../ui';
import { convert, passedOn, settleCur } from '../finance';
import { aed, dayHeading, money, monthKey, monthLabel, norm, prevMonths, shortDate } from '../util';
import { TxEditor } from './TxEditor';
import { AUTOFETCH_KEY } from './FetchPanel';
import type { Page } from '../App';

type Filter = 'all' | 'B' | 'P' | 'U';

// Numbers shown or hidden per panel (eye in the panel's corner, remembered on this device).
type Show = { biz: boolean; priv: boolean; fees: boolean; chart: boolean };
const SHOW_KEY = 'nl:tx:numbers';
const ALL_ON: Show = { biz: true, priv: true, fees: true, chart: true };
const loadShow = (): Show => { try { return { ...ALL_ON, ...JSON.parse(localStorage.getItem(SHOW_KEY) || '{}') }; } catch { return ALL_ON; } };

export function Transactions({ go }: { go: (p: Page) => void }) {
  const { data, setType } = useStore();
  const { transactions: all, accounts, settings } = data;
  const aside = useMemo(() => passedOn(data), [data]);
  const months = useMemo(() => [...new Set(all.map(t => monthKey(t.date)))].sort().reverse(), [all]);
  const years = useMemo(() => [...new Set(all.map(t => t.date.slice(0, 4)))].sort().reverse(), [all]);
  const [year, setYear] = useState<string>(() => months[0]?.slice(0, 4) || 'all');
  // '01'…'12' or 'all'
  const [mon, setMon] = useState<string>(() => months[0]?.slice(5, 7) || 'all');
  const month = year === 'all' || mon === 'all' ? 'all' : `${year}-${mon}`;
  const yearMonths = year === 'all' ? [] : months.filter(m => m.startsWith(year)).map(m => m.slice(5, 7)).sort();
  const [filter, setFilter] = useState<Filter>('all');
  const [account, setAccount] = useState('all');
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState<Tx | null | undefined>(undefined);
  const [show, setShow] = useState<Show>(loadShow);
  useEffect(() => { try { localStorage.setItem(SHOW_KEY, JSON.stringify(show)); } catch { /* storage blocked */ } }, [show]);
  const [chartOpen, setChartOpen] = useState(() => { try { return localStorage.getItem('nl:tx:chart') === '1'; } catch { return false; } });
  const [hideMoves, setHideMoves] = useState(() => { try { return localStorage.getItem('nl:tx:hidemoves') === '1'; } catch { return false; } });
  const [feesOpen, setFeesOpen] = useState(false);
  const toggleChart = () => setChartOpen(v => { try { localStorage.setItem('nl:tx:chart', v ? '0' : '1'); } catch { /* ignore */ } return !v; });
  const toggleMoves = () => setHideMoves(v => { try { localStorage.setItem('nl:tx:hidemoves', v ? '0' : '1'); } catch { /* ignore */ } return !v; });
  const flip = (key: keyof Show) => setShow(s => ({ ...s, [key]: !s[key] }));
  // AED amount, with the approximate USD amount in small text underneath.
  const feeCell = (v: number) => (
    <>
      <div>{show.fees ? `${money(v)} AED` : MASK}</div>
      <div className="text-xs font-normal text-muted !font-sans">≈ {show.fees ? money(v / (settings.rates.USD || 3.6725)) : MASK} USD</div>
    </>
  );

  const accName = (id: string) => accounts.find(a => a.id === id)?.name || '—';
  const inPeriod = useMemo(() => all.filter(t =>
    (year === 'all' || t.date.startsWith(year)) && (month === 'all' || monthKey(t.date) === month) && (account === 'all' || t.accountId === account)), [all, year, month, account]);
  const periodLabel = year === 'all' ? 'All years' : month === 'all' ? `Year ${year}` : monthLabel(month);
  const rows = useMemo(() => {
    const nq = norm(q);
    return inPeriod
      .filter(t => filter === 'all' || (t.type === filter && !t.internal))
      .filter(t => !hideMoves || !t.internal)
      .filter(t => !nq || norm(`${t.counterparty} ${t.note || ''} ${t.pi || ''}`).includes(nq))
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  }, [inPeriod, filter, q, hideMoves]);
  // Totals of exactly the rows shown, and per month for the month headings.
  const shownSum = summarize(rows, settings.rates, aside);
  // The tiles cover the period; a line of sums appears only when a filter or a search narrows the rows further.
  const narrowed = filter !== 'all' || !!norm(q);
  const monthSums = useMemo(() => {
    const g = new Map<string, Tx[]>();
    rows.forEach(t => { const m = monthKey(t.date); g.set(m, [...(g.get(m) || []), t]); });
    return new Map([...g].map(([m, ts]) => [m, summarize(ts, settings.rates, aside)]));
  }, [rows, settings.rates]);
  const multiMonth = monthSums.size > 1;
  // What the private transactions of this period take off the settlement: bank amount plus fees, refunds netted.
  const cur = settleCur(data);
  const privNet = convert(inPeriod.filter(t => t.type === 'P' && !t.internal).reduce((sum, t) => sum + aed(t, settings.rates) - (t.txFee || 0) - (t.fxFee || 0), 0), 'AED', cur, settings.rates);
  const k = summarize(inPeriod, settings.rates, aside);
  const money0 = (v: number) => Math.round(v).toLocaleString('en-US').replace('-', '−');
  // Fees of transactions not yet set to business or private.
  const feesOther = k.transfer + k.fx - k.bizTr - k.bizFx - k.privTr - k.privFx;
  const unassigned = all.filter(t => t.type === 'U').length;

  const chartMonths = month !== 'all' ? prevMonths(month, 6)
    : year !== 'all' ? Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`)
    : prevMonths(months[0] || new Date().toISOString().slice(0, 7), 6);
  const chartData = chartMonths.map(m => summarize(all.filter(t => monthKey(t.date) === m && (account === 'all' || t.accountId === account)), settings.rates, aside));

  // Mobile: group by day
  const byDay = useMemo(() => {
    const g: { day: string; items: Tx[] }[] = [];
    rows.forEach(t => { const last = g[g.length - 1]; if (last && last.day === t.date) last.items.push(t); else g.push({ day: t.date, items: [t] }); });
    return g;
  }, [rows]);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="m-0 text-2xl font-bold">Transactions</h1>
          <div className="text-note mt-1">{periodLabel} · {account === 'all' ? 'all accounts' : accName(account)}</div>
        </div>
        <div className="flex gap-2">
          <button type="button" className="btn btn-ghost" onClick={() => setEdit(null)}>{Icon.plus}<span className="hidden sm:inline">Add manually</span></button>
          <button type="button" className="btn btn-ghost" onClick={() => go('import')}>Upload<span className="hidden sm:inline">&nbsp;statement</span></button>
          <button type="button" className="btn btn-primary" onClick={() => { try { sessionStorage.setItem(AUTOFETCH_KEY, '1'); } catch { /* storage blocked */ } go('import'); }}>Fetch statements</button>
        </div>
      </div>

      {unassigned > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 px-4 bg-card border border-edge rounded-xl">
          <div className="flex items-center gap-3">
            <span className="w-8 h-8 rounded-lg border-[1.5px] border-dashed border-dash text-soft font-bold flex items-center justify-center tnum">{unassigned}</span>
            <div>
              <div className="font-semibold">{unassigned} transaction{unassigned === 1 ? '' : 's'} need{unassigned === 1 ? 's' : ''} a decision</div>
              <div className="text-[13px] text-muted mt-0.5">Business or private?</div>
            </div>
          </div>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => go('review')}>Review now</button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <select className="input !h-9 !w-auto" value={year} aria-label="Year"
          onChange={e => { setYear(e.target.value); if (e.target.value === 'all') setMon('all'); else if (mon !== 'all' && !months.includes(`${e.target.value}-${mon}`)) setMon('all'); }}>
          <option value="all">All years</option>
          {years.map(y => <option key={y} value={y}>{y}</option>)}
        </select>
        <select className="input !h-9 !w-auto" value={year === 'all' ? 'all' : mon} onChange={e => setMon(e.target.value)} aria-label="Month" disabled={year === 'all'}>
          <option value="all">All months</option>
          {yearMonths.map(m => <option key={m} value={m}>{monthLabel(`${year}-${m}`, false)}</option>)}
        </select>
        <select className="input !h-9 !w-auto" value={account} onChange={e => setAccount(e.target.value)} aria-label="Account">
          <option value="all">All accounts</option>
          {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        <Segmented<Filter> label="Filter by type" value={filter} onChange={setFilter}
          options={[{ v: 'all', label: 'All' }, { v: 'B', label: 'Business', tone: 'B' }, { v: 'P', label: 'Private', tone: 'P' }, { v: 'U', label: `Unassigned${unassigned ? ` (${unassigned})` : ''}` }]} />
        <label className="flex-1 min-w-[180px]"><span className="sr-only">Search</span>
          <input type="search" className="input !h-9" value={q} onChange={e => setQ(e.target.value)} placeholder="Search counterparty, note, PI #" />
        </label>
      </div>

      <div className="grid gap-3 grid-cols-[repeat(auto-fit,minmax(13.5rem,1fr))]">
        <div className="border glass glass-biz rounded-xl p-4 min-w-0">
          <div className="flex items-center justify-between gap-2"><div className="text-[13px] font-semibold text-biz-strong">Business spend</div><EyeButton visible={show.biz} onToggle={() => flip('biz')} label="business spend" /></div>
          <div className="text-[18px] sm:text-[22px] font-semibold mt-1.5 whitespace-nowrap text-biz-strong tnum">{show.biz ? money(k.biz) : MASK}<span className="ml-1.5 text-xs font-normal !font-sans">AED</span></div>
          <div className="text-[13px] text-muted mt-1">about {show.biz ? money0(k.biz / (settings.rates.USD || 3.6725)) : MASK} USD</div>
        </div>
        <div className="border glass glass-priv rounded-xl p-4 min-w-0">
          <div className="flex items-center justify-between gap-2"><div className="text-[13px] font-semibold text-priv-strong">Private spend</div><EyeButton visible={show.priv} onToggle={() => flip('priv')} label="private spend" /></div>
          <div className="text-[18px] sm:text-[22px] font-semibold mt-1.5 whitespace-nowrap text-priv-strong tnum">{show.priv ? money(k.priv) : MASK}<span className="ml-1.5 text-xs font-normal !font-sans">AED</span></div>
          <div className="text-[13px] text-muted mt-1">about {show.priv ? money0(k.priv / (settings.rates.USD || 3.6725)) : MASK} USD</div>
          <button type="button" onClick={() => go('settlement')} className="block text-left text-[13px] text-muted mt-0.5 hover:underline">{show.priv ? money0(-privNet) : MASK} {cur} count against your earnings</button>
        </div>
        <div className="bg-card border border-line rounded-xl p-4 min-w-0">
          <div className="flex items-center justify-between gap-2"><div className="text-[13px] font-semibold text-soft">Fees</div><EyeButton visible={show.fees} onToggle={() => flip('fees')} label="fees" /></div>
          <div className="flex flex-col gap-1 mt-2">
            <div className="flex items-baseline justify-between gap-3"><span className="text-[13px] font-semibold text-biz-strong">Business</span><span className="text-[15px] sm:text-[17px] font-semibold whitespace-nowrap tnum text-biz-strong">{show.fees ? money(k.bizTr + k.bizFx) : MASK}<span className="ml-1.5 text-xs font-normal !font-sans">AED</span></span></div>
            <div className="flex items-baseline justify-between gap-3"><span className="text-[13px] font-semibold text-priv-strong">Private</span><span className="text-[15px] sm:text-[17px] font-semibold whitespace-nowrap tnum text-priv-strong">{show.fees ? money(k.privTr + k.privFx) : MASK}<span className="ml-1.5 text-xs font-normal !font-sans">AED</span></span></div>
          </div>
          <div className="text-[13px] text-muted mt-1.5">
            {feesOther > 0.005 && <div>unassigned {show.fees ? money(feesOther) : MASK} AED</div>}
            <div>total {show.fees ? money(k.transfer + k.fx) : MASK} AED</div>
          </div>
          <button type="button" aria-expanded={feesOpen} onClick={() => setFeesOpen(v => !v)} className="text-[13px] font-medium text-muted mt-0.5 underline underline-offset-2 hover:text-ink">{feesOpen ? 'Hide split' : 'Show split'}</button>
        </div>
      </div>

      {feesOpen && (
        <div className="bg-card border border-line rounded-xl p-4 min-w-0 overflow-x-auto">
          <div className="text-[13px] font-semibold text-soft mb-1.5">Fees · transfer and exchange</div>
          <table className="w-full border-collapse tnum text-right">
            <thead>
              <tr className="text-[13px] text-muted border-b border-line">
                <th className="font-medium text-left pb-2"><span className="sr-only">Type</span></th>
                <th className="font-medium pb-2">Transfer fees</th>
                <th className="font-medium pb-2">FX fees</th>
                <th className="font-medium pb-2">Total fees</th>
              </tr>
            </thead>
            <tbody className="text-[12px] sm:text-[15px] font-bold">
              <tr className="text-biz-strong">
                <th scope="row" className="text-left align-top text-[12px] sm:text-[13px] font-semibold text-biz-strong pt-2 pb-0.5 pr-1.5 sm:pr-2">Business</th>
                <td className="pt-2 pb-0.5 whitespace-nowrap align-top">{feeCell(k.bizTr)}</td>
                <td className="pt-2 pb-0.5 pl-1.5 sm:pl-3 whitespace-nowrap align-top">{feeCell(k.bizFx)}</td>
                <td className="pt-2 pb-0.5 pl-1.5 sm:pl-3 whitespace-nowrap align-top text-biz-strong">{feeCell(k.bizTr + k.bizFx)}</td>
              </tr>
              <tr className="text-priv-strong">
                <th scope="row" className="text-left align-top text-[12px] sm:text-[13px] font-semibold text-priv-strong pt-4 pb-0.5 pr-1.5 sm:pr-2">Private</th>
                <td className="pt-4 pb-0.5 whitespace-nowrap align-top">{feeCell(k.privTr)}</td>
                <td className="pt-4 pb-0.5 pl-1.5 sm:pl-3 whitespace-nowrap align-top">{feeCell(k.privFx)}</td>
                <td className="pt-4 pb-0.5 pl-1.5 sm:pl-3 whitespace-nowrap align-top text-priv-strong">{feeCell(k.privTr + k.privFx)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {chartOpen && <MonthChart months={chartMonths} data={chartData} numbers={{ visible: show.chart, onToggle: () => flip('chart') }} />}

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-[13px]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted">
          <span>{rows.length} transaction{rows.length === 1 ? '' : 's'}</span>
          {narrowed && rows.length > 0 && <>
            <span className={TONE.biz}>business {money(shownSum.biz)} AED</span>
            <span className={TONE.priv}>private {money(shownSum.priv)} AED</span>
            <span>fees {money(shownSum.transfer + shownSum.fx)} AED</span>
          </>}
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          <button type="button" className="font-medium text-nfi hover:underline" aria-pressed={hideMoves} onClick={() => toggleMoves()}>{hideMoves ? 'Show own-account moves' : 'Hide own-account moves'}</button>
          <button type="button" className="font-medium text-nfi hover:underline" aria-expanded={chartOpen} onClick={() => toggleChart()}>{chartOpen ? 'Hide chart' : 'Show chart'}</button>
        </div>
      </div>

      {rows.length === 0 ? (
        <Empty title={all.length ? 'Nothing matches these filters' : 'No transactions yet'}>
          {all.length ? 'Try another month, account or type.' : 'Upload a bank statement or your Excel ledger to get started.'}
        </Empty>
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden md:block bg-card border border-line rounded-xl overflow-x-auto">
            <table className="w-full min-w-[900px] border-collapse">
              <thead>
                <tr className="text-left text-[13px] text-muted">
                  {['Date', 'Counterparty', 'Account', 'Amount', 'Fees', 'Type'].map(h => (
                    <th key={h} className={`px-4 py-3 font-semibold border-b border-line ${h === 'Amount' || h === 'Fees' ? 'text-right' : ''}`}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((t, i) => {
                  const fee = (t.txFee || 0) + (t.fxFee || 0);
                  const m = monthKey(t.date);
                  const head = multiMonth && (i === 0 || monthKey(rows[i - 1].date) !== m) ? monthSums.get(m) : undefined;
                  return (
                    <Fragment key={t.id}>
                      {head && (
                        <tr className="bg-inset">
                          <td colSpan={6} className="px-4 py-2 border-b border-line text-[13px]">
                            <span className="font-bold text-ink text-[13px] mr-3">{monthLabel(m)}</span>
                            <span className={`${TONE.biz} mr-3`}>Business {money(head.biz)} AED</span>
                            <span className={`${TONE.priv} mr-3`}>Private {money(head.priv)} AED</span>
                            <span className="text-muted">Fees {money(head.transfer + head.fx)} AED</span>
                          </td>
                        </tr>
                      )}
                      <tr className={`${rowTint(t.type, t.internal)} cursor-pointer hover:brightness-110`} onClick={() => setEdit(t)}>
                        <td className="px-4 py-3 border-b border-line2 text-muted row-dim whitespace-nowrap">{shortDate(t.date)}</td>
                        <td className="px-4 py-3 border-b border-line2">
                          <div className="font-semibold row-main">{t.counterparty}</div>
                          {(t.note || t.pi) && <div className="text-[13px] text-muted row-dim mt-0.5">{[t.note, t.pi && `PI ${t.pi}`].filter(Boolean).join(' · ')}</div>}
                        </td>
                        <td className="px-4 py-3 border-b border-line2 text-muted row-dim whitespace-nowrap">{accName(t.accountId)}</td>
                        <td className="px-4 py-3 border-b border-line2"><Amount t={t} /></td>
                        <td className="px-4 py-3 border-b border-line2 text-right text-muted row-dim whitespace-nowrap tnum">{fee ? `${money(-fee)} AED` : '—'}</td>
                        <td className="px-4 py-2 border-b border-line2">{t.internal ? <ExchangeMark transfer={t.ownTransfer} /> : <TypeToggle type={t.type} onChange={ty => setType([t.id], ty)} />}</td>
                      </tr>
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile list */}
          <div className="md:hidden -mx-4 flex flex-col">
            {byDay.map(g => (
              <div key={g.day}>
                <div className="px-4 pt-3 pb-1.5 text-xs font-semibold text-muted">{dayHeading(g.day)}</div>
                {g.items.map(t => (
                  <button type="button" key={t.id} onClick={() => setEdit(t)} className={`w-full text-left flex items-center gap-3 px-4 py-3 border-b border-line ${rowTint(t.type, t.internal)}`}>
                    {t.internal
                      ? <span className="w-7 h-7 flex-none rounded-md border border-line text-muted text-[10px] font-bold flex items-center justify-center" aria-label={t.ownTransfer ? 'Own account' : 'Exchange'}>{t.ownTransfer ? '⇄' : 'FX'}</span>
                      : <TypeMark type={t.type} />}
                    <div className="flex-1 min-w-0">
                      <div className="font-semibold text-[15px] truncate row-main">{t.counterparty}</div>
                      <div className="text-xs text-muted row-dim truncate">{accName(t.accountId)}{(t.txFee || t.fxFee) ? ` · fee ${money((t.txFee || 0) + (t.fxFee || 0))} AED` : ''}</div>
                    </div>
                    <Amount t={t} />
                  </button>
                ))}
              </div>
            ))}
          </div>
        </>
      )}

      {edit !== undefined && <TxEditor tx={edit || undefined} onClose={() => setEdit(undefined)} />}
    </div>
  );
}
