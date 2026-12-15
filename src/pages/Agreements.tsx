import { useState } from 'react';
import { useStore } from '../store';
import { CURRENCIES, type Agreement, type AgreementTransfer, type Currency } from '../types';
import { Empty, Icon, Modal, ask } from '../ui';
import { U } from './Shipments';
import { agreementPayments, dueMonths } from '../finance';
import { longDate, money, monthKey, monthLabel, parseAmount, today, uid } from '../util';

const FULL_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const fullMonth = (key: string) => `${FULL_MONTHS[+key.slice(5, 7) - 1]} ${key.slice(0, 4)}`;
/** The month before a month (YYYY-MM). */
const monthBefore = (key: string) => { const y = +key.slice(0, 4), m = +key.slice(5, 7); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; };

/** Recurring arrangements that run without invoices: a monthly fee, or a monthly transfer of which a part is passed on. */
export function Agreements() {
  const { data } = useStore();
  const list = data.agreements || [];
  const [edit, setEdit] = useState<Agreement | null | undefined>(undefined);
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap justify-between items-start gap-3">
        <div>
          <h1 className="m-0 text-2xl font-bold">Agreements</h1>
          <div className="text-note mt-1">Recurring arrangements that run without invoices</div>
        </div>
        <button type="button" className="btn btn-ghost" onClick={() => setEdit(null)}>{Icon.plus}Add agreement</button>
      </div>
      {list.length === 0
        ? <Empty title="No agreements yet">Add a monthly fee you pay, or a monthly transfer of which you pass a part on.</Empty>
        : list.map(a => <Card key={a.id} a={a} onEdit={() => setEdit(a)} />)}
      {edit !== undefined && <AgreementEditor agreement={edit || undefined} onClose={() => setEdit(undefined)} />}
    </div>
  );
}

function Card({ a, onEdit }: { a: Agreement; onEdit: () => void }) {
  const { data, saveItem } = useStore();
  const [all, setAll] = useState(false);
  const split = a.kind === 'split';
  const rest = split && a.keep != null ? Math.max(0, a.amount - a.keep) : 0;
  const restLabel = a.restLabel || 'Passed on';
  const payments = agreementPayments(data, a);
  const accounts = new Map(data.accounts.map(x => [x.id, x.name]));
  // Months the bank statements cover: only there can a payment be called missing.
  const covered = new Set(data.transactions.filter(t => t.source === 'import').map(t => monthKey(t.date)));
  const months = dueMonths({ start: a.start, end: a.end } as Parameters<typeof dueMonths>[0], monthKey(today())).reverse();
  const shown = all ? months : months.slice(0, 6);
  const transfers = a.transfers || [];
  const sent = transfers.reduce((s, t) => s + t.amount, 0);
  // The contract: the link on the agreement itself, else the document filed as its contract.
  const contractUrl = a.contractUrl || (data.documents || []).find(x => x.agreementId === a.id && x.url)?.url;
  const th = 'px-4 py-2.5 font-semibold';
  /** The month a bank payment is for: as set by hand, else the month it was made in. */
  const forMonth = (t: { id: string; date: string }) => a.paidFor?.[t.id] || monthKey(t.date);
  const setFor = (txId: string, month: string) => { if (month) saveItem('agreements', { ...a, paidFor: { ...a.paidFor, [txId]: month } }); };
  const paidMonths = new Map<string, number>();
  payments.forEach(t => paidMonths.set(forMonth(t), (paidMonths.get(forMonth(t)) || 0) + 1));
  const open = months.filter(m => !paidMonths.has(m));
  const twice = [...paidMonths].filter(([, n]) => n > 1).map(([m]) => m);
  /** Sets, changes or (with no amount) removes the transfer recorded for a month. */
  const setTransfer = (month: string, amount: number | null, date: string) => {
    const others = transfers.filter(t => t.month !== month);
    const old = transfers.find(t => t.month === month);
    saveItem('agreements', { ...a, transfers: amount ? [...others, { id: old?.id || uid('agt'), month, date, amount: Math.abs(amount), note: old?.note }] : others });
  };

  return (
    <section className="bg-card border border-line rounded-xl overflow-hidden">
      <div className="px-4 py-4 flex flex-col gap-3">
        <div className="flex flex-wrap justify-between items-start gap-3">
          <div className="min-w-0">
            <div className="font-semibold text-ink">{a.title}</div>
            <div className="text-xs text-note mt-0.5">{split
              ? `${restLabel} - since ${fullMonth(a.start)}${a.end ? ` · until ${fullMonth(a.end)}` : ''}`
              : [a.party, 'monthly', `since ${monthLabel(a.start)}`, a.end && `until ${monthLabel(a.end)}`].filter(Boolean).join(' · ')}</div>
          </div>
          <div className="flex items-center gap-2">
            <span className={`px-2.5 py-0.5 rounded-full border text-[12px] ${split ? 'border-priv/40 text-priv-strong' : 'border-biz/40 text-biz-strong'}`}>{split ? 'Private agreement' : 'Business'}</span>
            {split && <button type="button" className="btn btn-ghost btn-sm" title={`Add ${monthLabel(monthBefore(a.start))} to the list`} onClick={() => saveItem('agreements', { ...a, start: monthBefore(a.start) })}>{Icon.plus}Add</button>}
            <button type="button" className="btn btn-ghost btn-sm" onClick={onEdit}>Edit</button>
          </div>
        </div>
        <div className="flex flex-wrap justify-between items-end gap-3">
          <div><span className="kpi-value">{money(a.amount)}</span> <span className="kpi-unit">{a.currency} / month</span></div>
          {contractUrl && <a href={contractUrl} target="_blank" rel="noopener noreferrer" className="text-[13px] font-semibold text-nfi hover:underline">Contract ↗</a>}
        </div>
        {split && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="kpi"><div className="kpi-label">You keep · your income</div><div><span className="kpi-value kpi-md">{a.keep != null ? money(a.keep) : '—'}</span> <span className="kpi-unit">{a.currency}</span></div></div>
            <div className="kpi"><div className="kpi-label">{restLabel}</div><div><span className="kpi-value kpi-md">{a.keep != null ? money(rest) : '—'}</span> <span className="kpi-unit">{a.currency}</span></div></div>
          </div>
        )}
        {!a.match && <div className="text-[13px] text-warn">No bank text set, so payments cannot be found in the statements. Add it under Edit.</div>}
      </div>

      {split ? (
        <div className="overflow-x-auto border-t border-line">
          <table className="w-full min-w-[640px] border-collapse text-[13px] tnum">
            <thead><tr className="text-xs text-muted text-left">
              <th className={th}>Month</th><th className={th}>{money(a.amount)} {a.currency} received</th><th className={`${th} w-px whitespace-nowrap`}>{restLabel}</th><th className={`${th} text-center`}>Paid</th><th className={th}>Transfer date</th>
            </tr></thead>
            <tbody>
              {shown.map(m => {
                const paid = payments.filter(t => monthKey(t.date) === m);
                return (
                  <tr key={m} className="border-t border-line2">
                    <td className="px-4 py-2 whitespace-nowrap">{monthLabel(m)}</td>
                    <td className="px-4 py-2 whitespace-nowrap">{paid.length ? paid.map(t => <div key={t.id}>{longDate(t.date)}</div>) : <span className={covered.has(m) ? 'text-warn' : 'text-note'}>{covered.has(m) ? 'Not found' : 'No statement'}</span>}</td>
                    <TransferCells key={`${m}:${transfers.find(t => t.month === m)?.amount ?? ''}:${transfers.find(t => t.month === m)?.date ?? ''}`} transfer={transfers.find(t => t.month === m)} month={m} label={restLabel} placeholder={rest ? money(rest) : ''} rest={rest} currency={a.currency} onSave={(v, d) => setTransfer(m, v, d)} />
                  </tr>
                );
              })}
              <tr className="border-t border-line">
                <td className="px-4 py-2.5 font-semibold" colSpan={2}>Total sent · {restLabel}</td>
                <td className="px-4 py-2.5 font-semibold whitespace-nowrap text-right"><span className="pr-3">{money(sent)} <span className="text-xs font-normal text-note">{a.currency}</span></span></td><td colSpan={2} />
              </tr>
            </tbody>
          </table>
          {months.length > 6 && <div className="px-4 py-2 border-t border-line"><button type="button" className="text-[13px] font-semibold text-biz-text" onClick={() => setAll(!all)}>{all ? 'Show less' : `Show all ${months.length} months`}</button></div>}
        </div>
      ) : (
        <div className="border-t border-line">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] border-collapse text-[13px] tnum">
              <thead><tr className="text-xs text-muted text-left">
                <th className={th}>Transfer date</th><th className={`${th} text-right`}>Amount · {a.currency}</th><th className={th}>For month</th><th className={th}>Account</th>
              </tr></thead>
              <tbody>
                {payments.length === 0 && <tr className="border-t border-line2"><td className="px-4 py-3 text-note" colSpan={4}>No transfer found in the bank statements yet.</td></tr>}
                {[...payments].reverse().map(t => (
                  <tr key={t.id} className="border-t border-line2">
                    <td className="px-4 py-2 whitespace-nowrap">{longDate(t.date)}</td>
                    <td className="px-4 py-2 text-right font-semibold whitespace-nowrap">{money(-t.amount)}<U c={a.currency} /></td>
                    <td className="px-4 py-1.5"><input className="input !h-8 !w-auto text-[13px]" type="month" aria-label={`Month the transfer of ${longDate(t.date)} is for`} value={forMonth(t)} onChange={ev => setFor(t.id, ev.target.value)} /></td>
                    <td className="px-4 py-2 text-note whitespace-nowrap">{accounts.get(t.accountId) || 'account'}</td>
                  </tr>
                ))}
                {payments.length > 0 && (
                  <tr className="border-t border-line">
                    <td className="px-4 py-2.5 font-semibold">Total · {payments.length} {payments.length === 1 ? 'transfer' : 'transfers'}</td>
                    <td className="px-4 py-2.5 text-right font-semibold whitespace-nowrap">{money(payments.reduce((s, t) => s - t.amount, 0))}<U c={a.currency} /></td><td colSpan={2} />
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="px-4 py-3 border-t border-line text-xs flex flex-col gap-1">
            {twice.length > 0 && <div className="text-warn">More than one transfer for {twice.map(m => monthLabel(m)).join(', ')}. Set the month each one was for.</div>}
            <div className="text-note">{open.length ? `No transfer yet for: ${open.map(m => `${monthLabel(m)}${covered.has(m) ? '' : ' (no statement)'}`).reverse().join(' · ')}` : 'Every month up to now has its transfer.'}</div>
          </div>
        </div>
      )}
      {split && <div className="px-4 py-3 border-t border-line text-xs text-note">Recorded only. The part passed on is not counted in your earnings, in the business spending or in the settlement. The full payment stays in the cash flow, because it left the bank account.</div>}
      {a.note && <div className="px-4 py-3 border-t border-line text-xs text-note">{a.note}</div>}
    </section>
  );
}

/** Amount and date of the transfer for one month, typed straight into the row. Saved on leaving a field; an empty amount removes it. */
function TransferCells({ transfer, month, label, placeholder, rest, currency, onSave }: { transfer?: AgreementTransfer; month: string; label: string; placeholder: string; rest: number; currency: Currency; onSave: (amount: number | null, date: string) => void }) {
  const [amount, setAmount] = useState(transfer ? money(transfer.amount) : '');
  const [date, setDate] = useState(transfer?.date || '');
  const commit = (am: string, d: string) => {
    const v = am.trim() ? parseAmount(am) : null;
    if (am.trim() && !v) return; // not a number: leave as typed
    if ((v || null) === (transfer?.amount ?? null) && d === (transfer?.date || '')) return;
    onSave(v, d);
  };
  return <>
    <td className="px-4 py-1.5"><div className="relative min-w-[9.5rem]"><span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-note pointer-events-none">{currency}</span><input size={1} className="input !h-8 !w-full !pr-11 tnum text-[13px] text-right placeholder:text-note/40" inputMode="decimal" aria-label={`${label}, ${monthLabel(month)}: amount`} placeholder={placeholder} value={amount} onChange={ev => setAmount(ev.target.value)} onBlur={() => commit(amount, date)} onKeyDown={ev => { if (ev.key === 'Enter') (ev.target as HTMLInputElement).blur(); }} /></div></td>
    {/* Ticked = the transfer for this month is recorded; ticking an empty row records the usual amount. */}
    <td className="px-4 py-1.5 text-center"><input type="checkbox" className="w-4 h-4 accent-[rgb(var(--nfi))] align-middle" aria-label={`${label}, ${monthLabel(month)}: paid`} checked={!!transfer} disabled={!transfer && !rest && !parseAmount(amount)}
      onChange={ev => onSave(ev.target.checked ? (parseAmount(amount) || rest) : null, date)} /></td>
    <td className="px-4 py-1.5"><input className="input !h-8 !w-auto text-[13px]" type="date" aria-label={`${label}, ${monthLabel(month)}: transfer date`} value={date} onChange={ev => { setDate(ev.target.value); if (amount.trim()) commit(amount, ev.target.value); }} /></td>
  </>;
}

function AgreementEditor({ agreement, onClose }: { agreement?: Agreement; onClose: () => void }) {
  const { saveItem, deleteItems } = useStore();
  const [a, setA] = useState<Agreement>(agreement || { id: uid('agr'), title: '', kind: 'expense', amount: 0, currency: 'AED', start: monthKey(today()) });
  const [amount, setAmount] = useState(agreement ? String(agreement.amount) : '');
  const [keep, setKeep] = useState(agreement?.keep != null ? String(agreement.keep) : '');
  const text = (k: 'party' | 'match' | 'contractUrl' | 'restLabel' | 'note' | 'end') => ({ value: a[k] || '', onChange: (ev: { target: { value: string } }) => setA({ ...a, [k]: ev.target.value || undefined }) });
  const save = () => {
    const v = parseAmount(amount), k = parseAmount(keep);
    if (!a.title.trim() || !v) return;
    saveItem('agreements', { ...a, title: a.title.trim(), amount: Math.abs(v), keep: a.kind === 'split' && k != null ? Math.abs(k) : undefined, restLabel: a.kind === 'split' ? a.restLabel : undefined });
    onClose();
  };
  return (
    <Modal title={agreement ? 'Edit agreement' : 'Add agreement'} onClose={onClose}>
      <form className="grid grid-cols-2 gap-3" onSubmit={ev => { ev.preventDefault(); save(); }}>
        <label className="label col-span-2">Title<input className="input" value={a.title} onChange={ev => setA({ ...a, title: ev.target.value })} placeholder="Consulting fee" required /></label>
        <div className="label col-span-2">Kind
          <div role="group" aria-label="Kind" className="grid grid-cols-2 gap-1 border border-edge p-1 rounded-lg">
            <button type="button" onClick={() => setA({ ...a, kind: 'expense' })} aria-pressed={a.kind === 'expense'} className={`h-9 rounded-md text-[13px] font-semibold ${a.kind === 'expense' ? 'bg-white/10 text-ink' : 'text-muted'}`}>Business payment</button>
            <button type="button" onClick={() => setA({ ...a, kind: 'split' })} aria-pressed={a.kind === 'split'} className={`h-9 rounded-md text-[13px] font-semibold ${a.kind === 'split' ? 'bg-white/10 text-ink' : 'text-muted'}`}>Transfer with a private part</button>
          </div>
        </div>
        <label className="label">Amount per month<input className="input tnum" inputMode="decimal" value={amount} onChange={ev => setAmount(ev.target.value)} required /></label>
        <label className="label">Currency<select className="input" value={a.currency} onChange={ev => setA({ ...a, currency: ev.target.value as Currency })}>{CURRENCIES.map(c => <option key={c}>{c}</option>)}</select></label>
        {a.kind === 'split' && <>
          <label className="label">You keep per month<input className="input tnum" inputMode="decimal" value={keep} onChange={ev => setKeep(ev.target.value)} /></label>
          <label className="label">The rest is<input className="input" {...text('restLabel')} placeholder="Repayment" /></label>
        </>}
        <label className="label">With<input className="input" {...text('party')} placeholder="Consultant Ltd" /></label>
        <label className="label">Name on the bank statement<input className="input" {...text('match')} placeholder="Consultant" /></label>
        <label className="label">From month<input className="input" type="month" value={a.start} onChange={ev => setA({ ...a, start: ev.target.value })} required /></label>
        <label className="label">Until month (optional)<input className="input" type="month" {...text('end')} /></label>
        <label className="label col-span-2">Link to the contract<input className="input" type="url" {...text('contractUrl')} placeholder="https://drive.google.com/…" /></label>
        <label className="label col-span-2">Note<input className="input" {...text('note')} /></label>
        <div className="col-span-2 flex justify-between gap-2 pt-2">
          {agreement ? <button type="button" className="btn btn-ghost !text-danger" onClick={async () => { if (await ask('Delete this agreement and its recorded transfers?')) { deleteItems('agreements', [agreement.id]); onClose(); } }}>Delete</button> : <span />}
          <div className="flex gap-2"><button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button><button type="submit" className="btn btn-primary">Save</button></div>
        </div>
      </form>
    </Modal>
  );
}
