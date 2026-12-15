// A project kept as a running account with one customer (instead of single deals): the deposits received,
// the invoices issued to the customer and the supplier invoices bought for them, as in the Excel OP list.
// Invoices issued − supplier invoices − bank fees is the margin; your share of it is your commission,
// counted per year (by invoice date) in Earnings and the settlement.
import { useState, type ReactNode } from 'react';
import { useStore } from '../store';
import { CURRENCIES, type AcctDeposit, type AcctInvoice, type AcctPurchase, type Currency, type Project, type TradeAccount } from '../types';
import { EARN_BOX, Icon, Segmented } from '../ui';
import { accountCalc } from '../finance';
import { money, today, uid } from '../util';
import { CELL, CurSelect, Num, Remove, U } from './Shipments';

export const emptyAccount = (): TradeAccount => ({ currency: 'USD', share: 100, deposits: [], invoices: [], purchases: [] });
const yearsOf = (a: TradeAccount) => [...new Set([...a.deposits, ...a.invoices, ...a.purchases].map(x => x.date.slice(0, 4)).filter(y => /^[0-9]{4}$/.test(y)))].sort();

/** year: the year chosen at the top of the project page; empty = all years. */
/** The unit behind a total: laid out like the unit behind an amount field, so totals end where the rows above them end. */
const TU = ({ c }: { c: string }) => <span className="inline-block w-8 ml-[9px] pl-1 text-left text-[12px] font-normal text-note">{c}</span>;

export function AccountPage({ project, year = '' }: { project: Project; year?: string }) {
  const { saveItem } = useStore();
  const [a, setA] = useState<TradeAccount>(project.account || emptyAccount());
  const [dirty, setDirty] = useState(false);
  // The Totals panel has its own year choice; empty = all years.
  const [totalsYear, setTotalsYear] = useState('');
  const upd = (p: Partial<TradeAccount>) => { setA(x => ({ ...x, ...p })); setDirty(true); };
  const setDep = (id: string, p: Partial<AcctDeposit>) => upd({ deposits: a.deposits.map(x => (x.id === id ? { ...x, ...p } : x)) });
  const setInv = (id: string, p: Partial<AcctInvoice>) => upd({ invoices: a.invoices.map(x => (x.id === id ? { ...x, ...p } : x)) });
  const setBuy = (id: string, p: Partial<AcctPurchase>) => upd({ purchases: a.purchases.map(x => (x.id === id ? { ...x, ...p } : x)) });
  const cur = a.currency;
  const who = a.customer?.trim() || project.name;
  const share = a.share ?? 100;
  const years = yearsOf(a);
  const c = accountCalc(a, year || undefined);
  const ranged = !!totalsYear;
  const t = accountCalc(a, totalsYear || undefined);
  const sum = <T,>(xs: T[], g: (x: T) => number | undefined) => xs.reduce((t, x) => t + (g(x) || 0), 0);
  const invReceived = c.invoices.some(x => x.received != null);
  const localCur = c.purchases.length > 0 && c.purchases.every(x => (x.localCur || 'AED') === (c.purchases[0].localCur || 'AED')) ? c.purchases[0].localCur || 'AED' : null;
  const add = upd;
  const save = () => { saveItem('projects', { ...project, account: a }); setDirty(false); };
  const discard = () => { setA(project.account || emptyAccount()); setDirty(false); };
  const th = 'px-2 py-2 font-medium text-right whitespace-nowrap';
  // Heading above an amount field that has its currency behind it: ends at the field's edge, not at the currency.
  const thu = `${th} !pr-10`;
  const tot = 'px-2 py-2.5 text-right whitespace-nowrap';
  const period = year || 'all years';

  const figures: { k: string; v: number; note?: string; box: string; tone: string; label: string }[] = [
    { k: 'Deposits received', v: c.received, box: 'bg-card border-line', tone: 'text-ink', label: 'text-note' },
    { k: 'Invoices issued', v: c.issued, box: 'bg-card border-line', tone: 'text-ink', label: 'text-note' },
    { k: 'Supplier invoices', v: c.bought, box: 'bg-card border-line', tone: 'text-ink', label: 'text-note' },
    { k: `Balance ${who}`, v: c.balance, note: c.balance < -0.005 ? 'still to receive' : c.balance > 0.005 ? 'paid ahead' : 'even', ...(c.balance < -0.005 ? { box: 'bg-card border-line', tone: 'text-warn', label: 'text-warn' } : { box: 'bg-card border-line', tone: 'text-ink', label: 'text-note' }) },
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(10.5rem,1fr))] gap-3">
        {figures.map(f => (
          <div key={f.k} className={`border rounded-xl px-4 py-3.5 min-w-0 ${f.box}`}>
            <div className={`kpi-label ${f.label}`}>{f.k}</div>
            <div className={`kpi-value kpi-md ${f.tone}`}>{money(f.v)}<U c={cur} /></div>
            <div className="kpi-sub min-h-[18px]">{f.note || ''}</div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 items-start">
        <Panel title="Deposits received" hint={`Money ${who} sent`} onAdd={() => add({ deposits: [...a.deposits, { id: uid('ad'), date: today(), sender: a.deposits[a.deposits.length - 1]?.sender || who }] })} addLabel="Add deposit">
          <table className="w-full min-w-[720px] border-collapse text-[13px] tnum">
            <thead><tr className="text-xs text-note">
              <th className={`${th} !text-left`}>Date</th><th className={`${th} !text-left`}>Sender</th><th className={`${th} !text-left`}>Info</th><th className={thu}>Amount</th><th className={thu}>Bank fee</th><th />
            </tr></thead>
            <tbody>
              {c.deposits.map(x => (
                <tr key={x.id} className="border-t border-line2">
                  <td className="px-2 py-1 w-[150px]"><input className={`input ${CELL}`} type="date" aria-label="Date" value={x.date} onChange={e => setDep(x.id, { date: e.target.value })} /></td>
                  <td className="px-2 py-1"><input className={`input ${CELL}`} aria-label="Sender" value={x.sender} onChange={e => setDep(x.id, { sender: e.target.value })} /></td>
                  <td className="px-2 py-1"><input className={`input ${CELL}`} aria-label="Info" value={x.info || ''} onChange={e => setDep(x.id, { info: e.target.value || undefined })} /></td>
                  <td className="px-2 py-1 w-[160px]"><Num label="Amount" value={x.amount} onChange={v => setDep(x.id, { amount: v })} unit={cur} /></td>
                  <td className="px-2 py-1 w-[130px]"><Num label="Bank fee" value={x.fee} placeholder="0.00" onChange={v => setDep(x.id, { fee: v })} unit={cur} /></td>
                  <td className="px-1 py-1 w-8"><Remove label="Remove deposit" onClick={() => upd({ deposits: a.deposits.filter(y => y.id !== x.id) })} /></td>
                </tr>
              ))}
              {c.deposits.length === 0 && <Nothing cols={6} />}
              <tr className="border-t-2 border-line font-semibold bg-nfi/10">
                <td className="px-2 py-2.5" colSpan={3}>Total deposits · {period}<span className="ml-2 font-normal text-note">{c.deposits.length}</span></td>
                <td className={`${tot} text-ink`}>{money(c.received)}<TU c={cur} /></td>
                <td className={tot}>{c.depositFees ? <>{money(c.depositFees)}<TU c={cur} /></> : '—'}</td><td />
              </tr>
            </tbody>
          </table>
        </Panel>

        <Panel title={`Invoices issued to ${who}`} hint="Nexium invoices" onAdd={() => add({ invoices: [...a.invoices, { id: uid('ai'), number: '', date: today() }] })} addLabel="Add invoice">
          <table className="w-full min-w-[980px] border-collapse text-[13px] tnum">
            <thead><tr className="text-xs text-note">
              <th className={`${th} !text-left`}>Invoice</th><th className={`${th} !text-left`}>Date</th><th className={thu}>Net</th><th className={thu}>Gross</th><th className={`${th} !text-left`}>Received on</th><th className={thu}>Amount received</th><th className={th}>Difference</th><th />
            </tr></thead>
            <tbody>
              {c.invoices.map(x => (
                <tr key={x.id} className="border-t border-line2">
                  <td className="px-2 py-1 min-w-[151px]"><input className={`input ${CELL}`} aria-label="Invoice number" value={x.number} onChange={e => setInv(x.id, { number: e.target.value })} /></td>
                  <td className="px-2 py-1 w-[150px]"><input className={`input ${CELL}`} type="date" aria-label="Invoice date" value={x.date} onChange={e => setInv(x.id, { date: e.target.value })} /></td>
                  <td className="px-2 py-1 w-[160px]"><Num label="Net amount" value={x.net} onChange={v => setInv(x.id, { net: v })} unit={cur} /></td>
                  <td className="px-2 py-1 w-[160px]"><Num label="Gross amount" value={x.gross} onChange={v => setInv(x.id, { gross: v })} unit={cur} /></td>
                  <td className="px-2 py-1 w-[150px]"><input className={`input ${CELL}`} type="date" aria-label="Received on" value={x.receivedDate || ''} onChange={e => setInv(x.id, { receivedDate: e.target.value || undefined })} /></td>
                  <td className="px-2 py-1 w-[160px]"><Num label="Amount received" value={x.received} onChange={v => setInv(x.id, { received: v })} unit={cur} /></td>
                  <td className={`px-2 py-1 w-[100px] text-right whitespace-nowrap ${x.received != null && Math.abs((x.gross || 0) - x.received) > 0.005 ? 'text-warn' : 'text-note'}`} title="Gross − amount received: bank fees or still open">{x.received != null ? <>{money(x.received - (x.gross || 0), true)}<U c={cur} /></> : '—'}</td>
                  <td className="px-1 py-1 w-8"><Remove label="Remove invoice" onClick={() => upd({ invoices: a.invoices.filter(y => y.id !== x.id) })} /></td>
                </tr>
              ))}
              {c.invoices.length === 0 && <Nothing cols={8} />}
              <tr className="border-t-2 border-line font-semibold bg-nfi/10">
                <td className="px-2 py-2.5" colSpan={2}>Total invoices issued · {period}<span className="ml-2 font-normal text-note">{c.invoices.length}</span></td>
                <td className={tot}>{sum(c.invoices, x => x.net) ? <>{money(sum(c.invoices, x => x.net))}<TU c={cur} /></> : '—'}</td>
                <td className={`${tot} text-ink`}>{money(c.issued)}<TU c={cur} /></td>
                <td />
                <td className={tot}>{invReceived ? <>{money(sum(c.invoices, x => x.received))}<TU c={cur} /></> : '—'}</td>
                <td className={tot}>{invReceived ? <>{money(sum(c.invoices.filter(x => x.received != null), x => (x.received || 0) - (x.gross || 0)), true)}<TU c={cur} /></> : '—'}</td><td />
              </tr>
            </tbody>
          </table>
        </Panel>
      </div>

      <Panel title="Supplier invoices" hint={`Bought for ${who}`} onAdd={() => { const l = a.purchases[a.purchases.length - 1]; add({ purchases: [...a.purchases, { id: uid('ap'), supplier: l?.supplier || '', date: today(), localCur: l?.localCur || 'AED' }] }); }} addLabel="Add supplier invoice">
        <table className="w-full min-w-[980px] border-collapse text-[13px] tnum">
          <thead><tr className="text-xs text-note">
            <th className={`${th} !text-left`}>Supplier</th><th className={`${th} !text-left`}>Invoice</th><th className={`${th} !text-left`}>Date</th><th className={th}>Invoice amount</th><th className={thu}>Gross in {cur}</th><th className={thu}>Bank fee</th><th />
          </tr></thead>
          <tbody>
            {c.purchases.map(x => (
              <tr key={x.id} className="border-t border-line2">
                <td className="px-2 py-1"><input className={`input ${CELL}`} aria-label="Supplier" value={x.supplier} onChange={e => setBuy(x.id, { supplier: e.target.value })} /></td>
                <td className="px-2 py-1 w-[190px]"><input className={`input ${CELL}`} aria-label="Supplier invoice number" value={x.number || ''} onChange={e => setBuy(x.id, { number: e.target.value || undefined })} /></td>
                <td className="px-2 py-1 w-[150px]"><input className={`input ${CELL}`} type="date" aria-label="Invoice date" value={x.date} onChange={e => setBuy(x.id, { date: e.target.value })} /></td>
                <td className="px-2 py-1 w-[220px]"><div className="flex gap-1.5"><Num label="Invoice amount in its own currency" value={x.local} onChange={v => setBuy(x.id, { local: v })} /><CurSelect label="Invoice currency" value={x.localCur || 'AED'} onChange={v => setBuy(x.id, { localCur: v })} /></div></td>
                <td className="px-2 py-1 w-[160px]"><Num label={`Gross amount in ${cur}`} value={x.gross} onChange={v => setBuy(x.id, { gross: v })} unit={cur} /></td>
                <td className="px-2 py-1 w-[130px]"><Num label="Bank fee" value={x.fee} placeholder="0.00" onChange={v => setBuy(x.id, { fee: v })} unit={cur} /></td>
                <td className="px-1 py-1 w-8"><Remove label="Remove supplier invoice" onClick={() => upd({ purchases: a.purchases.filter(y => y.id !== x.id) })} /></td>
              </tr>
            ))}
            {c.purchases.length === 0 && <Nothing cols={7} />}
            <tr className="border-t-2 border-line font-semibold bg-nfi/10">
              <td className="px-2 py-2.5" colSpan={3}>Total supplier invoices · {period}<span className="ml-2 font-normal text-note">{c.purchases.length}</span></td>
              <td className={`${tot} pr-[86px]`}>{localCur ? <>{money(sum(c.purchases, x => x.local))}<U c={localCur} /></> : ''}</td>
              <td className={`${tot} text-ink`}>{money(c.bought)}<TU c={cur} /></td>
              <td className={tot}>{c.purchaseFees ? <>{money(c.purchaseFees)}<TU c={cur} /></> : '—'}</td><td />
            </tr>
          </tbody>
        </table>
      </Panel>

      {/* Sums and result */}
      <div className="ship ship-plain bg-card border border-line rounded-xl p-4 sm:p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="m-0 text-sm font-semibold">Totals</h2>
          <select className="input !w-auto" aria-label="Year of the totals" value={totalsYear} onChange={e => setTotalsYear(e.target.value)}>
            <option value="">All years</option>
            {[...years].reverse().map(y => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(11.5rem,1fr))] gap-x-6 gap-y-4 items-start">
          <Sum k="Sum of all deposits" v={t.received} cur={cur} />
          <Sum k="Sum of invoices issued" v={t.issued} cur={cur} />
          <Sum k="Sum of supplier invoices" v={t.bought} cur={cur} />
          <Sum k="Bank fees" v={t.fees} cur={cur} />
          <div>
            <div className="kpi-label text-earn">Your commission{share !== 100 ? ` · ${share} %` : ''}{t.bought ? ` · ${((t.margin / t.bought) * 100).toFixed(1)} % on cost` : ''}</div>
            <div className="kpi-value kpi-md text-earn-strong">{money(t.commission)}<span className="kpi-unit text-earn/70">{cur}</span></div>
            <div className="kpi-sub text-earn/70">{ranged ? `for ${totalsYear}, by invoice date` : 'booked: in Earnings and the settlement, one line per year'}</div>
          </div>
        </div>
        {!ranged && years.length > 1 && (
          <div className="text-xs text-note flex flex-wrap gap-x-5 gap-y-1">
            {years.map(y => <span key={y}>{y}: <span className="text-earn tnum">{money(accountCalc(a, y).commission)} {cur}</span></span>)}
          </div>
        )}
        <div className="border-t border-biz/40 pt-4 flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap gap-3">
            <label className="label">Currency<select className="input !w-[100px]" value={cur} onChange={e => upd({ currency: e.target.value as Currency })}>{CURRENCIES.map(x => <option key={x}>{x}</option>)}</select></label>
            <label className="label">Customer<input className="input !w-[200px]" value={a.customer || ''} placeholder={project.name} onChange={e => upd({ customer: e.target.value || undefined })} /></label>
            <label className="label">Your share of the margin %<Num whole label="Your share in percent" className="!w-[100px] !text-left" value={a.share} onChange={v => upd({ share: v })} /></label>
          </div>
          <div className="flex items-center gap-2">
            {dirty && <span className="kpi-label">Not saved yet</span>}
            {dirty && <button type="button" className="btn btn-ghost in-panel in-biz" onClick={discard}>Discard</button>}
            <button type="button" className="btn btn-primary" disabled={!dirty} onClick={save}>Save</button>
          </div>
        </div>
      </div>
    </div>
  );
}

function Panel({ title, hint, children, onAdd, addLabel }: { title: string; hint: string; children: ReactNode; onAdd: () => void; addLabel: string }) {
  return (
    <section className="ship ship-plain bg-card border border-line rounded-xl overflow-hidden min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-2.5 border-b border-line">
        <div className="flex flex-wrap items-baseline gap-x-3"><h2 className="m-0 text-base font-bold">{title}</h2><span className="kpi-label">{hint}</span></div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onAdd}>{Icon.plus}{addLabel}</button>
      </div>
      {/* The table runs to the frame of the card, so the row lines and the total end at it; the first column starts where the heading does. */}
      <div className="overflow-x-auto [&_tr>*:first-child]:pl-4 [&_tr>*:last-child]:pr-3 [&_td:first-child_.input]:-ml-[9px] [&_thead_th]:py-2.5">{children}</div>
    </section>
  );
}

const Nothing = ({ cols }: { cols: number }) => <tr><td colSpan={cols} className="px-2 py-3 text-note">Nothing here yet.</td></tr>;

const Sum = ({ k, v, cur }: { k: string; v: number; cur: string }) => (
  <div>
    <div className="kpi-label">{k}</div>
    <div className="kpi-value kpi-md text-ink">{money(v)}<U c={cur} /></div>
  </div>
);
