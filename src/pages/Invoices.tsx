import { Fragment, useEffect, useRef, useState } from 'react';
import { useStore } from '../store';
import { CURRENCIES } from '../types';
import type { Currency, InvoicePayment, InvoiceRecord } from '../types';
import { Empty, Icon, ask } from '../ui';
import { convert, settleCur } from '../finance';
import { money, parseAmount, today, uid } from '../util';
import { driveFileUrl } from './InvoiceFetchPanel';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const day = (iso?: string) => (iso ? `${iso.slice(8, 10)} ${MONTHS[+iso.slice(5, 7) - 1]} ${iso.slice(2, 4)}` : '—');
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

type Status = 'paid' | 'part' | 'open' | 'overpaid' | 'refund' | 'cancelled' | 'proforma';

export const invoicePaid = (i: InvoiceRecord) => (i.payments && i.payments.length ? sum(i.payments.map(p => p.amount)) : i.paid || 0);
/** A gap this small is what the banks kept, not an unpaid rest. */
const small = (i: InvoiceRecord) => Math.max(Math.abs(i.gross) * 0.02, 50);
export function invoiceStatus(i: InvoiceRecord): Status {
  if (i.cancelled) return 'cancelled';
  if (i.proforma) return 'proforma';
  if (i.gross < 0) return 'refund';
  const paid = invoicePaid(i), gap = i.gross - paid;
  if (!paid) return 'open';
  if (gap > small(i)) return 'part';
  if (-gap > small(i)) return 'overpaid';
  return 'paid';
}
/** What is still to come in or to pay. */
const openRest = (i: InvoiceRecord) => { const s = invoiceStatus(i); return s === 'open' || s === 'part' ? i.gross - invoicePaid(i) : 0; };
/** What the banks kept on a settled invoice: paid less (debitor) or paid more (creditor) than the invoice. */
const feeOf = (i: InvoiceRecord) => {
  const s = invoiceStatus(i);
  if (s !== 'paid' && s !== 'refund') return 0;
  const gap = i.gross - invoicePaid(i);
  return Math.abs(gap) > small(i) ? 0 : Math.max(0, i.side === 'debitor' ? gap : -gap);
};
const lastPaid = (i: InvoiceRecord) => [i.paidDate, ...(i.payments || []).map(p => p.date)].filter(Boolean).sort().pop() as string | undefined;

const PILL: Record<Status, string> = {
  paid: 'bg-earn/15 text-earn-strong', part: 'bg-warn/15 text-warn', open: 'bg-warn/15 text-warn',
  overpaid: 'bg-[rgb(214_158_46/.15)] text-[rgb(226_184_102)]', refund: 'bg-white/10 text-soft', cancelled: 'bg-white/5 text-note', proforma: 'bg-white/5 text-note',
};
const TH = 'px-3 py-2.5 font-semibold whitespace-nowrap';
const TD = 'px-3 py-2 border-t border-line2 whitespace-nowrap';

export function Invoices() {
  const { data, saveItem, deleteItems } = useStore();
  // The column headings stay below the page bar while the list scrolls. The table sits in a box that scrolls
  // sideways, where its own heading row cannot stick to the page. So a copy of the heading row lies on top of it,
  // outside that box, and sticks there by plain CSS (no movement by script while scrolling, so nothing wobbles).
  // It takes its column widths from the real table and follows only the sideways scrolling.
  // Size of the list, for windows that are not wide enough: remembered on this device.
  const [zoom, setZoomState] = useState(() => { const v = Number(localStorage.getItem('nl:inv-zoom')); return v >= 0.5 && v <= 1 ? v : 1; });
  const setZoom = (v: number) => { const z = Math.max(0.5, Math.min(1, Math.round(v * 100) / 100)); setZoomState(z); try { localStorage.setItem('nl:inv-zoom', String(z)); } catch { /* private mode */ } };
  // Shrinks the list just enough that every column, the bin included, is on the page.
  const fit = () => {
    const table = headRef.current?.closest('table'), box = table?.parentElement;
    if (!table || !box) return;
    setZoom(table.offsetWidth > box.clientWidth ? Math.floor((zoom * box.clientWidth / table.offsetWidth) * 100) / 100 : zoom);
  };
  const barRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLTableSectionElement>(null);
  const copyRef = useRef<HTMLTableElement>(null);
  const [m, setM] = useState<{ bar: number; head: number; table: number; cols: number[] }>({ bar: 0, head: 0, table: 0, cols: [] });
  useEffect(() => {
    const head = headRef.current, table = head?.closest('table'), box = table?.parentElement;
    if (!head || !table || !box) return;
    // How much the browser really scales the list (1 when it does not support zooming a part of the page).
    const scale = table.offsetWidth ? table.getBoundingClientRect().width / table.offsetWidth : 1;
    const measure = () => {
      const next = { bar: Math.round(barRef.current?.offsetHeight ?? 0), head: head.offsetHeight, table: table.offsetWidth, cols: [...head.querySelectorAll('th')].map(th => th.getBoundingClientRect().width / scale) };
      setM(p => (JSON.stringify(p) === JSON.stringify(next) ? p : next));
    };
    const side = () => { if (copyRef.current) copyRef.current.style.transform = `translateX(${-box.scrollLeft}px)`; };
    measure(); side();
    const ro = new ResizeObserver(measure);
    ro.observe(table); if (barRef.current) ro.observe(barRef.current);
    box.addEventListener('scroll', side, { passive: true });
    return () => { ro.disconnect(); box.removeEventListener('scroll', side); };
  });
  const all = data.invoiceBook || [];
  const cur = settleCur(data);
  const [side, setSide] = useState<'debitor' | 'creditor' | 'all'>('debitor');
  const years = [...new Set(all.map(i => i.date.slice(0, 4)))].sort();
  const [year, setYear] = useState<string>(() => (years.includes(today().slice(0, 4)) ? today().slice(0, 4) : 'all'));
  const [party, setParty] = useState('');
  const [q, setQ] = useState('');
  const [openOnly, setOpenOnly] = useState(false);
  const [draft, setDraft] = useState<InvoiceRecord | null>(null);

  const ofSide = all.filter(i => (side === 'all' || i.side === side) && (year === 'all' || i.date.startsWith(year)));
  const parties = [...new Set(ofSide.map(i => i.party))].sort((a, b) => a.localeCompare(b));
  const needle = q.trim().toLowerCase();
  const rows = ofSide
    .filter(i => !party || i.party === party)
    .filter(i => !needle || `${i.party} ${i.number} ${i.comment || ''} ${i.country || ''}`.toLowerCase().includes(needle))
    .filter(i => !openOnly || ['open', 'part'].includes(invoiceStatus(i)))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.number < b.number ? 1 : -1));

  const usd = (v: number, c: Currency) => convert(v, c, cur, data.settings.rates);
  const live = rows.filter(i => !i.cancelled && !i.proforma);
  const totals = (xs: InvoiceRecord[]) => ({
    count: xs.length,
    invoiced: sum(xs.map(i => usd(i.gross, i.currency))),
    paid: sum(xs.map(i => usd(invoicePaid(i), i.currency))),
    open: sum(xs.map(i => usd(openRest(i), i.currency))),
    openCount: xs.filter(i => openRest(i) > 0).length,
    fees: sum(xs.map(i => usd(feeOf(i), i.currency))),
  });
  const t = totals(live), tOut = totals(live.filter(i => i.side === 'debitor')), tIn = totals(live.filter(i => i.side === 'creditor'));
  const isAll = side === 'all';
  // The same total split by the currency the invoices are in, each in its own currency, with the rate it is converted at.
  const byCur = [...new Set(live.map(i => i.currency))].sort().map(c => {
    const xs = live.filter(i => i.currency === c);
    return { c, count: xs.length, invoiced: sum(xs.map(i => i.gross)), paid: sum(xs.map(i => invoicePaid(i))), open: sum(xs.map(i => openRest(i))), rate: c === cur ? null : convert(1, cur, c, data.settings.rates) };
  });
  const showCur = byCur.some(x => x.c !== cur);
  const isDeb = side === 'debitor';
  const editor = draft && (
    <Editor i={draft} set={setDraft} isNew={!all.some(x => x.id === draft.id)} onCancel={() => setDraft(null)}
      onSave={() => { saveItem('invoiceBook', { ...draft, party: draft.party.trim(), number: draft.number.trim() }); setDraft(null); }}
      onDelete={async () => { if (await ask(`Delete invoice ${draft.number || ''}?`)) { deleteItems('invoiceBook', [draft.id]); setDraft(null); } }} />
  );
  // The bin at the end of a line: asks once, names the invoice, then deletes it.
  const remove = async (i: InvoiceRecord) => {
    if (!(await ask(`Delete invoice ${i.number || 'without number'} · ${i.party} · ${money(i.gross)} ${i.currency}?`))) return;
    deleteItems('invoiceBook', [i.id]);
    if (draft?.id === i.id) setDraft(null);
  };
  const headRow = (
    <tr className="text-xs text-note text-right">
                  <th className={`${TH} text-left`}>{isAll ? 'Customer / supplier' : isDeb ? 'Customer' : 'Supplier'}</th><th className={`${TH} text-left w-[1%] !pr-8`}>Invoice</th><th className={`${TH} text-left w-[1%] !pr-8`}><span className="relative right-8">Invoice date</span></th><th className={`${TH} text-left w-[1%]`}><span className="relative right-5">{isAll ? 'Received / paid on' : isDeb ? 'Received on' : 'Transferred on'}</span></th>
                  <th className={TH}><span className="relative right-3">Amount</span></th><th className={TH}><span className="relative right-2">{isAll ? 'Received / paid' : isDeb ? 'Received' : 'Paid'}</span></th><th className={TH}>Difference</th><th className={TH}>Status</th><th className={`${TH} w-[1%]`}><span className="sr-only">Delete</span></th>
                </tr>
  );
  const inList = !!draft && rows.some(r => r.id === draft.id);
  const add = () => setDraft({ id: uid('inv'), side: isAll ? 'debitor' : side, party: party || '', date: today(), number: '', currency: 'USD', gross: 0 });
  const seg = (on: boolean) => `h-8 px-3 rounded-md text-[13px] font-semibold ${on ? 'bg-white/10 text-ink' : 'text-muted'}`;
  // One figure with its label above and a line of context below. 'warn' marks money that is still outstanding.
  const tile = (k: string, v: number, sub?: string, warn = false) => (
    <div className="kpi">
      <div className="kpi-label">{k}</div>
      <div className={`kpi-value ${warn ? 'text-warn' : ''}`}>{money(v)}<span className="kpi-unit">{cur}</span></div>
      {sub && <div className="kpi-sub">{sub}</div>}
    </div>
  );
  const nInv = (n: number, open = false) => `${n} ${open ? 'open ' : ''}${n === 1 ? 'invoice' : 'invoices'}`;
  // Share of the invoiced total that has been settled, shown in the payments tile.
  const share = t.invoiced > 0.005 ? Math.max(0, Math.min(100, (t.paid / t.invoiced) * 100)) : null;
  const pct = share === null ? '' : `${share.toFixed(1)}%`;

  return (
    <div className="flex flex-col gap-7">
      {/* Stays below the top bar while the list scrolls, so side, year and customer can be changed from anywhere. */}
      <div ref={barRef} className="flex flex-wrap items-end justify-between gap-3 md:sticky md:top-[calc(2.75rem+var(--pv,0px))] md:z-20 md:bg-bg md:-mx-8 md:px-8 md:-mt-3 md:pt-3 md:pb-6 md:border-b md:border-line">
        <div>
          <h1 className="m-0 text-2xl font-bold">Invoices</h1>
          <div className="text-note mt-1">Incoming and outgoing invoices, payments and fees</div>
        </div>
        {/* The size control ends flush with the right edge of the figures below: it takes the space left in the row. */}
        <div className="flex flex-wrap items-center gap-2 md:gap-3.5 md:flex-[1_1_620px]">
          <div role="group" aria-label="Invoice side" className="flex gap-1 p-1 rounded-lg border border-edge">
            <button type="button" aria-pressed={isDeb} className={seg(isDeb)} onClick={() => { setSide('debitor'); setParty(''); }}>Debitors · outgoing</button>
            <button type="button" aria-pressed={side === 'creditor'} className={seg(side === 'creditor')} onClick={() => { setSide('creditor'); setParty(''); }}>Creditors · incoming</button>
            <button type="button" aria-pressed={isAll} className={seg(isAll)} onClick={() => { setSide('all'); setParty(''); }}>All</button>
          </div>
          <select className="input !w-auto !h-10" aria-label="Year" value={year} onChange={e => setYear(e.target.value)}>
            <option value="all">All years</option>
            {years.map(y => <option key={y} value={y}>{y}</option>)}
          </select>
          <button type="button" className="btn btn-ghost" onClick={add}>{Icon.plus}Add invoice</button>
          <div className="hidden md:flex grow basis-[120px] max-w-[360px] ml-auto items-center gap-1.5 h-10 px-3 rounded-lg border border-edge text-xs text-muted" title="Size of the list">
            <input type="range" min={50} max={100} step={5} value={Math.round(zoom * 100)} onChange={e => setZoom(Number(e.target.value) / 100)} className="flex-1 min-w-8 w-8 accent-nfi" aria-label="Size of the list" aria-valuetext={`${Math.round(zoom * 100)} percent`} />
            <button type="button" className={`tnum w-8 text-center ${zoom < 1 ? 'text-ink underline underline-offset-2' : ''}`} onClick={() => setZoom(1)} disabled={zoom === 1} title={zoom < 1 ? 'Back to 100 %' : undefined}>{Math.round(zoom * 100)}%</button>
            <button type="button" className="underline underline-offset-2 hover:text-ink" onClick={fit} title="Shrink the list until every column fits the window">Fit</button>
          </div>
        </div>
      </div>

      {/* A new invoice (or one the filters hide) is edited up here; an invoice in the list opens right below its line. */}
      {draft && !inList && editor}

      {all.length === 0 && !draft && <Empty title="No invoices yet">Add an invoice to start your list.</Empty>}

      {all.length > 0 && (
        <>
          {/* Four tiles in a row, two or one when the column is narrow (the assistant may be open beside it). */}
          <div className="kpi-wrap flex flex-col gap-3">
            <div className="kpi-grid">
              {isAll ? <>
                {tile('Invoices Issued', tOut.invoiced, nInv(tOut.count))}
                {tile('Invoices Received', tIn.invoiced, nInv(tIn.count))}
                {tile('Outstanding Receivables', tOut.open, nInv(tOut.openCount, true), tOut.open > 0.005)}
                {tile('Outstanding Payables', tIn.open, nInv(tIn.openCount, true), tIn.open > 0.005)}
              </> : <>
                {tile('Total Invoiced', t.invoiced, nInv(t.count))}
                {tile(isDeb ? 'Payments Received' : 'Payments Made', t.paid, pct ? `${pct} ${isDeb ? 'collected' : 'paid'}` : undefined)}
                {tile(isDeb ? 'Outstanding Receivables' : 'Outstanding Payables', t.open, nInv(t.openCount, true), t.open > 0.005)}
                {tile('Fees & Adjustments', t.fees, 'Bank fees and differences')}
              </>}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[13px]">
            <input className="input !w-56 !h-9" placeholder="Invoice number or name" aria-label="Search invoices" value={q} onChange={e => setQ(e.target.value)} />
            <select className="input !w-auto !h-9" aria-label={isAll ? 'Customer or supplier' : isDeb ? 'Customer' : 'Supplier'} value={party} onChange={e => setParty(e.target.value)}>
              <option value="">{isAll ? 'All customers and suppliers' : isDeb ? 'All customers' : 'All suppliers'}</option>
              {parties.map(p => <option key={p} value={p}>{p}</option>)}
            </select>
            <label className="inline-flex items-center gap-2 h-9 px-3 rounded-lg border border-line text-soft cursor-pointer"><input type="checkbox" checked={openOnly} onChange={e => setOpenOnly(e.target.checked)} />Open only</label>
            <span className="ml-auto text-xs text-note">Rows in the invoice currency · totals in {cur} at the rates in Settings</span>
          </div>

          <section className="bg-card border border-line rounded-xl overflow-clip" style={zoom < 1 ? { zoom } : undefined}>
            {m.cols.length > 0 && (
              <div aria-hidden="true" className="hidden md:block sticky z-10 overflow-hidden bg-card border-b border-line shadow-md shadow-black/30" style={{ top: `calc((2.75rem + var(--pv, 0px) + ${m.bar}px) / ${zoom})`, height: m.head, marginBottom: -m.head }}>
                <table ref={copyRef} className="border-collapse text-[13px] tnum table-fixed" style={{ width: m.table }}>
                  <colgroup>{m.cols.map((w, n) => <col key={n} style={{ width: w }} />)}</colgroup>
                  <thead>{headRow}</thead>
                </table>
              </div>
            )}
            <div className="overflow-x-auto [container-type:inline-size]">
              <table className="w-full min-w-[980px] border-collapse text-[13px] tnum">
                <thead ref={headRef}>{headRow}</thead>
                <tbody>
                  {rows.map(i => {
                    const s = invoiceStatus(i), paid = invoicePaid(i), gap = i.gross - paid;
                    const days = Math.max(0, Math.round((Date.parse(today()) - Date.parse(i.date)) / 86400000));
                    const label = s === 'paid' ? 'Paid' : s === 'part' ? 'Part paid' : s === 'open' ? `Open · ${days} days` : s === 'overpaid' ? 'Check amount' : s === 'refund' ? 'Refund' : s === 'proforma' ? 'Proforma' : 'Cancelled';
                    const dim = `${i.cancelled || i.proforma ? 'opacity-50' : ''} ${isAll && i.side === 'debitor' ? 'bg-biz-row' : ''}`;
                    return (
                      <Fragment key={i.id}>
                        <tr className={`text-right cursor-pointer hover:bg-white/[.03] ${dim} ${draft?.id === i.id ? '!bg-sel !opacity-100' : ''}`} onClick={() => setDraft(draft?.id === i.id ? null : i)} title={draft?.id === i.id ? 'Close the details' : 'Edit this invoice'} aria-expanded={draft?.id === i.id}>
                          <td className={`${TD} text-left`}>{isAll && <span className={`inline-block w-9 mr-2 text-[12px] font-semibold uppercase ${i.side === 'debitor' ? 'text-biz-text' : 'text-note'}`}>{i.side === 'debitor' ? 'Out' : 'In'}</span>}<span title={i.party} className={`inline-block max-w-[15rem] truncate align-bottom font-semibold ${isAll && i.side === 'debitor' ? 'text-biz-strong' : ''}`}>{i.party}</span>{i.country && <span className="text-note"> · {i.country}</span>}</td>
                          <td className={`${TD} text-left !pr-8`}><span title={i.number} className="inline-block max-w-[5.5rem] truncate align-bottom">{i.number || '—'}</span></td>
                          <td className={`${TD} text-left !pr-8`}><span className="relative right-8">{day(i.date)}</span></td>
                          <td className={`${TD} text-left`}><span className="relative right-5">{lastPaid(i) ? day(lastPaid(i)) : <span className="text-note">{invoicePaid(i) ? 'no date' : '—'}</span>}</span></td>
                          <td className={TD}><span className="relative right-3">{money(i.gross)} {i.currency}</span></td>
                          <td className={TD}><span className="relative right-2">{paid ? `${money(paid)} ${i.currency}` : <span className="text-note">—</span>}</span></td>
                          <td className={`${TD} ${i.cancelled || Math.abs(gap) < 0.005 ? 'text-note' : gap > 0 ? 'text-warn' : ''}`}>{i.cancelled ? '—' : `${money(gap)} ${i.currency}`}</td>
                          <td className={TD}><span className={`inline-block px-2 py-0.5 rounded-md text-xs font-semibold ${PILL[s]}`}>{label}</span></td>
                          <td className={`${TD} !pl-0 !pr-2`}>
                            <button type="button" className="w-8 h-8 inline-flex items-center justify-center rounded-md text-note hover:text-danger hover:bg-danger/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-danger" title="Delete this invoice" aria-label={`Delete invoice ${i.number || ''} · ${i.party}`}
                              onClick={e => { e.stopPropagation(); remove(i); }}>
                              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" /></svg>
                            </button>
                          </td>
                        </tr>
                        {(i.payments || []).map((p, n) => (
                          <tr key={p.id} className={`text-right text-xs text-note ${dim}`}>
                            <td colSpan={3} className="pl-8 pr-3 py-1.5 border-t border-line2 text-left whitespace-normal">Payment {n + 1} of {i.payments!.length}{p.note ? ` · ${p.note}` : ''}</td>
                            <td className="px-3 py-1.5 border-t border-line2">{day(p.date)}</td>
                            <td className="border-t border-line2" />
                            <td className="px-3 py-1.5 border-t border-line2">{money(p.amount)} {i.currency}</td>
                            <td className="border-t border-line2" /><td className="border-t border-line2" colSpan={2} />
                          </tr>
                        ))}
                        {i.comment && <tr className={`text-xs text-note ${dim}`}><td colSpan={9} className="pl-8 pr-3 pb-2 text-left whitespace-normal">{i.comment}</td></tr>}
                        {draft?.id === i.id && (
                          <tr><td colSpan={9} className="p-0 text-left whitespace-normal font-normal">
                            <div className="sticky left-0 w-[100cqw] max-w-full my-2 rounded-xl border border-nfi/60 border-l-4 bg-sel shadow-lg shadow-black/30 [&>section]:!bg-transparent [&>section]:!border-0">{editor}</div>
                          </td></tr>
                        )}
                      </Fragment>
                    );
                  })}
                  {rows.length === 0 && <tr><td colSpan={9} className={`${TD} text-center text-note`}>No invoices match these filters.</td></tr>}
                  {rows.length > 0 && isAll && ([['Total out', tOut], ['Total in', tIn]] as const).map(([k, x]) => (
                    <tr key={k} className="text-right font-bold">
                      <td className={`${TD} text-left`} colSpan={4}>{k} · {x.count} {x.count === 1 ? 'invoice' : 'invoices'}</td>
                      <td className={TD}>{money(x.invoiced)} {cur}</td><td className={TD}>{money(x.paid)} {cur}</td>
                      <td className={`${TD} ${x.open > 0.005 ? 'text-warn' : ''}`}>{money(x.open)} {cur}</td><td className={TD} colSpan={2} />
                    </tr>
                  ))}
                  {rows.length > 0 && !isAll && showCur && byCur.map(x => (
                    <tr key={x.c} className="text-right text-soft">
                      <td className={`${TD} text-left`} colSpan={4}><span className="font-semibold text-ink">{x.c}</span> · {x.count} {x.count === 1 ? 'invoice' : 'invoices'}{x.rate != null && <span className="text-note"> · 1 {cur} = {x.rate.toFixed(4).replace(/0+$/, '').replace(/\.$/, '')} {x.c} · = {money(usd(x.invoiced, x.c))} {cur}</span>}</td>
                      <td className={TD}><span className="relative right-3">{money(x.invoiced)} {x.c}</span></td><td className={TD}><span className="relative right-2">{money(x.paid)} {x.c}</span></td>
                      <td className={`${TD} ${x.open > 0.005 ? 'text-warn' : ''}`}>{money(x.open)} {x.c}</td><td className={TD} colSpan={2} />
                    </tr>
                  ))}
                  {rows.length > 0 && !isAll && (
                    <tr className="text-right font-bold">
                      <td className={`${TD} text-left`} colSpan={4}>Total{showCur ? ` in ${cur}` : ''} · {live.length} {live.length === 1 ? 'invoice' : 'invoices'}{rows.length > live.length ? ` · ${rows.length - live.length} cancelled or proforma left out` : ''}</td>
                      <td className={TD}><span className="relative right-3">{money(t.invoiced)} {cur}</span></td><td className={TD}><span className="relative right-2">{money(t.paid)} {cur}</span></td>
                      <td className={`${TD} ${t.open > 0.005 ? 'text-warn' : ''}`}>{money(t.open)} {cur}</td><td className={TD} colSpan={2} />
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
          <div className="text-xs text-note">The total under Difference counts only what is still open. A small gap on a settled invoice is what the banks kept and is counted under bank fees.</div>
        </>
      )}
    </div>
  );
}

/** Plain form for one invoice. Nothing is saved before Save. */
function Editor({ i, set, isNew, onSave, onCancel, onDelete }: { i: InvoiceRecord; set: (i: InvoiceRecord) => void; isNew: boolean; onSave: () => void; onCancel: () => void; onDelete: () => void }) {
  const text = (label: string, value: string, on: (v: string) => void, cls = '', type = 'text') => <label className={`label ${cls}`}>{label}<input className="input" type={type} value={value} onChange={e => on(e.target.value)} /></label>;
  const num = (label: string, value: number | undefined, on: (v: number | undefined) => void, cls = '') => (
    <label className={`label ${cls}`}>{label}
      <span className="relative block">
        <input key={`${i.id}-${label}`} className="input tnum text-right !pr-12" inputMode="decimal" defaultValue={value ?? ''} onBlur={e => on(e.target.value.trim() ? parseAmount(e.target.value) ?? undefined : undefined)} />
        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted pointer-events-none">{i.currency}</span>
      </span>
    </label>
  );
  const pays = i.payments || [];
  const updP = (id: string, patch: Partial<InvoicePayment>) => set({ ...i, payments: pays.map(p => (p.id === id ? { ...p, ...patch } : p)) });
  const ok = i.party.trim() && i.date;
  return (
    <section className="bg-card border border-line rounded-xl p-4 flex flex-col gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="m-0 text-sm font-semibold">{isNew ? 'New invoice' : `Invoice ${i.number}`}</h2>
        {i.sourceFileId && <a href={driveFileUrl(i.sourceFileId)} target="_blank" rel="noopener noreferrer" className="text-[13px] text-note underline underline-offset-2">Open the file in Drive</a>}
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <label className="label">Side
          <select className="input" value={i.side} onChange={e => set({ ...i, side: e.target.value as InvoiceRecord['side'] })}>
            <option value="debitor">Debitor · outgoing</option><option value="creditor">Creditor · incoming</option>
          </select>
        </label>
        {text(i.side === 'debitor' ? 'Customer' : 'Supplier', i.party, v => set({ ...i, party: v }), 'sm:col-span-2')}
        {text('Country', i.country || '', v => set({ ...i, country: v || undefined }))}
        {text('Invoice number', i.number, v => set({ ...i, number: v }))}
        {text('Invoice date', i.date, v => set({ ...i, date: v }), '', 'date')}
        {text('Customer number', i.customerNo || '', v => set({ ...i, customerNo: v || undefined }))}
        <label className="label">Currency
          <select className="input" value={i.currency} onChange={e => set({ ...i, currency: e.target.value as Currency })}>{CURRENCIES.map(c => <option key={c} value={c}>{c}</option>)}</select>
        </label>
        {num('Net', i.net, v => set({ ...i, net: v }))}
        {num('Gross', i.gross, v => set({ ...i, gross: v ?? 0 }))}
        {pays.length === 0 && num(i.side === 'debitor' ? 'Received' : 'Paid', i.paid, v => set({ ...i, paid: v }))}
        {pays.length === 0 && text(i.side === 'debitor' ? 'Received on' : 'Paid on', i.paidDate || '', v => set({ ...i, paidDate: v || undefined }), '', 'date')}
        {text('Comment', i.comment || '', v => set({ ...i, comment: v || undefined }), 'col-span-2 sm:col-span-4')}
      </div>
      <div>
        <h3 className="m-0 text-sm font-semibold mb-2">Single payments · only when the invoice was paid in parts</h3>
        <div className="flex flex-col gap-2">
          {pays.map(p => (
            <div key={p.id} className="flex flex-wrap items-center gap-2">
              <input className="input !w-44" type="date" aria-label="Payment date" value={p.date || ''} onChange={e => updP(p.id, { date: e.target.value || undefined })} />
              <span className="relative inline-block w-44">
                <input className="input tnum !w-full text-right !pr-12" inputMode="decimal" aria-label="Payment amount" defaultValue={p.amount} onBlur={e => updP(p.id, { amount: parseAmount(e.target.value) ?? 0 })} />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted pointer-events-none">{i.currency}</span>
              </span>
              <input className="input flex-1 min-w-[12rem]" aria-label="Payment note" placeholder="Transfer fee 7.35 paid on top" value={p.note || ''} onChange={e => updP(p.id, { note: e.target.value || undefined })} />
              <button type="button" className="btn btn-ghost btn-sm !text-danger" onClick={() => set({ ...i, payments: pays.filter(x => x.id !== p.id) })}>Remove</button>
            </div>
          ))}
          <div><button type="button" className="btn btn-ghost btn-sm" onClick={() => set({ ...i, payments: [...pays, { id: uid('pay'), amount: 0 }] })}>{Icon.plus}Add payment</button></div>
        </div>
      </div>
      <label className="inline-flex items-center gap-2 text-[13px] text-soft cursor-pointer"><input type="checkbox" checked={!!i.cancelled} onChange={e => set({ ...i, cancelled: e.target.checked || undefined })} />Cancelled · the order was never placed, leave it out of the totals</label>
      <label className="inline-flex items-center gap-2 text-[13px] text-soft cursor-pointer"><input type="checkbox" checked={!!i.proforma} onChange={e => set({ ...i, proforma: e.target.checked || undefined })} />Proforma · invoiced again later, leave it out of the totals</label>
      <div className="flex flex-wrap justify-between gap-2">
        {isNew ? <span /> : <button type="button" className="btn btn-ghost !text-danger" onClick={onDelete}>Delete invoice</button>}
        <div className="flex gap-2"><button type="button" className="btn btn-ghost" onClick={onCancel}>Discard</button><button type="button" className="btn btn-primary" disabled={!ok} onClick={onSave}>Save</button></div>
      </div>
    </section>
  );
}
