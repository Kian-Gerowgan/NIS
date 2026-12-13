import { Fragment, useState } from 'react';
import { useStore } from '../store';
import { CURRENCIES } from '../types';
import type { Currency, ThirdPartyPayment } from '../types';
import { Empty, Icon, ask } from '../ui';
import { convert, settleCur } from '../finance';
import { money, parseAmount, today, uid } from '../util';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const day = (iso?: string) => (iso ? `${iso.slice(8, 10)} ${MONTHS[+iso.slice(5, 7) - 1]} ${iso.slice(2, 4)}` : '—');
const TH = 'px-3 py-2.5 font-semibold whitespace-nowrap';
const TD = 'px-3 py-2 border-t border-line2 whitespace-nowrap';

type Status = 'open' | 'part' | 'settled';
/** How much of a payment has come back, in the payment's own currency. */
export const settledOf = (p: ThirdPartyPayment) => (p.settled ? Math.min(p.amount, p.settledAmount ?? p.amount) : 0);
export function thirdPartyStatus(p: ThirdPartyPayment): Status {
  if (!p.settled) return 'open';
  return p.amount - settledOf(p) > 0.005 ? 'part' : 'settled';
}
const PILL: Record<Status, string> = { open: 'bg-warn/15 text-warn', part: 'bg-warn/15 text-warn', settled: 'bg-earn/15 text-earn-strong' };
const LABEL: Record<Status, string> = { open: 'Not settled', part: 'Part settled', settled: 'Settled' };

/** "Third parties": payments made for others, and what has come back. A list kept by hand; it does not touch
 *  the company's revenue and costs or the bank transactions. */
export function ThirdParties() {
  const { data, saveItem, deleteItems } = useStore();
  const all = data.thirdParty || [];
  const cur = settleCur(data);
  const [who, setWho] = useState('');
  const [show, setShow] = useState<'open' | 'settled' | 'all'>('open');
  const [draft, setDraft] = useState<ThirdPartyPayment | null>(null);

  const people = [...new Set(all.map(p => p.forWhom.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const mine = all.filter(p => !who || p.forWhom.trim() === who);
  const rows = mine
    .filter(p => show === 'all' || (show === 'settled' ? thirdPartyStatus(p) === 'settled' : thirdPartyStatus(p) !== 'settled'))
    .sort((a, b) => b.date.localeCompare(a.date) || a.forWhom.localeCompare(b.forWhom));
  const inCur = (n: number, c: Currency) => convert(n, c, cur, data.settings.rates);
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  const paid = sum(mine.map(p => inCur(p.amount, p.currency)));
  const back = sum(mine.map(p => inCur(settledOf(p), p.currency)));
  const nOpen = mine.filter(p => thirdPartyStatus(p) !== 'settled').length;
  const nDone = mine.length - nOpen;
  // What each person still owes, largest first, for the line under the list.
  const openBy = people
    .map(n => ({ n, v: sum(all.filter(p => p.forWhom.trim() === n).map(p => inCur(p.amount - settledOf(p), p.currency))) }))
    .filter(x => x.v > 0.005).sort((a, b) => b.v - a.v);

  const add = () => setDraft({ id: uid('tp'), forWhom: who, paidTo: '', amount: 0, currency: 'AED', date: today() });
  const remove = async (p: ThirdPartyPayment) => {
    if (!(await ask(`Delete payment for ${p.forWhom || 'no name'} · ${p.paidTo || 'no company'} · ${money(p.amount)} ${p.currency}?`))) return;
    deleteItems('thirdParty', [p.id]);
    if (draft?.id === p.id) setDraft(null);
  };
  const save = () => {
    if (!draft) return;
    const d = { ...draft, forWhom: draft.forWhom.trim(), paidTo: draft.paidTo.trim(), note: draft.note?.trim() || undefined };
    saveItem('thirdParty', d.settled ? { ...d, settledDate: d.settledDate || today(), settledAmount: d.settledAmount ?? d.amount } : { ...d, settledDate: undefined, settledAmount: undefined });
    setDraft(null);
  };
  const editor = draft && (
    <Editor p={draft} set={setDraft} people={people} isNew={!all.some(x => x.id === draft.id)} onSave={save} onCancel={() => setDraft(null)} onDelete={() => remove(draft)} />
  );
  const inList = !!draft && rows.some(r => r.id === draft.id);
  const tile = (k: string, v: number, sub: string, warn = false) => (
    <div className="kpi">
      <div className="kpi-label">{k}</div>
      <div className={`kpi-value ${warn ? 'text-warn' : ''}`}>{money(v)}<span className="kpi-unit">{cur}</span></div>
      <div className="kpi-sub">{sub}</div>
    </div>
  );
  const n = (c: number) => `${c} payment${c === 1 ? '' : 's'}`;

  return (
    <div className="flex flex-col gap-7">
      <div className="flex flex-wrap items-end justify-between gap-3 md:sticky md:top-[calc(2.75rem+var(--pv,0px))] md:z-20 md:bg-bg md:-mx-8 md:px-8 md:-mt-3 md:pt-3 md:pb-6 md:border-b md:border-line">
        <div>
          <h1 className="m-0 text-2xl font-bold">Third parties</h1>
          <div className="text-note mt-1">3rd party payments · what you paid for others, and what has come back</div>
        </div>
        <div className="flex flex-wrap items-center gap-2 md:gap-3.5">
          <select className="input !w-auto !h-10" aria-label="For whom" value={who} onChange={e => setWho(e.target.value)}>
            <option value="">Everyone</option>
            {people.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
          <select className="input !w-auto !h-10" aria-label="Status" value={show} onChange={e => setShow(e.target.value as typeof show)}>
            <option value="open">Not settled</option><option value="settled">Settled</option><option value="all">All</option>
          </select>
          <button type="button" className="btn btn-ghost" onClick={add}>{Icon.plus}Add payment</button>
        </div>
      </div>

      {draft && !inList && editor}

      {all.length === 0 && !draft && <Empty title="No payments yet">Add a payment you made for someone else, and mark it settled when the money is back.</Empty>}

      {all.length > 0 && (
        <>
          <div className="kpi-wrap"><div className="kpi-grid kpi-3">
            {tile('Paid for others', paid, n(mine.length))}
            {tile('Settled', back, n(nDone))}
            {tile('Still open', paid - back, n(nOpen), paid - back > 0.005)}
          </div></div>

          <section className="bg-card border border-line rounded-xl overflow-clip">
            <div className="overflow-x-auto [container-type:inline-size]">
              <table className="w-full min-w-[760px] border-collapse text-[13px] tnum">
                <thead><tr className="text-xs text-note text-left">
                  <th className={TH}>Paid on</th><th className={TH}>For</th><th className={TH}>Paid to</th><th className={`${TH} text-right`}>Amount</th>
                  <th className={`${TH} text-right`}>Came back</th><th className={TH}>Status</th><th className={`${TH} w-[1%]`}><span className="sr-only">Delete</span></th>
                </tr></thead>
                <tbody>
                  {rows.map(p => {
                    const s = thirdPartyStatus(p), open = draft?.id === p.id, got = settledOf(p);
                    return (
                      <Fragment key={p.id}>
                        <tr className={`cursor-pointer hover:bg-white/[.03] ${open ? '!bg-sel' : ''}`} onClick={() => setDraft(open ? null : p)} title={open ? 'Close the details' : 'Edit this payment'} aria-expanded={open}>
                          <td className={TD}>{day(p.date)}</td>
                          <td className={`${TD} font-semibold`}>{p.forWhom || '—'}</td>
                          <td className={TD}>{p.paidTo || '—'}</td>
                          <td className={`${TD} text-right`}>{money(p.amount)} {p.currency}</td>
                          <td className={`${TD} text-right`}>{got ? <>{money(got)} {p.currency}<span className="text-note"> · {day(p.settledDate)}</span></> : <span className="text-note">—</span>}</td>
                          <td className={TD}><span className={`inline-block px-2 py-0.5 rounded-md text-xs font-semibold ${PILL[s]}`}>{LABEL[s]}</span></td>
                          <td className={`${TD} !pl-0 !pr-2`}>
                            <button type="button" className="w-8 h-8 inline-flex items-center justify-center rounded-md text-note hover:text-danger hover:bg-danger/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-danger" title="Delete this payment" aria-label={`Delete payment for ${p.forWhom} · ${p.paidTo}`}
                              onClick={e => { e.stopPropagation(); remove(p); }}>
                              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" /></svg>
                            </button>
                          </td>
                        </tr>
                        {p.note && <tr className="text-xs text-note"><td colSpan={7} className="pl-8 pr-3 pb-2 text-left whitespace-normal">{p.note}</td></tr>}
                        {open && (
                          <tr><td colSpan={7} className="p-0 text-left whitespace-normal font-normal">
                            <div className="sticky left-0 w-[100cqw] max-w-full my-2 rounded-xl border border-nfi/60 border-l-4 bg-sel shadow-lg shadow-black/30 [&>section]:!bg-transparent [&>section]:!border-0">{editor}</div>
                          </td></tr>
                        )}
                      </Fragment>
                    );
                  })}
                  {rows.length === 0 && <tr><td colSpan={7} className={`${TD} text-center text-note`}>{show === 'open' ? 'Nothing open. Everything has come back.' : 'No payments match these filters.'}</td></tr>}
                  {openBy.length > 0 && (
                    <tr className="font-bold">
                      <td colSpan={7} className={`${TD} whitespace-normal`}>
                        <span className="mr-2">Still open in {cur}</span>
                        {openBy.map(x => <span key={x.n} className="inline-block mr-4 font-normal"><span className="text-note">{x.n}</span> <span className="text-warn font-semibold">{money(x.v)}</span></span>)}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
          <p className="m-0 text-xs text-note">Kept by hand. These payments are not part of Nexium’s revenue or costs and do not change your earnings. Totals in {cur} at the rates in Settings.</p>
        </>
      )}
    </div>
  );
}

function Editor({ p, set, people, isNew, onSave, onCancel, onDelete }: { p: ThirdPartyPayment; set: (p: ThirdPartyPayment) => void; people: string[]; isNew: boolean; onSave: () => void; onCancel: () => void; onDelete: () => void }) {
  const num = (label: string, value: number | undefined, on: (v: number | undefined) => void, placeholder = '') => (
    <label className="label">{label}
      <span className="relative block">
        <input key={`${p.id}-${label}-${p.settled}`} className="input tnum text-right !pr-12" inputMode="decimal" defaultValue={value ? money(value) : ''} placeholder={placeholder} onBlur={e => on(e.target.value.trim() ? parseAmount(e.target.value) ?? undefined : undefined)} />
        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted pointer-events-none">{p.currency}</span>
      </span>
    </label>
  );
  const ok = p.forWhom.trim() && p.paidTo.trim() && p.date && p.amount > 0;
  return (
    <section className="bg-card border border-line rounded-xl p-4 flex flex-col gap-4">
      <h2 className="m-0 text-sm font-semibold">{isNew ? 'New payment' : `Payment for ${p.forWhom}`}</h2>
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <label className="label">For<input className="input" list="tp-people" value={p.forWhom} placeholder="Person or company you paid for" onChange={e => set({ ...p, forWhom: e.target.value })} /></label>
        <datalist id="tp-people">{people.map(x => <option key={x} value={x} />)}</datalist>
        <label className="label">Paid to<input className="input" value={p.paidTo} placeholder="Company the money went to" onChange={e => set({ ...p, paidTo: e.target.value })} /></label>
        {num('Amount', p.amount, v => set({ ...p, amount: v ?? 0 }))}
        <label className="label">Currency
          <select className="input" value={p.currency} onChange={e => set({ ...p, currency: e.target.value as Currency })}>{CURRENCIES.map(c => <option key={c} value={c}>{c}</option>)}</select>
        </label>
        <label className="label">Paid on<input className="input" type="date" value={p.date} onChange={e => set({ ...p, date: e.target.value })} /></label>
        <div className="label">Status
          <div role="group" aria-label="Status" className="flex gap-1 p-1 rounded-lg border border-edge h-[42px]">
            <button type="button" aria-pressed={!p.settled} className={`flex-1 px-2 rounded-md text-[13px] font-semibold ${!p.settled ? 'bg-warn/15 text-warn' : 'text-muted'}`} onClick={() => set({ ...p, settled: false })}>Not settled</button>
            <button type="button" aria-pressed={!!p.settled} className={`flex-1 px-2 rounded-md text-[13px] font-semibold ${p.settled ? 'bg-earn/15 text-earn-strong' : 'text-muted'}`} onClick={() => set({ ...p, settled: true, settledDate: p.settledDate || today() })}>Settled</button>
          </div>
        </div>
        {p.settled && <label className="label">Settled on<input className="input" type="date" value={p.settledDate || ''} onChange={e => set({ ...p, settledDate: e.target.value })} /></label>}
        {p.settled && num('Settled amount', p.settledAmount, v => set({ ...p, settledAmount: v }), `${money(p.amount)} · all of it`)}
      </div>
      {p.settled && p.settledAmount != null && p.amount - p.settledAmount > 0.005 && <div className="text-[13px] text-warn">{money(p.amount - p.settledAmount)} {p.currency} still open · shown as part settled</div>}
      <label className="label">Notes<input className="input" value={p.note || ''} placeholder="What it was for, what was agreed" onChange={e => set({ ...p, note: e.target.value })} /></label>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {isNew ? <span /> : <button type="button" className="btn btn-ghost !text-danger" onClick={onDelete}>Delete payment</button>}
        <div className="flex gap-2">
          <button type="button" className="btn btn-ghost" onClick={onCancel}>Discard</button>
          <button type="button" className="btn btn-primary" disabled={!ok} onClick={onSave}>Save</button>
        </div>
      </div>
    </section>
  );
}
