import { useState } from 'react';
import { useStore } from '../store';
import { CURRENCIES, type Currency, type Tx } from '../types';
import { Modal, TypeToggle, ask } from '../ui';
import { parseAmount, today, uid } from '../util';

/** Add or edit one transaction. */
export function TxEditor({ tx, onClose }: { tx?: Tx; onClose: () => void }) {
  const { data, saveTx, deleteTxs } = useStore();
  const first = data.accounts[0];
  const [t, setT] = useState<Tx>(tx || { id: uid('tx'), date: today(), accountId: first?.id || '', counterparty: '', amount: 0, currency: first?.currency || 'AED', type: first?.defaultType || 'U', source: 'manual' });
  const [amountText, setAmountText] = useState(tx ? String(Math.abs(tx.amount)) : '');
  const [dir, setDir] = useState<'out' | 'in'>(tx && tx.amount > 0 ? 'in' : 'out');
  const [charged, setCharged] = useState(tx?.chargedAed != null ? String(Math.abs(tx.chargedAed)) : '');
  const [txFee, setTxFee] = useState(tx?.txFee ? String(tx.txFee) : '');
  const [fxFee, setFxFee] = useState(tx?.fxFee ? String(tx.fxFee) : '');
  const acc = data.accounts.find(a => a.id === t.accountId);
  const up = (p: Partial<Tx>) => setT(x => ({ ...x, ...p }));

  const amount = parseAmount(amountText);
  const valid = !!t.counterparty.trim() && amount != null && amount !== 0 && !!t.date && !!t.accountId;

  const save = () => {
    if (!valid) return;
    const sign = dir === 'out' ? -1 : 1;
    const ch = parseAmount(charged);
    saveTx({
      ...t, counterparty: t.counterparty.trim(), amount: sign * Math.abs(amount!),
      typeBy: !tx || t.type !== tx.type ? 'manual' : t.typeBy,
      chargedAed: ch != null && t.currency !== 'AED' ? sign * Math.abs(ch) : undefined,
      txFee: parseAmount(txFee) ? Math.abs(parseAmount(txFee)!) : undefined,
      fxFee: parseAmount(fxFee) ? Math.abs(parseAmount(fxFee)!) : undefined,
      note: t.note?.trim() || undefined, pi: t.pi?.trim() || undefined,
    });
    onClose();
  };

  return (
    <Modal title={tx ? 'Edit transaction' : 'Add transaction'} onClose={onClose}>
      <form className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); save(); }}>
        <div className="flex justify-between items-center gap-3">
          <span className="text-sm font-semibold">Business or private?</span>
          <TypeToggle type={t.type} onChange={type => up({ type })} size="lg" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className="label">Date<input className="input" type="date" value={t.date} onChange={e => up({ date: e.target.value })} required /></label>
          <label className="label">Account
            <select className="input" value={t.accountId} onChange={e => { const a = data.accounts.find(x => x.id === e.target.value); up({ accountId: e.target.value, currency: a?.currency || t.currency }); }}>
              {data.accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
          <label className="label col-span-2">Counterparty<input className="input" value={t.counterparty} onChange={e => up({ counterparty: e.target.value })} placeholder="Who paid or got paid" required /></label>
          <div className="label col-span-2">Amount
            <div className="flex gap-2">
              <div role="group" aria-label="Direction" className="flex border border-edge rounded-lg p-1 gap-1 flex-none">
                <button type="button" onClick={() => setDir('out')} aria-pressed={dir === 'out'} className={`px-3 rounded-md text-[13px] font-semibold ${dir === 'out' ? 'bg-white/10 text-ink' : 'text-muted'}`}>Out</button>
                <button type="button" onClick={() => setDir('in')} aria-pressed={dir === 'in'} className={`px-3 rounded-md text-[13px] font-semibold ${dir === 'in' ? 'bg-white/10 text-pos' : 'text-muted'}`}>In</button>
              </div>
              <input className="input tnum" inputMode="decimal" value={amountText} onChange={e => setAmountText(e.target.value)} placeholder="0.00" aria-label="Amount" />
              <select className="input !w-24 flex-none" value={t.currency} onChange={e => up({ currency: e.target.value as Currency })} aria-label="Currency">
                {CURRENCIES.map(c => <option key={c}>{c}</option>)}
              </select>
            </div>
          </div>
          {t.currency !== 'AED' && acc?.currency === 'AED' && (
            <label className="label col-span-2">Charged in AED (from the statement)<input className="input tnum" inputMode="decimal" value={charged} onChange={e => setCharged(e.target.value)} placeholder="What the bank took in AED" /></label>
          )}
          <label className="label">Transfer fee (AED)<input className="input tnum" inputMode="decimal" value={txFee} onChange={e => setTxFee(e.target.value)} placeholder="0.00" /></label>
          <label className="label">Exchange fee (AED)<input className="input tnum" inputMode="decimal" value={fxFee} onChange={e => setFxFee(e.target.value)} placeholder="0.00" /></label>
          <label className="label">PI / Invoice #<input className="input" value={t.pi || ''} onChange={e => up({ pi: e.target.value })} /></label>
          <label className="label">Comment<input className="input" value={t.note || ''} onChange={e => up({ note: e.target.value })} /></label>
        </div>
        <div className="flex justify-between gap-2 pt-1">
          {tx ? <button type="button" className="btn btn-ghost !text-danger" onClick={async () => { if (await ask('Delete this transaction?')) { deleteTxs([tx.id]); onClose(); } }}>Delete</button> : <span />}
          <div className="flex gap-2">
            <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={!valid}>Save</button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
