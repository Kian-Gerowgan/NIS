// A project subpage of the "shipments" kind: every deal is a shipment with its products, the domestic
// logistics costs and the supplier payments, as in the Excel OP list. The saving
// (previous landed cost − negotiated cost incl. logistics) is what Nexium earned; your share of it is your commission.
import { useState, type ReactNode } from 'react';
import { useStore } from '../store';
import { CURRENCIES, SHIP_CURS, type Currency, type Deal, type Project, type ProjectSection, type ShipCost, type ShipCur, type ShipLine, type ShipPayment, type Shipment } from '../types';
import { EARN_BOX, Icon, ask } from '../ui';
import { commission, convert, dealSplit, nexiumEarning, orderCalc, settleCur, shipCalc } from '../finance';
import { longDate, money, parseAmount, today, uid } from '../util';

const kg = (v: number) => Math.round(v).toLocaleString('en-US');
const perKg = (v: number) => v.toFixed(3);
const newLine = (): ShipLine => ({ id: uid('sl'), product: '', priceCur: 'USD', prevCur: 'USD' });
const emptyShipment = (): Shipment => ({ rates: {}, lines: [newLine()], costs: [], payments: [] });
export const CELL = '!h-8 !px-2 !text-[13px]';
/** The currency (or unit) after an amount, kept quiet. */
export const U = ({ c }: { c: string }) => <span className="ml-1 text-[12px] font-normal text-note">{c}</span>;

/** A number field that keeps what you type; hands on the parsed number. */
/** Amounts always show at least two decimals; more stay when you typed more. Whole numbers (kg, %) stay as they are. */
const numText = (v: number, whole?: boolean) => {
  const s = String(+v.toPrecision(8));
  if (whole || s.includes('e')) return s;
  return (s.split('.')[1] || '').length < 2 ? v.toFixed(2) : s;
};
export function Num({ value, onChange, className = '', label, placeholder, whole, unit }: { value?: number; onChange: (v: number | undefined) => void; className?: string; label: string; placeholder?: string; whole?: boolean; unit?: string }) {
  const [t, setT] = useState(value == null ? '' : numText(value, whole));
  const field = <input className={`input tnum text-right ${CELL} ${className}`} inputMode="decimal" aria-label={label} placeholder={placeholder} value={t}
    onBlur={() => { const v = parseAmount(t); if (v != null) setT(numText(v, whole)); }}
    onChange={e => { setT(e.target.value); const v = parseAmount(e.target.value); onChange(v == null ? undefined : v); }} />;
  return unit ? <div className="flex items-center">{field}<span className="flex-none w-8 pl-1 text-[12px] text-note">{unit}</span></div> : field;
}
export function CurSelect({ value, onChange, label }: { value: ShipCur; onChange: (c: ShipCur) => void; label: string }) {
  return <select className="input !h-8 !w-[78px] flex-none !pl-2 !pr-6 !text-xs" aria-label={label} value={value} onChange={e => onChange(e.target.value as ShipCur)}>{SHIP_CURS.map(c => <option key={c}>{c}</option>)}</select>;
}
export const Remove = ({ onClick, label }: { onClick: () => void; label: string }) => (
  <button type="button" aria-label={label} title="Remove" onClick={onClick} className="w-7 h-7 flex-none rounded-md flex items-center justify-center text-muted hover:text-danger hover:bg-sel [&_svg]:w-4 [&_svg]:h-4">{Icon.close}</button>
);
export const Cell = ({ k, children, className = '' }: { k: string; children: ReactNode; className?: string }) => (
  <div className={`min-w-0 ${className}`}><div className="text-[12px] text-note">{k}</div><div className="tnum whitespace-nowrap truncate">{children}</div></div>
);

export function StatusTag({ d, done = 'Booked' }: { d: Deal; done?: string }) {
  const s = dealSplit(d);
  const state = s.booked && s.open ? 'part' : s.booked || (!d.shipment && d.status === 'booked') ? 'booked' : 'open';
  return <span className={`text-xs font-semibold px-2 py-1 rounded-md whitespace-nowrap ${state === 'booked' ? 'bg-earn/15 text-earn-strong' : 'border border-dashed border-earn/50 text-earn'}`}>{state === 'booked' ? done : state === 'part' ? 'Partly booked' : 'Open'}</span>;
}

export function ShipmentsSection({ project, section }: { project: Project; section: ProjectSection }) {
  const { data } = useStore();
  const deals = (data.deals || []).filter(d => d.projectId === project.id && d.sectionId === section.id).sort((a, b) => (a.date < b.date ? 1 : -1));
  const [openId, setOpenId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Deal | null>(null);
  const add = () => {
    const last = deals[0];
    const n = Math.max(0, ...deals.map(d => Number(/#\s*(\d+)/.exec(d.title)?.[1] || 0))) + 1;
    const d: Deal = { id: uid('deal'), projectId: project.id, sectionId: section.id, title: `Shipment #${n}`, date: today(), currency: last?.currency || 'USD', method: 'savings', share: last?.share ?? 50, status: 'open', shipment: emptyShipment() };
    setDraft(d); setOpenId(d.id);
  };
  const list = draft ? [draft, ...deals] : deals;
  return (
    <div className="flex flex-col gap-3">
      <SavingsSummary deals={deals} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-[13px] text-note">Saving = (previous landed cost − your price incl. logistics) × quantity. Invoiced products count as booked in Earnings and in the settlement.</span>
        <button type="button" className="btn btn-ghost btn-sm ml-auto" onClick={add} disabled={!!draft}>{Icon.plus}Add shipment</button>
      </div>
      {list.length === 0 && <div className="bg-card border border-line rounded-xl px-4 py-6 text-[13px] text-muted">No shipments here yet.</div>}
      {list.map(d => {
        const c = shipCalc(d);
        const mine = commission(d);
        const saving = d.shipment ? c.saving : (d.a || 0) - (d.b || 0);
        const open = openId === d.id;
        return (
          <section key={d.id} className="flex flex-col gap-2">
            <button type="button" aria-expanded={open} onClick={() => setOpenId(open ? null : d.id)}
              className="bg-card border border-line rounded-xl w-full text-left px-4 py-3 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-[1.5fr_repeat(5,1fr)_auto] items-center gap-x-4 gap-y-2 text-[13px] hover:bg-sel/40">
              <div className="min-w-0 col-span-2 sm:col-span-4 lg:col-span-1"><div className="font-semibold text-[15px] truncate">{d.title || 'New shipment'}</div><div className="text-xs text-note truncate">{longDate(d.date)}{d.invoices ? ` · ${d.invoices}` : ''}</div></div>
              <Cell k="Quantity">{d.shipment ? `${kg(c.qty)} kg` : '—'}</Cell>
              <Cell k="Order value">{d.shipment ? <>{money(c.value)}<U c={d.currency} /></> : '—'}</Cell>
              <Cell k="Saving" className="text-biz-strong">{money(saving)}<U c={d.currency} /></Cell>
              <Cell k="After commission">{money(saving - mine)}<U c={d.currency} /></Cell>
              <Cell k="Commission to you" className="text-earn-strong font-bold">{money(mine)} <span className="text-xs font-normal text-note">{d.currency}</span></Cell>
              <div className="flex items-center gap-2 justify-self-end"><StatusTag d={d} /><span className="text-muted" aria-hidden="true">{open ? '▾' : '▸'}</span></div>
            </button>
            {open && <ShipmentForm key={d.id} deal={d} isNew={draft?.id === d.id} onClose={() => { setOpenId(null); setDraft(null); }} onSaved={() => setDraft(null)} />}
          </section>
        );
      })}
    </div>
  );
}

function ShipmentForm({ deal, isNew, onClose, onSaved }: { deal: Deal; isNew: boolean; onClose: () => void; onSaved: () => void }) {
  const { saveItem, deleteItems } = useStore();
  const [d, setD] = useState<Deal>(deal);
  const [dirty, setDirty] = useState(isNew);
  const upd = (p: Partial<Deal>) => { setD(x => ({ ...x, ...p })); setDirty(true); };

  if (!d.shipment) {
    return (
      <div className="ship glass glass-biz border rounded-xl px-4 py-4 flex flex-wrap items-center justify-between gap-3 text-[13px]">
        <span className="text-note">This deal has only its totals, no products yet.</span>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => upd({ shipment: emptyShipment(), total: undefined })}>Add products and costs</button>
      </div>
    );
  }
  const sh = d.shipment;
  const updSh = (p: Partial<Shipment>) => upd({ shipment: { ...sh, ...p } });
  const setLine = (id: string, p: Partial<ShipLine>) => updSh({ lines: sh.lines.map(l => (l.id === id ? { ...l, ...p } : l)) });
  const setCost = (id: string, p: Partial<ShipCost>) => updSh({ costs: sh.costs.map(c => (c.id === id ? { ...c, ...p } : c)) });
  const setPay = (id: string, p: Partial<ShipPayment>) => updSh({ payments: sh.payments.map(x => (x.id === id ? { ...x, ...p } : x)) });
  const c = shipCalc(d);
  const mine = commission(d);
  const split = dealSplit(d);
  const share = d.share ?? 100;
  const cur = d.currency;
  const rateCurs = SHIP_CURS.filter(x => x !== cur && (x === 'CNY' || x === 'RUB' || sh.rates[x] != null || c.missingRates.includes(x)));
  const conv = (v: number | undefined, from: ShipCur) => (from !== cur && v != null ? <div className="text-[12px] text-note text-right pr-[86px]">{perKg(v * c.rate(from))} {cur}</div> : null);
  const save = () => {
    const allBooked = sh.lines.length > 0 && sh.lines.every(l => l.booked);
    saveItem('deals', { ...d, title: d.title.trim() || 'Shipment', method: 'savings', a: undefined, b: undefined, status: allBooked ? 'booked' : 'open' });
    setDirty(false); onSaved();
  };
  const th = 'px-2 py-2 font-medium text-right whitespace-nowrap';
  const costTotal = sh.costs.reduce((t, x) => t + (x.amount || 0) * c.rate(x.currency), 0);

  return (
    <div className="ship glass glass-biz border rounded-xl p-4 sm:p-5 flex flex-col gap-5">
      {/* Shipment */}
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3">
        <label className="label">Shipment<input className="input" value={d.title} onChange={e => upd({ title: e.target.value })} /></label>
        <label className="label">Date<input className="input" type="date" value={d.date} onChange={e => upd({ date: e.target.value })} /></label>
        <label className="label">Currency<select className="input" value={cur} onChange={e => upd({ currency: e.target.value as Currency })}>{CURRENCIES.map(x => <option key={x}>{x}</option>)}</select></label>
        <label className="label">Your share %<Num whole label="Your share in percent" className="!text-left" value={d.share} onChange={v => upd({ share: v })} /></label>
        <label className="label col-span-2">Nexium invoices<input className="input" value={d.invoices || ''} onChange={e => upd({ invoices: e.target.value || undefined })} placeholder="Invoice numbers" /></label>
        <label className="label col-span-2 md:col-span-4 xl:col-span-6">Note<input className="input" value={d.note || ''} onChange={e => upd({ note: e.target.value || undefined })} /></label>
      </div>

      {/* Exchange rates */}
      <div className="border-t border-biz/40 pt-4">
        <h3 className="m-0 mb-2 text-sm font-semibold">Exchange rates</h3>
        <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-3">
          <label className="label">Rates as of<input className="input" type="date" value={sh.ratesDate || ''} onChange={e => updSh({ ratesDate: e.target.value || undefined })} /></label>
          {rateCurs.map(x => (
            <label key={x} className="label">1 {x} in {cur}<Num label={`Rate ${x} to ${cur}`} className="!text-left" value={sh.rates[x]} placeholder={x === 'CNY' ? '0.1465' : x === 'RUB' ? '0.0118' : ''} onChange={v => updSh({ rates: { ...sh.rates, [x]: v } })} /></label>
          ))}
        </div>
        {c.missingRates.length > 0 && <div className="text-[13px] text-danger mt-2">Rate missing for {c.missingRates.join(', ')}: amounts in {c.missingRates.length === 1 ? 'that currency' : 'those currencies'} count as 0 until you enter it.</div>}
      </div>

      {/* Products */}
      <div className="border-t border-biz/40 pt-4">
        <h3 className="m-0 mb-2 text-sm font-semibold">Products</h3>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1260px] border-collapse text-[13px] tnum">
            <thead><tr className="text-xs text-note">
              <th className={`${th} !text-left`}>Product</th><th className={`${th} !text-left`}>Supplier</th><th className={th}>Quantity kg</th>
              <th className={th}>CIF price / kg</th><th className={`${th} !pr-9`} title="Empty: taken from the logistics costs below">Logistics / kg</th><th className={th}>Total cost / kg</th>
              <th className={th}>Previous landed / kg</th><th className={th}>Saving / kg</th><th className={th}>Order value</th><th className={th}>Saving</th>
              <th className={`${th} !text-center`} title="Invoiced: counts as booked">Invoiced</th><th />
            </tr></thead>
            <tbody>
              {c.lines.map(({ line: l, ...v }) => (
                <tr key={l.id} className="align-top">
                  <td className="px-2 py-1.5 w-[170px]"><input className={`input ${CELL}`} aria-label="Product" value={l.product} onChange={e => setLine(l.id, { product: e.target.value })} placeholder="Product name" /></td>
                  <td className="px-2 py-1.5 w-[140px]"><input className={`input ${CELL}`} aria-label="Supplier" value={l.supplier || ''} onChange={e => setLine(l.id, { supplier: e.target.value || undefined })} /></td>
                  <td className="px-2 py-1.5 w-[100px]"><Num whole label="Quantity in kg" value={l.qty} onChange={q => setLine(l.id, { qty: q })} /></td>
                  <td className="px-2 py-1.5 w-[170px]"><div className="flex gap-1.5"><Num label="CIF price per kg" value={l.price} onChange={p => setLine(l.id, { price: p })} /><CurSelect label="CIF price currency" value={l.priceCur} onChange={x => setLine(l.id, { priceCur: x })} /></div>{conv(l.price, l.priceCur)}</td>
                  <td className="px-2 py-1.5 w-[124px]"><div className="flex items-center"><Num label="Logistics per kg, typed in" value={l.logistics} placeholder={perKg(v.logistics)} onChange={x => setLine(l.id, { logistics: x })} /><U c={cur} /></div></td>
                  <td className="px-2 py-3 text-right">{perKg(v.cost)}<U c={cur} /></td>
                  <td className="px-2 py-1.5 w-[170px]"><div className="flex gap-1.5"><Num label="Previous landed cost per kg" value={l.prev} onChange={p => setLine(l.id, { prev: p })} /><CurSelect label="Previous landed cost currency" value={l.prevCur} onChange={x => setLine(l.id, { prevCur: x })} /></div>{conv(l.prev, l.prevCur)}</td>
                  <td className={`px-2 py-3 text-right ${v.savingKg < 0 ? 'text-danger' : ''}`}>{perKg(v.savingKg)}<U c={cur} /></td>
                  <td className="px-2 py-3 text-right">{money(v.value)}<U c={cur} /></td>
                  <td className={`px-2 py-3 text-right font-semibold ${v.saving < 0 ? 'text-danger' : 'text-ink'}`}>{money(v.saving)}<U c={cur} /></td>
                  <td className="px-2 py-3 text-center"><input type="checkbox" className="w-4 h-4 accent-current" aria-label={`${l.product || 'Product'} invoiced`} checked={!!l.booked} onChange={e => setLine(l.id, { booked: e.target.checked || undefined })} /></td>
                  <td className="px-1 py-2"><Remove label={`Remove ${l.product || 'product'}`} onClick={() => updSh({ lines: sh.lines.filter(x => x.id !== l.id), costs: sh.costs.map(x => ({ ...x, lineIds: x.lineIds?.filter(i => i !== l.id) })) })} /></td>
                </tr>
              ))}
              <tr className="border-t border-biz/60 font-semibold bg-nfi/10">
                <td className="px-2 py-2.5" colSpan={2}>Total</td>
                <td className="px-2 py-2.5 text-right pr-4">{kg(c.qty)}<U c="kg" /></td><td colSpan={5} />
                <td className="px-2 py-2.5 text-right">{money(c.value)}<U c={cur} /></td><td className="px-2 py-2.5 text-right text-ink">{money(c.saving)}<U c={cur} /></td><td colSpan={2} />
              </tr>
            </tbody>
          </table>
        </div>
        <button type="button" className="btn btn-ghost btn-sm in-panel in-biz -ml-3 mt-1" onClick={() => updSh({ lines: [...sh.lines, { ...newLine(), supplier: sh.lines[sh.lines.length - 1]?.supplier }] })}>{Icon.plus}Add product</button>
      </div>

      <div className="border-t border-biz/40 pt-4 grid grid-cols-1 xl:grid-cols-2 gap-x-8 gap-y-6">
        {/* Domestic logistics costs */}
        <div>
          <h3 className="m-0 text-sm font-semibold">Domestic logistics costs</h3>
          <div className="text-xs text-note mb-2">Customs, broker, rail, truck, forwarding, extra costs. Each is spread per kg over the products it applies to.</div>
          <div className="flex flex-col">
            {c.costs.map(({ cost: x, kg: divKg, perKg: pk, perKgDeal }) => (
              <div key={x.id} className="py-2 flex flex-col gap-1.5">
                <div className="flex items-center gap-1.5">
                  <input className={`input flex-1 min-w-0 ${CELL}`} aria-label="Cost" value={x.label} onChange={e => setCost(x.id, { label: e.target.value })} placeholder="Rail and truck" />
                  <Num label="Amount" className="!w-[110px] flex-none" value={x.amount} onChange={a => setCost(x.id, { amount: a })} />
                  <CurSelect label="Cost currency" value={x.currency} onChange={cc => setCost(x.id, { currency: cc })} />
                  <span className="text-xs text-note flex-none">÷ kg</span>
                  <Num whole label="Kilograms to divide by" className="!w-[84px] flex-none" value={x.perKg} placeholder={divKg ? kg(divKg) : ''} onChange={q => setCost(x.id, { perKg: q })} />
                  <Remove label={`Remove ${x.label || 'cost'}`} onClick={() => updSh({ costs: sh.costs.filter(y => y.id !== x.id) })} />
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="text-note">Applies to</span>
                  <button type="button" aria-pressed={!x.lineIds?.length} onClick={() => setCost(x.id, { lineIds: undefined })} className={`h-6 px-2 rounded-md border ${!x.lineIds?.length ? 'border-biz bg-biz/30 text-ink' : 'border-biz/30 text-note hover:text-ink'}`}>All</button>
                  {sh.lines.map(l => {
                    const on = !!x.lineIds?.includes(l.id);
                    return <button key={l.id} type="button" aria-pressed={on} onClick={() => { const ids = on ? (x.lineIds || []).filter(i => i !== l.id) : [...(x.lineIds || []), l.id]; setCost(x.id, { lineIds: ids.length ? ids : undefined }); }}
                      className={`h-6 px-2 rounded-md border max-w-[160px] truncate ${on ? 'border-biz bg-biz/30 text-ink' : 'border-biz/30 text-note hover:text-ink'}`}>{l.product || 'Product'}</button>;
                  })}
                  <span className="ml-auto text-note tnum whitespace-nowrap">{pk.toFixed(2)} {x.currency} / kg{x.currency !== cur ? ` = ${perKg(perKgDeal)} ${cur}` : ''}</span>
                </div>
              </div>
            ))}
            {sh.costs.length > 0 && <TotalRow label="Total costs" items={sh.costs} inDeal={costTotal} cur={cur}
              extra={c.qty ? `${sh.costs.some(x => x.lineIds?.length || x.perKg) ? 'on average ' : ''}${perKg(costTotal / c.qty)} ${cur} / kg` : undefined} />}
          </div>
          <button type="button" className="btn btn-ghost btn-sm in-panel in-biz -ml-3 mt-1" onClick={() => updSh({ costs: [...sh.costs, { id: uid('sc'), label: '', currency: sh.costs[sh.costs.length - 1]?.currency || 'RUB' }] })}>{Icon.plus}Add cost</button>
        </div>

        {/* Supplier payments */}
        <div>
          <h3 className="m-0 text-sm font-semibold">Supplier payments</h3>
          <div className="text-xs text-note mb-2">What Nexium paid the suppliers: advance and balance.</div>
          <div className="flex flex-col">
            {sh.payments.map(p => (
              <div key={p.id} className="py-1.5 flex items-center gap-1.5">
                <input className={`input !w-[140px] flex-none ${CELL}`} type="date" aria-label="Payment date" value={p.date} onChange={e => setPay(p.id, { date: e.target.value })} />
                <input className={`input flex-1 min-w-0 ${CELL}`} aria-label="Supplier and part" value={p.label} onChange={e => setPay(p.id, { label: e.target.value })} placeholder="Supplier · 50 % advance" />
                <Num label="Amount paid" className="!w-[120px] flex-none" value={p.amount} onChange={a => setPay(p.id, { amount: a })} />
                <CurSelect label="Payment currency" value={p.currency} onChange={cc => setPay(p.id, { currency: cc })} />
                <Remove label="Remove payment" onClick={() => updSh({ payments: sh.payments.filter(y => y.id !== p.id) })} />
              </div>
            ))}
            {sh.payments.length > 0 && <TotalRow label="Total paid" items={sh.payments} inDeal={c.paid} cur={cur} />}
          </div>
          <button type="button" className="btn btn-ghost btn-sm in-panel in-biz -ml-3 mt-1" onClick={() => updSh({ payments: [...sh.payments, { id: uid('sp'), date: today(), label: '', currency: (cur === 'GBP' ? 'USD' : cur) as ShipCur }] })}>{Icon.plus}Add payment</button>
        </div>
      </div>

      {/* Result */}
      <div className="border-t border-biz/40 pt-4 grid grid-cols-2 lg:grid-cols-4 gap-x-6 gap-y-4 items-end">
        <div>
          <div className="text-xs text-note">Saving in total{c.value ? ` · ${((c.saving / c.value) * 100).toFixed(1)} % of order value` : ''}</div>
          <div className="text-lg font-bold tnum mt-0.5 text-ink">{money(c.saving)}<U c={cur} /></div>
        </div>
        <div>
          <div className="text-xs text-note">After commission · {100 - share} %</div>
          <div className="text-lg font-bold tnum mt-0.5 text-ink">{money(c.saving - mine)}<U c={cur} /></div>
        </div>
        <label className="text-xs text-note flex flex-col gap-1">Correction (+/−)
          <span className="flex items-center"><Num label="Correction" className="!w-[130px]" value={d.adjust} placeholder="0.00" onChange={v => upd({ adjust: v })} /><U c={cur} /></span>
        </label>
        <div>
          <div className="text-xs text-earn">Commission to you · {share} %</div>
          <div className="text-lg font-bold tnum mt-0.5 text-earn-strong">{money(mine)}<span className="ml-1 text-[12px] font-normal text-earn/70">{cur}</span></div>
          <div className="text-[12px] text-earn/70 tnum">{split.booked && split.open ? `booked ${money(split.booked)} · open ${money(split.open)}` : split.booked ? 'booked: in Earnings and the settlement' : 'open: counts once the products are invoiced'}</div>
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

/** Sum of a list of amounts: in their own currency when they all share one, and in the deal currency. */
export function TotalRow({ label, items, inDeal, cur, extra }: { label: string; items: { amount?: number; currency: ShipCur }[]; inDeal: number; cur: string; extra?: string }) {
  const curs = [...new Set(items.map(i => i.currency))];
  const own = curs.length === 1 && curs[0] !== cur ? items.reduce((t, i) => t + (i.amount || 0), 0) : null;
  return (
    <div className="border-t border-biz/60 py-2.5 flex justify-between gap-3 text-[13px] font-semibold">
      <span>{label}</span>
      <span className="tnum text-right pr-9">
        {own != null ? <>{money(own)}<U c={curs[0]} /><div className="text-[12px] font-normal text-note">= {money(inDeal)} {cur}</div></> : <>{money(inDeal)}<U c={cur} /></>}
        {extra && <div className="text-[12px] font-normal text-note">{extra}</div>}
      </span>
    </div>
  );
}

/** Savings / earnings of a set of deals: your part (private), what Nexium keeps and the total, each not settled and settled. */
export function SavingsSummary({ deals, noun = 'savings / earnings', partner }: { deals: Deal[]; noun?: string; /** The customer's name, when the customer keeps a share of the savings. */ partner?: string }) {
  const { data } = useStore();
  const sc = settleCur(data);
  const sums = deals.reduce((t, d) => {
    const sp = dealSplit(d);
    const cv = (v: number) => convert(v, d.currency, sc, data.settings.rates);
    // The customer's own share of the savings (orders on a savings basis).
    const oc = d.order?.basis === 'saving' ? orderCalc(d) : null;
    const theirs = oc ? cv(oc.saving - oc.earned) : 0;
    const done = d.status === 'booked';
    return { totalDone: t.totalDone + cv(sp.nexium), totalOpen: t.totalOpen + cv(nexiumEarning(d) - sp.nexium), mineDone: t.mineDone + cv(sp.booked), mineOpen: t.mineOpen + cv(sp.open), theirsDone: t.theirsDone + (done ? theirs : 0), theirsOpen: t.theirsOpen + (done ? 0 : theirs) };
  }, { totalDone: 0, totalOpen: 0, mineDone: 0, mineOpen: 0, theirsDone: 0, theirsOpen: 0 });
  // Percentages are shown when every savings order uses the same split.
  const split = deals.filter(d => d.order?.basis === 'saving').map(d => `${d.share ?? 100}/${d.order?.partnerShare || 0}`);
  const same = partner && split.length > 0 && split.every(x => x === split[0]) ? split[0].split('/').map(Number) : null;
  const withPartner = !!partner && split.length > 0;
  const rowsOf = [
    ...(withPartner ? [{ k: partner!, p: same ? same[1] : null, open: sums.theirsOpen, done: sums.theirsDone, tone: '' }] : []),
    { k: 'After commission', p: same ? 100 - same[0] - same[1] : null, open: sums.totalOpen - sums.mineOpen, done: sums.totalDone - sums.mineDone, tone: '', note: 'stays with Nexium' },
    { k: 'Commission to you', p: same ? same[0] : null, open: sums.mineOpen, done: sums.mineDone, tone: 'text-earn-strong' },
  ];
  const cell = (v: number) => <>{money(v)}<U c={sc} /></>;

  return (
    <section className="bg-card border border-line rounded-xl overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[460px] border-collapse text-[13px] tnum">
          <thead><tr className="text-xs text-muted">
            <th className="px-4 py-2.5 text-left text-base font-bold text-ink">{withPartner ? 'How the saving is shared' : 'Gross profit and commission'}</th>
            {same && <th className="px-4 py-2 text-right font-semibold">Share</th>}
            <th className="px-4 py-2 text-right font-semibold">Settled</th>
            <th className="px-4 py-2 text-right font-semibold">Not settled</th>
          </tr></thead>
          <tbody>
            {rowsOf.map(x => (
              <tr key={x.k} className="border-t border-line2">
                <td className={`px-4 py-2.5 font-semibold ${x.tone}`}>{x.k}{x.note && <span className="ml-2 font-normal text-note">{x.note}</span>}</td>
                {same && <td className="px-4 py-2.5 text-right text-note">{x.p} %</td>}
                <td className={`px-4 py-2.5 text-right font-semibold ${x.tone}`}>{cell(x.done)}</td>
                <td className="px-4 py-2.5 text-right text-note">{cell(x.open)}</td>
              </tr>
            ))}
            <tr className="border-t-2 border-line font-bold bg-nfi/10">
              <td className="px-4 py-3">{withPartner ? 'Total saving' : 'Gross profit'}</td>
              {same && <td className="px-4 py-3 text-right text-note font-normal">100 %</td>}
              <td className="px-4 py-3 text-right">{cell(sums.totalDone + sums.theirsDone)}</td>
              <td className="px-4 py-3 text-right text-note font-normal">{cell(sums.totalOpen + sums.theirsOpen)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}
