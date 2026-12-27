import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../store';
import { Amount, Empty } from '../ui';
import { InvoiceInbox } from './InvoiceInbox';
import { InvoiceFixes } from './InvoiceFixes';
import { invoiceIssues } from '../invoiceChecks';
import { REVIEW_SEGMENT } from './InvoiceFetchPanel';
import { aed, longDate, money, norm, shortDate } from '../util';
import type { Page } from '../App';

type Segment = 'transactions' | 'invoices' | 'fixes';
const TITLE: Record<Segment, string> = { transactions: 'Transactions', invoices: 'Invoices', fixes: 'Entries to fix' };
const wanted = (): Segment | null => { try { const s = sessionStorage.getItem(REVIEW_SEGMENT); sessionStorage.removeItem(REVIEW_SEGMENT); return s === 'invoices' ? s : null; } catch { return null; } };

/** Review: what waits for a decision. Transactions to sort into business or private, and invoices read from new files. */
export function Review({ go }: { go: (p: Page) => void }) {
  const { data } = useStore();
  const tx = data.transactions.filter(t => t.type === 'U').length;
  const inv = (data.settings.invoiceInbox || []).length;
  const fixes = useMemo(() => invoiceIssues(data).length, [data.invoiceBook, data.settings.checkedInvoices]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Nothing chosen: the page shows only the two things to review, each with its number. */
  const [seg, setSeg] = useState<Segment | null>(wanted);
  useEffect(() => {
    const on = () => { const s = wanted(); if (s) setSeg(s); };
    window.addEventListener(REVIEW_SEGMENT, on);
    return () => window.removeEventListener(REVIEW_SEGMENT, on);
  }, []);
  const options: { v: Segment; label: string; n: number; hint: string }[] = [
    { v: 'transactions', label: 'Transactions', n: tx, hint: 'business or private' },
    { v: 'invoices', label: 'Invoices', n: inv, hint: 'new files to check' },
    { v: 'fixes', label: 'Entries to fix', n: fixes, hint: 'invoices that look wrong' },
  ];
  if (!seg) {
    return (
      <div className="flex flex-col gap-5">
        <h1 className="m-0 text-2xl font-bold">Review</h1>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {options.map(o => (
            <button key={o.v} type="button" onClick={() => setSeg(o.v)} className="bg-card border border-line rounded-xl p-5 text-left flex items-center justify-between gap-4 hover:bg-sel/50">
              <span className="min-w-0">
                <span className="block text-base font-bold">{o.label}</span>
                <span className="block text-[13px] text-note mt-1">{o.n ? o.hint : 'nothing to review'}</span>
              </span>
              <span className={`text-3xl font-bold tnum ${o.n ? 'text-ink' : 'text-muted'}`}>{o.n}</span>
            </button>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="m-0 text-2xl font-bold">Review · {TITLE[seg]}</h1>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSeg(null)}>‹ Back to Review</button>
      </div>
      {seg === 'invoices' ? <InvoiceInbox /> : seg === 'fixes' ? <InvoiceFixes /> : <TransactionReview go={go} />}
    </div>
  );
}

/** One unassigned transaction at a time: Business or Private, with the fee breakdown. Keys: B, P, ←/→. */
function TransactionReview({ go }: { go: (p: Page) => void }) {
  const { data, setType, patchTx, addRule } = useStore();
  const queue = useMemo(() => data.transactions.filter(t => t.type === 'U').sort((a, b) => (a.date < b.date ? 1 : -1)), [data.transactions]);
  const [selId, setSelId] = useState<string | null>(null);
  const [remember, setRemember] = useState(false);
  const cur = queue.find(t => t.id === selId) || queue[0];
  const idx = cur ? queue.indexOf(cur) : -1;
  const acc = data.accounts.find(a => a.id === cur?.accountId);
  const decided = data.transactions.length - queue.length;
  // Other open transactions with the same counterparty and direction: they follow this choice automatically.
  const same = cur ? queue.filter(t => t.id !== cur.id && norm(t.counterparty) === norm(cur.counterparty) && (t.amount < 0) === (cur.amount < 0)).length : 0;

  const decide = (type: 'B' | 'P') => {
    if (!cur) return;
    const next = queue[idx + 1] || queue[idx - 1];
    if (remember) addRule(cur.counterparty, type);
    setType([cur.id], type);
    setSelId(next && next.id !== cur.id ? next.id : null);
    setRemember(false);
  };

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'SELECT') return;
      if (e.key === 'b' || e.key === 'B') decide('B');
      else if (e.key === 'p' || e.key === 'P') decide('P');
      else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { if (queue[idx + 1]) setSelId(queue[idx + 1].id); }
      else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { if (queue[idx - 1]) setSelId(queue[idx - 1].id); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  if (!cur) {
    return (
      <div className="flex flex-col gap-5">
        <Empty title="All caught up">Every transaction is marked business or private.
          <div className="mt-4"><button type="button" className="btn btn-primary" onClick={() => go('transactions')}>Back to transactions</button></div>
        </Empty>
      </div>
    );
  }

  const total = aed(cur, data.settings.rates) - (cur.txFee || 0) - (cur.fxFee || 0);
  const rate = cur.chargedAed != null && cur.currency !== 'AED' ? Math.abs(cur.chargedAed / cur.amount) : null;

  return (
    <div className="flex flex-col gap-5">
      <div className="text-note -mt-2">Business or private? {queue.length} left</div>
      <div className="h-1.5 rounded bg-inset overflow-hidden"><div className="h-full bg-ink" style={{ width: `${Math.round(decided / Math.max(1, data.transactions.length) * 100)}%` }} /></div>

      <div className="flex flex-wrap gap-5 items-start">
        <section aria-label="Queue" className="hidden md:block flex-[1_1_300px] max-w-full bg-card border border-line rounded-xl overflow-hidden">
          <div className="px-3.5 py-3 text-xs font-semibold text-muted border-b border-line">NEEDS A DECISION · {queue.length}</div>
          <div className="max-h-[560px] overflow-auto">
            {queue.map(t => (
              <button type="button" key={t.id} onClick={() => setSelId(t.id)}
                className={`w-full flex items-center justify-between gap-3 px-3.5 py-3 border-b border-line text-left ${t.id === cur.id ? 'bg-sel' : 'hover:bg-sel/50'}`}>
                <span className="min-w-0"><span className="block font-semibold truncate">{t.counterparty}</span><span className="block text-xs text-note">{shortDate(t.date)} · {data.accounts.find(a => a.id === t.accountId)?.name}</span></span>
                <span className="font-semibold tnum whitespace-nowrap">{money(t.amount, true)} {t.currency}</span>
              </button>
            ))}
          </div>
        </section>

        <section aria-label="Transaction" className="flex-[999_1_520px] min-w-0 bg-card border border-line rounded-2xl p-5 sm:p-7 flex flex-col gap-6">
          <div className="flex flex-wrap justify-between gap-4">
            <div className="min-w-0">
              <div className="text-[13px] text-note">{longDate(cur.date)} · {acc?.name}</div>
              <h2 className="mt-1.5 mb-0 text-2xl sm:text-[28px] font-bold break-words">{cur.counterparty}</h2>
              {cur.note && <div className="text-[13px] text-note mt-1">{cur.note}</div>}
            </div>
            <div className="text-right text-2xl sm:text-[30px]"><Amount t={cur} /></div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-line border border-line rounded-xl overflow-hidden">
            {[
              ['FX rate', rate ? `1 ${cur.currency} = ${rate.toFixed(4)} AED` : '—'],
              ['Converted', `${money(Math.abs(aed(cur, data.settings.rates)))} AED`],
              ['Exchange fee', `${money(cur.fxFee || 0)} AED`],
              ['Transfer fee', `${money(cur.txFee || 0)} AED`],
            ].map(([l, v]) => (
              <div key={l} className="bg-card p-3.5"><div className="text-xs text-note">{l}</div><div className="font-semibold mt-1 tnum">{v}</div></div>
            ))}
          </div>
          <div className="text-[13px] text-note -mt-3">Total charged {money(Math.abs(total))} AED incl. fees</div>

          <div>
            <div className="grid grid-cols-2 gap-3">
              <button type="button" onClick={() => decide('B')} className="h-[76px] sm:h-[88px] rounded-2xl bg-biz text-ink text-xl font-bold flex flex-col items-center justify-center gap-1">Business<span className="hidden sm:block text-xs font-medium text-biz-strong">Press B</span></button>
              <button type="button" onClick={() => decide('P')} className="h-[76px] sm:h-[88px] rounded-2xl bg-priv/55 border border-priv/70 text-ink text-xl font-bold flex flex-col items-center justify-center gap-1">Private<span className="hidden sm:block text-xs font-medium text-priv-strong">Press P</span></button>
            </div>
            <div className="mt-3 text-[13px] text-note">
              {same > 0 ? <>The {same} other open “{cur.counterparty}” {same === 1 ? 'payment follows' : 'payments follow'} your choice, and so will future ones.</> : <>Future “{cur.counterparty}” payments will follow your choice.</>}
              {' '}If you ever choose differently for this name, the app asks you again.
            </div>
            <label className="flex items-center gap-2 mt-2 text-[13px] text-soft">
              <input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} className="w-4 h-4" />
              Always – even if the Excel list says otherwise
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="label">Counterparty<input className="input" value={cur.counterparty} onChange={e => patchTx(cur.id, { counterparty: e.target.value })} /></label>
            <label className="label">PI / Invoice #<input className="input" value={cur.pi || ''} onChange={e => patchTx(cur.id, { pi: e.target.value || undefined })} placeholder="Optional" /></label>
            <label className="label sm:col-span-2">Comment<input className="input" value={cur.note || ''} onChange={e => patchTx(cur.id, { note: e.target.value || undefined })} placeholder="e.g. office supplies" /></label>
          </div>

          <div className="flex justify-between items-center text-[13px] text-muted border-t border-line pt-4">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => queue[idx + 1] && setSelId(queue[idx + 1].id)} disabled={!queue[idx + 1]}>Skip for now</button>
            <span>{idx + 1} of {queue.length}</span>
          </div>
        </section>
      </div>
    </div>
  );
}
