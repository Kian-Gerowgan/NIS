import { useState } from 'react';
import { useStore } from '../store';
import { CURRENCIES, type Account, type Currency } from '../types';
import { Modal, fmtAed, ask } from '../ui';
import { longDate, money, parseAmount, toAed, today, uid } from '../util';
import { BANKS, bankOf } from '../banks';

const BANK_LABEL: Record<string, string> = { NBD: 'Emirates NBD' };

export function Accounts() {
  const { data } = useStore();
  const [edit, setEdit] = useState<Account | null | undefined>(undefined);
  const banks = data.accounts.filter(a => a.balance != null && !a.closed);
  const total = banks.reduce((s, a) => s + toAed(a.balance!, a.currency, data.settings.rates), 0);
  const newest = banks.reduce((d, a) => (a.balanceDate && a.balanceDate > d ? a.balanceDate : d), '');

  // One column per bank, its accounts below each other; a card sits with the bank it draws from.
  const groupOf = (a: Account) => bankOf(a) || bankOf(data.accounts.find(x => x.id === a.fundingAccountId) || a) || 'Other';
  const order = [...BANKS, 'Other'] as string[];
  const groups = order
    .map(b => ({ bank: b, list: data.accounts.filter(a => groupOf(a) === b).sort((x, y) => CURRENCIES.indexOf(x.currency) - CURRENCIES.indexOf(y.currency)) }))
    .filter(g => g.list.length);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="m-0 text-2xl font-bold">Accounts</h1>
          <div className="text-note mt-1">Balances come from the latest statement of each account</div>
        </div>
        <button type="button" className="btn btn-ghost" onClick={() => setEdit(null)}>Add account</button>
      </div>

      <div className="grid gap-x-3 gap-y-5 items-start grid-cols-[repeat(auto-fit,minmax(15rem,1fr))]">
        {groups.map(g => (
          <div key={g.bank} className="flex flex-col gap-3">
            <div className="text-[13px] font-semibold text-soft">{BANK_LABEL[g.bank] || g.bank}</div>
        {g.list.map(a => {
          const stale = a.balanceDate && newest && a.balanceDate < newest;
          const funding = data.accounts.find(x => x.id === a.fundingAccountId);
          return (
            <button type="button" key={a.id} onClick={() => setEdit(a)} className="text-left bg-card border border-line rounded-xl p-4 hover:border-edge flex flex-col gap-1 min-h-[111px]">
              <div className="flex justify-between gap-2"><span className="text-[13px] text-soft">{a.name}{a.closed ? ' · closed' : ''}</span><span className="text-xs text-note">{a.kind === 'card' ? 'Card' : a.currency}</span></div>
              {a.balance != null ? (
                <>
                  <div className="kpi-value">{money(a.balance)} {a.currency}</div>
                  <div className="text-xs font-medium text-priv-strong">as of {a.balanceDate ? longDate(a.balanceDate) : '—'}{stale ? ' · statement older' : ''}</div>
                </>
              ) : (
                <div className="text-[13px] text-note">{a.kind === 'card' ? `Draws from ${funding?.name || 'a bank account'}` : 'No balance yet'}</div>
              )}            </button>
          );
        })}
          </div>
        ))}
      </div>

      {banks.length > 0 && (
        <div className="bg-card border border-line rounded-xl p-4 flex flex-wrap justify-between items-baseline gap-2">
          <span className="text-note">Total ≈ in AED</span>
          <span className="kpi-value">{fmtAed(total)}</span>
          <span className="w-full text-xs text-note">Converted with the rates in Settings ({data.settings.ratesDate ? longDate(data.settings.ratesDate) : 'not dated'})</span>
        </div>
      )}

      {edit !== undefined && <AccountEditor acc={edit || undefined} onClose={() => setEdit(undefined)} />}
    </div>
  );
}

function AccountEditor({ acc, onClose }: { acc?: Account; onClose: () => void }) {
  const { data, saveAccount, deleteAccount } = useStore();
  const [a, setA] = useState<Account>(acc || { id: uid('acc'), name: '', currency: 'AED', kind: 'bank', defaultType: 'B' });
  const [bal, setBal] = useState(acc?.balance != null ? String(acc.balance) : '');
  const used = !!acc && data.transactions.some(t => t.accountId === acc.id);
  const up = (p: Partial<Account>) => setA(x => ({ ...x, ...p }));
  const save = () => {
    const b = parseAmount(bal);
    saveAccount({ ...a, name: a.name.trim(), balance: b ?? undefined, balanceDate: b != null ? a.balanceDate || today() : undefined });
    onClose();
  };
  return (
    <Modal title={acc ? 'Edit account' : 'Add account'} onClose={onClose}>
      <form className="grid grid-cols-2 gap-3" onSubmit={e => { e.preventDefault(); if (a.name.trim()) save(); }}>
        <label className="label col-span-2">Name<input className="input" value={a.name} onChange={e => up({ name: e.target.value })} required /></label>
        <label className="label">Kind
          <select className="input" value={a.kind} onChange={e => { const kind = e.target.value as Account['kind']; up({ kind, defaultType: kind === 'card' ? 'U' : 'B' }); }}><option value="bank">Bank account</option><option value="card">Card</option></select>
        </label>
        <label className="label">Currency
          <select className="input" value={a.currency} onChange={e => up({ currency: e.target.value as Currency })}>{CURRENCIES.map(c => <option key={c}>{c}</option>)}</select>
        </label>
        <label className="label">Balance<input className="input tnum" inputMode="decimal" value={bal} onChange={e => setBal(e.target.value)} placeholder="—" /></label>
        <label className="label">as of<input className="input" type="date" value={a.balanceDate || ''} onChange={e => up({ balanceDate: e.target.value || undefined })} /></label>
        <label className="label col-span-2">Bank
          <select className="input" value={a.bank || ''} onChange={e => up({ bank: e.target.value || undefined })}>
            <option value="">—</option><option value="NBD">Emirates NBD</option><option value="UBL">UBL</option><option value="Wio">Wio</option>
          </select>
        </label>
        <label className="col-span-2 flex items-center gap-2 text-[13px] text-soft"><input type="checkbox" className="w-4 h-4" checked={!!a.closed} onChange={e => up({ closed: e.target.checked || undefined })} />Closed account (kept for its transactions, left out of the balances)</label>
        {a.kind === 'card' && (
          <label className="label col-span-2">Draws from
            <select className="input" value={a.fundingAccountId || ''} onChange={e => up({ fundingAccountId: e.target.value || undefined })}>
              <option value="">—</option>{data.accounts.filter(x => x.kind === 'bank').map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
        )}
        <div className="col-span-2 flex justify-between gap-2 pt-2">
          {acc ? <button type="button" className="btn btn-ghost !text-danger" disabled={used} title={used ? 'Has transactions' : ''} onClick={async () => { if (await ask(`Delete ${acc.name}?`)) { deleteAccount(acc.id); onClose(); } }}>Delete</button> : <span />}
          <div className="flex gap-2"><button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button><button type="submit" className="btn btn-primary">Save</button></div>
        </div>
      </form>
    </Modal>
  );
}
