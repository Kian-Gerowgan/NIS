import { useState } from 'react';
import { useStore } from '../store';
import { ask, Empty } from '../ui';
import { invoiceIssues } from '../invoiceChecks';
import { InvoiceEditor } from './Invoices';
import type { InvoiceRecord } from '../types';
import { money } from '../util';

/** Review › Entries to fix: invoices in the app that look wrong, each with what is wrong. Fix opens the invoice; "It is right" takes the line off for good. */
export function InvoiceFixes() {
  const { data, saveItem, deleteItems, patchSettings } = useStore();
  const issues = invoiceIssues(data);
  const [draft, setDraft] = useState<{ key: string; i: InvoiceRecord } | null>(null);

  if (!issues.length) return <Empty title="Nothing to fix">No invoice in the app looks wrong.</Empty>;

  const isRight = (key: string) => { patchSettings(s => ({ checkedInvoices: [...new Set([...(s.checkedInvoices || []), key])] })); if (draft?.key === key) setDraft(null); };
  const cell = 'px-2 py-3 border-t border-line2 align-top';
  return (
    <section className="bg-card border border-line rounded-xl overflow-hidden">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-4 py-2.5 border-b border-line">
        <div className="text-base font-bold">Entries to fix</div>
        <div className="text-[13px] text-note">Invoices in the app that look wrong · correct them, or say that they are right</div>
      </div>
      <div className="overflow-auto">
        <table className="w-full min-w-[760px] border-collapse text-[13px] [&_tr>*:first-child]:pl-4 [&_tr>*:last-child]:pr-3">
          <thead><tr className="text-left text-xs text-muted">
            <th className="px-2 py-2.5">Invoice</th>
            <th className="px-2 py-2.5">What looks wrong</th>
            <th className="px-2 py-2.5 text-right">Gross</th>
            <th className="px-2 py-2.5"><span className="sr-only">Actions</span></th>
          </tr></thead>
          <tbody>
            {issues.map(({ key, invoice: i, text }) => {
              const open = draft?.key === key;
              return [
                <tr key={key} className={open ? 'bg-sel' : ''}>
                  <td className={cell}>
                    <div className="font-semibold break-words">{i.party || 'No name'}</div>
                    <div className="text-xs text-note mt-0.5">{i.number || 'no number'} · {i.side === 'debitor' ? 'Debitor' : 'Creditor'}</div>
                  </td>
                  <td className={`${cell} text-warn`}>{text}</td>
                  <td className={`${cell} text-right tnum whitespace-nowrap`}>{money(i.gross)} {i.currency}</td>
                  <td className={`${cell} text-right whitespace-nowrap`}>
                    <button type="button" className="btn btn-ghost btn-sm mr-2" title="The entry is correct: this line is not shown again" onClick={() => isRight(key)}>It is right</button>
                    <button type="button" className="btn btn-primary btn-sm" aria-expanded={open} onClick={() => setDraft(open ? null : { key, i })}>{open ? 'Close' : 'Fix'}</button>
                  </td>
                </tr>,
                open && draft && (
                  <tr key={`${key}-edit`}><td colSpan={4} className="p-4 border-t border-line2 bg-sel/40">
                    <InvoiceEditor i={draft.i} set={x => setDraft({ key, i: x })} isNew={false} onCancel={() => setDraft(null)}
                      onSave={() => { saveItem('invoiceBook', { ...draft.i, party: draft.i.party.trim(), number: draft.i.number.trim() }); setDraft(null); }}
                      onDelete={async () => { if (await ask(`Delete invoice ${draft.i.number || 'without number'} · ${draft.i.party} · ${money(draft.i.gross)} ${draft.i.currency}?`)) { deleteItems('invoiceBook', [draft.i.id]); setDraft(null); } }} />
                  </td></tr>
                ),
              ];
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
