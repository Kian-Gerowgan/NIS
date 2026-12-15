// A project subpage of the "orders" kind (e.g. spare parts): every deal is an order that pairs
// Nexium's invoices to the customer with the supplier invoices. Margin = received − paid to suppliers;
// your share of it is your commission.
import { useState } from 'react';
import { useStore } from '../store';
import { CURRENCIES, type Currency, type Deal, type OrderPayment, type OrderPurchase, type OrderSale, type Project, type ProjectSection, type ShipCur, type TradeOrder } from '../types';
import { Icon, ask } from '../ui';
import { commission, orderCalc } from '../finance';
import { longDate, money, today, uid } from '../util';
import { CELL, Cell, CurSelect, Num, Remove, SavingsSummary, StatusTag, U } from './Shipments';

const shipCur = (c: Currency): ShipCur => (c === 'GBP' ? 'USD' : c);
const emptyOrder = (cur: Currency, customer = ''): TradeOrder => ({ sales: [{ id: uid('os'), customer, currency: shipCur(cur) }], purchases: [{ id: uid('op'), supplier: '', currency: shipCur(cur) }] });
const uniq = (xs: (string | undefined)[]) => [...new Set(xs.filter(Boolean) as string[])].join(', ');

/** summary: false when the page above already shows how the result is shared. */
export function OrdersSection({ project, section, summary = true }: { project: Project; section?: ProjectSection; summary?: boolean }) {
  const { data } = useStore();
  const deals = (data.deals || []).filter(d => d.projectId === project.id && (section ? d.sectionId === section.id : true)).sort((a, b) => (a.date < b.date ? 1 : -1));
  const [openId, setOpenId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Deal | null>(null);
  const add = () => {
    const last = deals[0];
    const cur = last?.currency || 'USD';
    const d: Deal = { id: uid('deal'), projectId: project.id, sectionId: section?.id, title: '', date: today(), currency: cur, method: 'margin', share: last?.share ?? 50, status: 'open', order: emptyOrder(cur, last?.order?.sales[0]?.customer || project.name) };
    setDraft(d); setOpenId(d.id);
  };
  const list = draft ? [draft, ...deals] : deals;

  return (
    <div className="flex flex-col gap-3">
      {summary && <SavingsSummary deals={deals} noun="commission" partner={deals.some(d => d.order?.basis === 'saving') ? project.name : undefined} />}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-[13px] text-note">Margin = received from the customer − paid to the suppliers. Open orders count with their invoice amounts, as expected; settled ones go to Earnings and the settlement.</span>
        <button type="button" className="btn btn-ghost btn-sm ml-auto" onClick={add} disabled={!!draft}>{Icon.plus}Add order</button>
      </div>
      {list.length === 0 && <div className="bg-card border border-line rounded-xl px-4 py-6 text-[13px] text-muted">No orders here yet.</div>}
      {list.map(d => {
        const c = orderCalc(d);
        const mine = commission(d);
        const bySaving = d.order?.basis === 'saving';
        const margin = d.order ? (bySaving ? c.saving : c.margin) : d.total ?? mine;
        const kept = d.order ? c.earned - mine : margin - mine;
        const open = openId === d.id;
        const done = d.status === 'booked';
        return (
          <section key={d.id} className="flex flex-col gap-2">
            <button type="button" aria-expanded={open} onClick={() => setOpenId(open ? null : d.id)}
              className="bg-card border border-line rounded-xl w-full text-left px-4 py-3 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-[1.5fr_repeat(5,1fr)_auto] items-center gap-x-4 gap-y-2 text-[13px] hover:bg-sel/40">
              <div className="min-w-0 col-span-2 sm:col-span-4 lg:col-span-1"><div className="font-semibold text-[15px] truncate">{d.title || 'New order'}</div><div className="text-xs text-note truncate">{longDate(d.date)}{d.order ? [uniq(d.order.sales.map(s => s.invoice)), uniq(d.order.purchases.map(p => p.supplier))].filter(Boolean).map(x => ` · ${x}`).join('') : ''}</div></div>
              <Cell k={done ? 'Received' : 'Invoiced'}>{d.order ? <>{money(c.income)}<U c={d.currency} /></> : '—'}</Cell>
              <Cell k={done ? 'Paid to supplier' : 'Supplier invoices'}>{d.order ? <>{money(c.cost)}<U c={d.currency} /></> : '—'}</Cell>
              <Cell k={bySaving ? 'Savings' : 'Margin'} className="text-biz-strong">{money(margin)}<U c={d.currency} /></Cell>
              <Cell k="After commission">{money(kept)}<U c={d.currency} /></Cell>
              <Cell k="Commission to you" className="text-earn-strong font-bold">{money(mine)} <span className="text-xs font-normal text-note">{d.currency}</span></Cell>
              <div className="flex items-center gap-2 justify-self-end"><StatusTag d={d} done="Settled" /><span className="text-muted" aria-hidden="true">{open ? '▾' : '▸'}</span></div>
            </button>
            {open && <OrderForm key={d.id} deal={d} isNew={draft?.id === d.id} customer={project.name} onClose={() => { setOpenId(null); setDraft(null); }} onSaved={() => setDraft(null)} />}
          </section>
        );
      })}
    </div>
  );
}

function OrderForm({ deal, isNew, customer, onClose, onSaved }: { deal: Deal; isNew: boolean; customer: string; onClose: () => void; onSaved: () => void }) {
  const { saveItem, deleteItems } = useStore();
  const [d, setD] = useState<Deal>(deal);
  const [dirty, setDirty] = useState(isNew);
  const upd = (p: Partial<Deal>) => { setD(x => ({ ...x, ...p })); setDirty(true); };

  if (!d.order) {
    return (
      <div className="ship glass glass-biz border rounded-xl px-4 py-4 flex flex-wrap items-center justify-between gap-3 text-[13px]">
        <span className="text-note">This deal has only its commission, no invoices yet.</span>
        <button type="button" className="btn btn-ghost btn-sm in-panel in-biz" onClick={() => upd({ order: emptyOrder(d.currency, customer), total: undefined, fixed: undefined, method: 'margin', share: d.share ?? 50 })}>Add invoices</button>
      </div>
    );
  }
  const o = d.order;
  const cur = d.currency;
  const updO = (p: Partial<TradeOrder>) => upd({ order: { ...o, ...p } });
  const setSale = (id: string, p: Partial<OrderSale>) => updO({ sales: o.sales.map(x => (x.id === id ? { ...x, ...p } : x)) });
  const setPay = (id: string, p: Partial<OrderPayment>) => updO({ payments: (o.payments || []).map(x => (x.id === id ? { ...x, ...p } : x)) });
  const pays = o.payments || [];
  const instalments = pays.length > 0;
  const byCost = o.basis === 'cost';
  const bySaving = o.basis === 'saving';
  const partner = o.partnerShare || 0;
  const setBuy = (id: string, p: Partial<OrderPurchase>) => updO({ purchases: o.purchases.map(x => (x.id === id ? { ...x, ...p } : x)) });
  const c = orderCalc(d);
  const mine = commission(d);
  const share = d.share ?? 100;
  const done = d.status === 'booked';
  const sameCur = (xs: { currency: ShipCur }[]) => (xs.length > 0 && xs.every(x => x.currency === xs[0].currency) ? xs[0].currency : null);
  const sum = <T,>(xs: T[], f: (x: T) => number | undefined) => xs.reduce((t, x) => t + (f(x) || 0), 0);
  const saleCur = sameCur(o.sales), buyCur = sameCur(o.purchases);
  const rateCell = (x: { id: string; currency: ShipCur; rate?: number }, set: (r: number | undefined) => void) => (x.currency === cur
    ? <span className="block py-1.5 text-center text-note">—</span>
    : <Num label={`Rate ${x.currency} to ${cur}`} value={x.rate} placeholder="1.16" onChange={set} />);
  const save = () => { saveItem('deals', { ...d, title: d.title.trim() || 'Order', method: 'margin', a: undefined, b: undefined, fixed: undefined, total: undefined }); setDirty(false); onSaved(); };
  const th = 'px-2 py-2 font-medium text-right whitespace-nowrap';
  const tot = 'px-2 py-2.5 text-right';

  return (
    <div className="ship glass glass-biz border rounded-xl p-4 sm:p-5 flex flex-col gap-5">
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3">
        <label className="label col-span-2 xl:col-span-1">Order / reference<input className="input" value={d.title} onChange={e => upd({ title: e.target.value })} placeholder="Order reference" /></label>
        <label className="label">Date<input className="input" type="date" value={d.date} onChange={e => upd({ date: e.target.value })} /></label>
        <label className="label">Currency<select className="input" value={cur} onChange={e => upd({ currency: e.target.value as Currency })}>{CURRENCIES.map(x => <option key={x}>{x}</option>)}</select></label>
        <label className="label col-span-2 md:col-span-1">Your commission is<select className="input" value={o.basis || 'margin'} onChange={e => updO({ basis: e.target.value === 'cost' ? 'cost' : e.target.value === 'saving' ? 'saving' : undefined })}><option value="margin">Share of the margin</option><option value="cost">% of supplier invoices</option><option value="saving">Share of the savings</option></select></label>
        <label className="label">Your share %<Num whole label="Your share in percent" className="!text-left" value={d.share} onChange={v => upd({ share: v })} /></label>
        <label className="label">Status<select className="input" value={d.status} onChange={e => upd({ status: e.target.value as Deal['status'] })}><option value="open">Open (expected)</option><option value="booked">Settled</option></select></label>
        {bySaving && <>
          <label className="label col-span-2">Order value at previous prices<span className="flex items-center"><Num label="Order value at previous prices" className="!text-left" value={o.reference} onChange={v => updO({ reference: v })} /><U c={cur} /></span></label>
          <label className="label">Customer keeps %<Num whole label="Customer's share of the savings in percent" className="!text-left" value={o.partnerShare} onChange={v => updO({ partnerShare: v })} /></label>
        </>}
        <label className="label col-span-2 md:col-span-4 xl:col-span-6">Note<input className="input" value={d.note || ''} onChange={e => upd({ note: e.target.value || undefined })} /></label>
      </div>
      {c.missingRates.length > 0 && <div className="text-[13px] text-danger -mt-2">Rate missing for {c.missingRates.join(', ')}: those amounts count as 0 until you enter it.</div>}

      {/* Invoices to the customer */}
      <div className="border-t border-biz/40 pt-4">
        <h3 className="m-0 mb-2 text-sm font-semibold">Invoices to the customer</h3>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] border-collapse text-[13px] tnum">
            <thead><tr className="text-xs text-note">
              <th className={`${th} !text-left`}>Customer</th><th className={`${th} !text-left`}>Nexium invoice</th><th className={th}>Invoice amount</th><th className={`${th} !pr-9`}>Amount received</th>
              <th className={`${th} !text-left`}>Received on</th><th className={`${th} !text-center`}>Rate</th><th className={th}>Balance</th><th />
            </tr></thead>
            <tbody>
              {c.sales.map(({ s, balance }) => (
                <tr key={s.id} className="align-top">
                  <td className="px-2 py-1.5"><input className={`input ${CELL}`} aria-label="Customer" value={s.customer} onChange={e => setSale(s.id, { customer: e.target.value })} /></td>
                  <td className="px-2 py-1.5 w-[130px]"><input className={`input ${CELL}`} aria-label="Nexium invoice number" value={s.invoice || ''} onChange={e => setSale(s.id, { invoice: e.target.value || undefined })} /></td>
                  <td className="px-2 py-1.5 w-[200px]"><div className="flex gap-1.5"><Num label="Invoice amount" value={s.amount} onChange={v => setSale(s.id, { amount: v })} /><CurSelect label="Invoice currency" value={s.currency} onChange={x => setSale(s.id, { currency: x })} /></div></td>
                  <td className="px-2 py-1.5 w-[150px]"><div className="flex items-center"><Num label="Amount received" value={s.received} onChange={v => setSale(s.id, { received: v })} /><U c={s.currency} /></div></td>
                  <td className="px-2 py-1.5 w-[150px]"><input className={`input ${CELL}`} type="date" aria-label="Received on" value={s.date || ''} onChange={e => setSale(s.id, { date: e.target.value || undefined })} /></td>
                  <td className="px-2 py-1.5 w-[90px]">{rateCell(s, r => setSale(s.id, { rate: r }))}</td>
                  <td className={`px-2 py-3 text-right ${balance > 0.005 ? 'text-ink' : ''}`}>{money(balance)}<U c={s.currency} /></td>
                  <td className="px-1 py-2"><Remove label="Remove invoice" onClick={() => updO({ sales: o.sales.filter(x => x.id !== s.id) })} /></td>
                </tr>
              ))}
              <tr className="border-t border-biz/60 font-semibold bg-nfi/10">
                <td className="px-2 py-2.5" colSpan={2}>Total</td>
                <td className={`${tot} pr-[86px]`}>{saleCur ? <>{money(sum(o.sales, x => x.amount))}<U c={saleCur} /></> : ''}</td>
                <td className={tot}>{saleCur ? <>{money(sum(o.sales, x => x.received))}<U c={saleCur} /></> : ''}</td>
                <td colSpan={2} className={`${tot} font-normal text-note`}>{done ? 'received' : 'invoiced'} in {cur}: <span className="text-ink font-semibold">{money(c.income)}<U c={cur} /></span></td>
                <td className={tot}>{saleCur ? <>{money(sum(c.sales, x => x.balance))}<U c={saleCur} /></> : ''}</td><td />
              </tr>
            </tbody>
          </table>
        </div>
        <button type="button" className="btn btn-ghost btn-sm in-panel in-biz -ml-3 mt-1" onClick={() => updO({ sales: [...o.sales, { id: uid('os'), customer: o.sales[o.sales.length - 1]?.customer || customer, currency: o.sales[o.sales.length - 1]?.currency || shipCur(cur) }] })}>{Icon.plus}Add invoice</button>
      </div>

      {/* Supplier invoices */}
      <div className={`border-t border-biz/40 pt-4 grid grid-cols-1 gap-x-8 gap-y-6 ${instalments ? 'xl:grid-cols-[1.5fr_1fr]' : ''}`}>
      <div className="min-w-0">
        <h3 className="m-0 mb-2 text-sm font-semibold">Supplier invoices</h3>
        <div className="overflow-x-auto">
          <table className={`w-full border-collapse text-[13px] tnum ${instalments ? 'min-w-[620px]' : 'min-w-[1080px]'}`}>
            <thead><tr className="text-xs text-note">
              <th className={`${th} !text-left`}>Supplier</th><th className={`${th} !text-left`}>Invoice</th><th className={`${th} !text-left`}>Invoice date</th><th className={th}>Invoice amount</th>
              {!instalments && <><th className={`${th} !pr-9`}>Amount paid</th><th className={`${th} !text-left`}>Paid on</th></>}<th className={`${th} !text-center`}>Rate</th>{!instalments && <th className={th}>Paid in {cur}</th>}<th />
            </tr></thead>
            <tbody>
              {c.purchases.map(({ p, paidDeal }) => (
                <tr key={p.id} className="align-top">
                  <td className="px-2 py-1.5"><input className={`input ${CELL}`} aria-label="Supplier" value={p.supplier} onChange={e => setBuy(p.id, { supplier: e.target.value })} /></td>
                  <td className="px-2 py-1.5 w-[140px]"><input className={`input ${CELL}`} aria-label="Supplier invoice number" value={p.invoice || ''} onChange={e => setBuy(p.id, { invoice: e.target.value || undefined })} /></td>
                  <td className="px-2 py-1.5 w-[150px]"><input className={`input ${CELL}`} type="date" aria-label="Invoice date" value={p.date || ''} onChange={e => setBuy(p.id, { date: e.target.value || undefined })} /></td>
                  <td className="px-2 py-1.5 w-[200px]"><div className="flex gap-1.5"><Num label="Invoice amount" value={p.amount} onChange={v => setBuy(p.id, { amount: v })} /><CurSelect label="Invoice currency" value={p.currency} onChange={x => setBuy(p.id, { currency: x })} /></div></td>
                  {!instalments && <>
                    <td className="px-2 py-1.5 w-[150px]"><div className="flex items-center"><Num label="Amount paid" value={p.paid} onChange={v => setBuy(p.id, { paid: v })} /><U c={p.currency} /></div></td>
                    <td className="px-2 py-1.5 w-[150px]"><input className={`input ${CELL}`} type="date" aria-label="Paid on" value={p.paidDate || ''} onChange={e => setBuy(p.id, { paidDate: e.target.value || undefined })} /></td>
                  </>}
                  <td className="px-2 py-1.5 w-[90px]">{rateCell(p, r => setBuy(p.id, { rate: r }))}</td>
                  {!instalments && <td className="px-2 py-3 text-right">{money(paidDeal)}<U c={cur} /></td>}
                  <td className="px-1 py-2"><Remove label="Remove supplier invoice" onClick={() => updO({ purchases: o.purchases.filter(x => x.id !== p.id) })} /></td>
                </tr>
              ))}
              <tr className="border-t border-biz/60 font-semibold bg-nfi/10">
                <td className="px-2 py-2.5" colSpan={3}>Total</td>
                <td className={`${tot} pr-[86px]`}>{buyCur ? <>{money(sum(o.purchases, x => x.amount))}<U c={buyCur} /></> : <>{money(c.invoiced)}<U c={cur} /></>}</td>
                {instalments ? <td colSpan={2} /> : <>
                  <td className={tot}>{buyCur ? <>{money(sum(o.purchases, x => x.paid))}<U c={buyCur} /></> : ''}</td>
                  <td colSpan={2} />
                  <td className={`${tot} text-ink`}>{money(c.paid)}<U c={cur} /></td><td />
                </>}
              </tr>
            </tbody>
          </table>
        </div>
        <button type="button" className="btn btn-ghost btn-sm in-panel in-biz -ml-3 mt-1" onClick={() => { const l = o.purchases[o.purchases.length - 1]; updO({ purchases: [...o.purchases, { id: uid('op'), supplier: l?.supplier || '', currency: l?.currency || shipCur(cur), rate: l?.rate }] }); }}>{Icon.plus}Add supplier invoice</button>
        {!instalments && <button type="button" className="btn btn-ghost btn-sm in-panel in-biz mt-1" title="For paying in instalments instead of invoice by invoice" onClick={() => updO({ payments: [{ id: uid('oy'), date: today(), currency: o.purchases[0]?.currency || shipCur(cur), rate: o.purchases[0]?.rate }] })}>{Icon.plus}Pay in instalments</button>}
      </div>
      {instalments && (
        <div className="min-w-0">
          <h3 className="m-0 text-sm font-semibold">Supplier payments</h3>
          <div className="text-xs text-note mb-2">What was really paid, when it does not go invoice by invoice.</div>
          {c.payments.map(({ p }) => (
            <div key={p.id} className="py-1.5 flex items-center gap-1.5">
              <input className={`input !w-[140px] flex-none ${CELL}`} type="date" aria-label="Payment date" value={p.date || ''} onChange={e => setPay(p.id, { date: e.target.value || undefined })} />
              <Num label="Amount paid" className="flex-1 min-w-0" value={p.amount} onChange={v => setPay(p.id, { amount: v })} />
              <CurSelect label="Payment currency" value={p.currency} onChange={x => setPay(p.id, { currency: x })} />
              {p.currency !== cur && <Num label={`Rate ${p.currency} to ${cur}`} className="!w-[80px] flex-none" value={p.rate} placeholder="1.16" onChange={r => setPay(p.id, { rate: r })} />}
              <Remove label="Remove payment" onClick={() => updO({ payments: pays.filter(x => x.id !== p.id) })} />
            </div>
          ))}
          <div className="border-t border-biz/60 py-2.5 flex justify-between gap-3 text-[13px] font-semibold">
            <span>Total paid</span>
            <span className="tnum text-right pr-9 text-ink">{money(c.paid)}<U c={cur} /><div className="text-[12px] font-normal text-note">balance payable {money(c.invoiced - c.paid)} {cur}</div></span>
          </div>
          <button type="button" className="btn btn-ghost btn-sm in-panel in-biz -ml-3 mt-1" onClick={() => { const l = pays[pays.length - 1]; updO({ payments: [...pays, { id: uid('oy'), date: today(), currency: l.currency, rate: l.rate }] }); }}>{Icon.plus}Add payment</button>
        </div>
      )}
      </div>

      {/* Result */}
      <div className={`border-t border-biz/40 pt-4 grid grid-cols-2 gap-x-6 gap-y-4 items-end ${bySaving ? 'lg:grid-cols-5' : 'lg:grid-cols-4'}`}>
        {bySaving ? <>
          <div>
            <div className="kpi-label">Savings · previous prices − supplier cost{done ? '' : ' · expected'}</div>
            <div className="kpi-value kpi-md text-ink">{money(c.saving)}<U c={cur} /></div>
          </div>
          <div>
            <div className="kpi-label">Customer keeps · {partner} %</div>
            <div className="kpi-value kpi-md text-ink">{money(c.saving - c.earned)}<U c={cur} /></div>
          </div>
        </> : (
          <div>
            <div className="kpi-label">Margin{c.cost ? ` · ${((c.margin / c.cost) * 100).toFixed(1)} % on cost` : ''}{done ? '' : ' · expected'}</div>
            <div className="kpi-value kpi-md text-ink">{money(c.margin)}<U c={cur} /></div>
          </div>
        )}
        <div>
          <div className="kpi-label">After commission{byCost ? ' · margin − your commission' : bySaving ? ` · ${100 - partner - share} %` : ` · ${100 - share} %`}</div>
          <div className="kpi-value kpi-md text-ink">{money(c.earned - mine)}<U c={cur} /></div>
        </div>
        <label className="text-xs text-note flex flex-col gap-1">Correction (+/−)
          <span className="flex items-center"><Num label="Correction" className="!w-[130px]" value={d.adjust} placeholder="0.00" onChange={v => upd({ adjust: v })} /><U c={cur} /></span>
        </label>
        <div>
          <div className="kpi-label text-earn">Commission to you · {share} %{byCost ? ` of ${money(c.invoiced)}` : ''}</div>
          <div className="kpi-value kpi-md text-earn-strong">{money(mine)}<span className="kpi-unit text-earn/70">{cur}</span></div>
          <div className="kpi-sub text-earn/70">{done ? 'settled: in Earnings and the settlement' : 'open: counts once the order is settled'}</div>
        </div>
      </div>

      <div className="border-t border-biz/40 pt-4 flex flex-wrap justify-between gap-2">
        {!isNew ? <button type="button" className="btn btn-ghost in-panel !border-transparent !text-danger hover:bg-white/5" onClick={async () => { if (await ask(`Delete ${deal.title}?`)) { deleteItems('deals', [deal.id]); onClose(); } }}>Delete</button> : <span />}
        <div className="flex items-center gap-2">
          {dirty && <span className="text-xs text-note">Not saved yet</span>}
          <button type="button" className="btn btn-ghost in-panel in-biz" onClick={onClose}>{dirty ? 'Discard' : 'Close'}</button>
          <button type="button" className="btn btn-primary" disabled={!dirty} onClick={save}>Save</button>
        </div>
      </div>
    </div>
  );
}
