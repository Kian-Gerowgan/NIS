import { useState } from 'react';
import { useStore } from '../store';
import { CURRENCIES, type Currency, type OpenItem, type SettlementEntry } from '../types';
import { Empty, Icon, Modal, ask } from '../ui';
import { settlement } from '../finance';
import { U } from './Shipments';
import { longDate, money, monthLabel, parseAmount, today, uid } from '../util';

/** The running account between the owner and Nexium, like the owner's balance line in the Excel. */
export function Settlement() {
  const { data } = useStore();
  const s = settlement(data);
  const [entry, setEntry] = useState<SettlementEntry | null | undefined>(undefined);
  const [item, setItem] = useState<OpenItem | null | undefined>(undefined);
  const [showAll, setShowAll] = useState(false);
  const owes = s.balance < 0;
  const ledger = [...s.ledger].reverse();
  const shown = showAll ? ledger : ledger.slice(0, 15);
  const items = data.openItems || [];

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="m-0 text-2xl font-bold">Settlement with Nexium</h1>
        <div className="text-note mt-1">Your commissions minus your private spending on the company account</div>
      </div>

      <section className={`rounded-2xl p-5 sm:p-6 border ${owes ? 'glass glass-danger' : 'glass glass-priv'}`}>
        <div className={`text-[13px] font-semibold ${owes ? 'text-danger' : 'text-priv-strong'}`}>Balance with Nexium</div>
        <div className={`text-3xl sm:text-4xl font-bold tnum mt-1 ${owes ? 'text-danger' : 'text-priv-strong'}`}>{money(s.balance, true)} {s.cur}</div>
        {s.openCommissions > 0 && <div className="text-[13px] text-soft mt-2">+ {money(s.openCommissions)} {s.cur} open commissions not booked yet</div>}
      </section>

      <section className="bg-card border border-line rounded-xl overflow-hidden">
        <table className="w-full border-collapse tnum">
          <tbody>
            {[
              ['Commissions booked', 'from your projects', s.commissions],
              ['Private spending', s.cutoff ? `from the Excel list, before ${longDate(s.cutoff)}` : 'from the Excel list', s.privateExcel],
              ['Private spending', s.cutoff ? `from bank statements, since ${longDate(s.cutoff)}` : 'from bank statements', s.privateBank],
              ['Other lines', 'entered by hand', s.entries],
            ].map(([t, d, v], i) => (
              <tr key={i} className="border-b border-line2">
                <td className="px-4 py-3"><div className="font-semibold">{t as string}</div><div className="text-xs text-note">{d as string}</div></td>
                <td className={`px-4 py-3 text-right font-semibold whitespace-nowrap ${(v as number) < 0 ? 'text-danger' : i === 0 ? 'text-earn-strong' : ''}`}>{money(v as number, true)} {s.cur}</td>
              </tr>
            ))}
            <tr><td className="px-4 py-3 font-bold">Balance</td><td className={`px-4 py-3 text-right font-bold whitespace-nowrap ${s.balance < 0 ? 'text-danger' : ''}`}>{money(s.balance, true)} {s.cur}</td></tr>
          </tbody>
        </table>
      </section>

      <section className="flex flex-col gap-2">
        <div className="flex flex-wrap justify-between items-center gap-2">
          <h2 className="m-0 text-sm font-semibold text-muted">ACCOUNT · NEWEST FIRST</h2>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEntry(null)}>{Icon.plus}Add line</button>
        </div>
        {ledger.length === 0 ? <Empty title="Nothing to settle yet">Upload your Excel and statements under Import, and book commissions under Projects.</Empty> : (
          <div className="bg-card border border-line rounded-xl overflow-x-auto">
            <table className="w-full min-w-[560px] border-collapse text-[13px] tnum">
              <thead><tr className="text-xs text-muted text-left">
                <th className="px-4 py-2.5 font-semibold">Date</th><th className="px-4 py-2.5 font-semibold">Line</th>
                <th className="px-4 py-2.5 font-semibold text-right">Amount</th><th className="px-4 py-2.5 font-semibold text-right">Balance</th>
              </tr></thead>
              <tbody>
                {shown.map((l, i) => {
                  const e = l.kind === 'entry' ? (data.settlementEntries || []).find(x => x.title === l.title && x.date === l.date) : undefined;
                  return (
                    <tr key={i} className={`border-t border-line2 ${e ? 'cursor-pointer hover:bg-sel/40' : ''}`} onClick={() => e && setEntry(e)}>
                      <td className="px-4 py-2.5 text-note whitespace-nowrap">{l.kind === 'private' ? monthLabel(l.date.slice(0, 7)) : longDate(l.date)}</td>
                      <td className="px-4 py-2.5"><div className="font-semibold">{l.title}</div>{l.detail && <div className="text-xs text-note">{l.detail}</div>}</td>
                      <td className={`px-4 py-2.5 text-right font-semibold whitespace-nowrap ${l.amount < 0 ? 'text-danger' : l.kind === 'commission' ? 'text-earn-strong' : ''}`}>{money(l.amount, true)}<U c={s.cur} /></td>
                      <td className={`px-4 py-2.5 text-right whitespace-nowrap ${l.balance < 0 ? 'text-danger/70' : 'text-muted'}`}>{money(l.balance, true)}<U c={s.cur} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {ledger.length > 15 && <div className="px-4 py-2 border-t border-line"><button type="button" className="text-[13px] font-semibold text-biz-text" onClick={() => setShowAll(!showAll)}>{showAll ? 'Show less' : `Show all ${ledger.length} lines`}</button></div>}
          </div>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <div className="flex flex-wrap justify-between items-center gap-2">
          <h2 className="m-0 text-sm font-semibold text-muted">TO BE SETTLED</h2>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setItem(null)}>{Icon.plus}Add item</button>
        </div>
        {items.length === 0 ? <div className="bg-card border border-line rounded-xl p-4 text-[13px] text-note">Open points, e.g. “Supplier invoice passed on to the customer, 1,000.00 USD, to invoice”.</div> : (
          <div className="bg-card border border-line rounded-xl overflow-hidden">
            {[...items].sort((a, b) => Number(!!a.done) - Number(!!b.done)).map(it => (
              <button type="button" key={it.id} onClick={() => setItem(it)} className={`w-full flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-line last:border-0 text-left hover:bg-sel/40 ${it.done ? 'opacity-50' : ''}`}>
                <span className="min-w-0"><span className={`block font-semibold ${it.done ? 'line-through' : ''}`}>{it.title}</span><span className="block text-xs text-note">{[it.date && longDate(it.date), it.note].filter(Boolean).join(' · ')}</span></span>
                <span className="font-semibold tnum whitespace-nowrap">{money(it.amount)} {it.currency}</span>
              </button>
            ))}
          </div>
        )}
      </section>

      {entry !== undefined && <EntryEditor entry={entry || undefined} cur={s.cur} onClose={() => setEntry(undefined)} />}
      {item !== undefined && <ItemEditor item={item || undefined} cur={s.cur} onClose={() => setItem(undefined)} />}
    </div>
  );
}

function EntryEditor({ entry, cur, onClose }: { entry?: SettlementEntry; cur: Currency; onClose: () => void }) {
  const { saveItem, deleteItems } = useStore();
  const [e, setE] = useState<SettlementEntry>(entry || { id: uid('set'), date: today(), title: '', amount: 0, currency: cur });
  const [dir, setDir] = useState<'plus' | 'minus'>(entry && entry.amount < 0 ? 'minus' : 'plus');
  const [amount, setAmount] = useState(entry ? String(Math.abs(entry.amount)) : '');
  return (
    <Modal title={entry ? 'Edit line' : 'Add line'} onClose={onClose}>
      <form className="grid grid-cols-2 gap-3" onSubmit={ev => { ev.preventDefault(); const a = parseAmount(amount); if (e.title.trim() && a) { saveItem('settlementEntries', { ...e, title: e.title.trim(), amount: (dir === 'plus' ? 1 : -1) * Math.abs(a) }); onClose(); } }}>
        <label className="label col-span-2">What<input className="input" value={e.title} onChange={ev => setE({ ...e, title: ev.target.value })} placeholder="Cash received" required /></label>
        <div className="label col-span-2">Direction
          <div role="group" aria-label="Direction" className="grid grid-cols-2 gap-1 border border-edge p-1 rounded-lg">
            <button type="button" onClick={() => setDir('plus')} aria-pressed={dir === 'plus'} className={`h-9 rounded-md text-[13px] font-semibold ${dir === 'plus' ? 'bg-white/10 text-pos' : 'text-muted'}`}>+ Nexium owes me more</button>
            <button type="button" onClick={() => setDir('minus')} aria-pressed={dir === 'minus'} className={`h-9 rounded-md text-[13px] font-semibold ${dir === 'minus' ? 'bg-white/10 text-ink' : 'text-muted'}`}>− I received / owe</button>
          </div>
        </div>
        <label className="label">Amount<input className="input tnum" inputMode="decimal" value={amount} onChange={ev => setAmount(ev.target.value)} required /></label>
        <label className="label">Currency<select className="input" value={e.currency} onChange={ev => setE({ ...e, currency: ev.target.value as Currency })}>{CURRENCIES.map(c => <option key={c}>{c}</option>)}</select></label>
        <label className="label">Date<input className="input" type="date" value={e.date} onChange={ev => setE({ ...e, date: ev.target.value })} required /></label>
        <label className="label">Note<input className="input" value={e.note || ''} onChange={ev => setE({ ...e, note: ev.target.value || undefined })} /></label>
        <div className="col-span-2 flex justify-between gap-2 pt-2">
          {entry ? <button type="button" className="btn btn-ghost !text-danger" onClick={async () => { if (await ask('Delete this line?')) { deleteItems('settlementEntries', [entry.id]); onClose(); } }}>Delete</button> : <span />}
          <div className="flex gap-2"><button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button><button type="submit" className="btn btn-primary">Save</button></div>
        </div>
      </form>
    </Modal>
  );
}

function ItemEditor({ item, cur, onClose }: { item?: OpenItem; cur: Currency; onClose: () => void }) {
  const { saveItem, deleteItems } = useStore();
  const [it, setIt] = useState<OpenItem>(item || { id: uid('open'), title: '', amount: 0, currency: cur, date: today() });
  const [amount, setAmount] = useState(item ? String(item.amount) : '');
  return (
    <Modal title={item ? 'Edit item' : 'Add item to settle'} onClose={onClose}>
      <form className="grid grid-cols-2 gap-3" onSubmit={ev => { ev.preventDefault(); const a = parseAmount(amount); if (it.title.trim() && a != null) { saveItem('openItems', { ...it, title: it.title.trim(), amount: a }); onClose(); } }}>
        <label className="label col-span-2">What<input className="input" value={it.title} onChange={ev => setIt({ ...it, title: ev.target.value })} placeholder="Payment made for a partner" required /></label>
        <label className="label">Amount<input className="input tnum" inputMode="decimal" value={amount} onChange={ev => setAmount(ev.target.value)} required /></label>
        <label className="label">Currency<select className="input" value={it.currency} onChange={ev => setIt({ ...it, currency: ev.target.value as Currency })}>{CURRENCIES.map(c => <option key={c}>{c}</option>)}</select></label>
        <label className="label">Date<input className="input" type="date" value={it.date || ''} onChange={ev => setIt({ ...it, date: ev.target.value || undefined })} /></label>
        <label className="label">Note<input className="input" value={it.note || ''} onChange={ev => setIt({ ...it, note: ev.target.value || undefined })} /></label>
        <label className="col-span-2 flex items-center gap-2 text-[13px] text-soft"><input type="checkbox" className="w-4 h-4" checked={!!it.done} onChange={ev => setIt({ ...it, done: ev.target.checked || undefined })} />Settled</label>
        <div className="col-span-2 flex justify-between gap-2 pt-2">
          {item ? <button type="button" className="btn btn-ghost !text-danger" onClick={async () => { if (await ask('Delete this item?')) { deleteItems('openItems', [item.id]); onClose(); } }}>Delete</button> : <span />}
          <div className="flex gap-2"><button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button><button type="submit" className="btn btn-primary">Save</button></div>
        </div>
      </form>
    </Modal>
  );
}
