import { useMemo, useRef, useState } from 'react';
import { useStore } from '../store';
import { typeFor } from '../classify';
import { accountFrom, duplicateFinder, readStatement, type NewAccount } from '../banks';
import type { Account, Deal, Project, Statement, Tx } from '../types';
import { Empty, TypeMark, ask } from '../ui';
import { dupKey, longDate, money, shortDate, today, uid } from '../util';
import {
  ROLES, ROLE_LABEL, defaultGroupTypes, defaultTargets, detectColumns, detectHeader, detectLedger, isWio, loadFile, parseCommissions, parseGeneric, parseLedger, parsePdf, parseReference, parseWio,
  type ColumnMap, type Draft, type GroupTarget, type LedgerLayout, type Loaded, type Role,
} from '../importers';
import { matchAll, rematch } from '../match';
import type { Page } from '../App';
import { FetchPanel } from './FetchPanel';

export function Import({ go }: { go: (p: Page) => void }) {
  const { data, addTxs, saveAccount, deleteStatement, setReference, sync } = useStore();
  const [file, setFile] = useState<File | null>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const open = async (f: File, sheet?: string) => {
    setError(null); setDone(null); setBusy(true);
    try { setLoaded(await loadFile(f, sheet)); setFile(f); }
    catch (e: any) { setError(`Could not read ${f.name}: ${e?.message || e}`); setLoaded(null); }
    finally { setBusy(false); }
  };

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1 className="m-0 text-2xl font-bold">Import</h1>
        <div className="text-note mt-1">Bank statements (PDF, CSV, Excel) or your existing Excel ledger</div>
      </div>

      {!loaded && <FetchPanel go={go} />}

      {!loaded && (
        <div
          onDragOver={e => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
          onDrop={e => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files[0]; if (f) open(f); }}
          className={`border-[1.5px] border-dashed rounded-2xl p-10 text-center flex flex-col items-center gap-3 ${drag ? 'border-biz-text bg-biz-tint' : 'border-dash bg-card'}`}>
          <div className="font-semibold text-base">Drop a statement here</div>
          <div className="text-note text-[13px]">Wio or Emirates NBD statement (PDF) · CSV / Excel exports · or your Excel ledger as business / private list</div>
          <button type="button" className="btn btn-primary mt-2" onClick={() => input.current?.click()} disabled={busy}>{busy ? 'Reading…' : 'Choose file'}</button>
          <input ref={input} type="file" accept=".pdf,.csv,.txt,.xlsx,.xls,application/pdf" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) open(f); e.target.value = ''; }} />
        </div>
      )}
      {error && <div className="bg-card border border-danger/60 text-danger rounded-xl p-4">{error}</div>}
      {done && <div className="bg-card border border-pos/50 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3"><span>{done}</span><button type="button" className="btn btn-primary btn-sm" onClick={() => go(data.transactions.some(t => t.type === 'U') ? 'review' : 'transactions')}>{data.transactions.some(t => t.type === 'U') ? 'Review now' : 'Show transactions'}</button></div>}

      {loaded && file && loaded.kind === 'table' && detectLedger(loaded.rows) && (
        <ReferencePanel file={file} rows={loaded.rows} layout={detectLedger(loaded.rows)!}
          onCancel={() => { setLoaded(null); setFile(null); }}
          onDone={msg => { setDone(msg); setLoaded(null); setFile(null); }} />
      )}

      {loaded && file && !(loaded.kind === 'table' && detectLedger(loaded.rows)) && (
        <Preview key={file.name + (loaded.kind === 'table' ? loaded.sheet : '')} file={file} loaded={loaded} accounts={data.accounts}
          onSheet={s => open(file, s)}
          onCancel={() => { setLoaded(null); setFile(null); }}
          onImport={async (drafts, balances) => {
            setBusy(true);
            let driveFileId: string | undefined;
            try { driveFileId = await sync.uploadStatement(file); } catch { /* keep importing; the file just isn't stored in Drive */ }
            const st: Statement = { id: uid('st'), name: file.name, importedAt: new Date().toISOString(), count: drafts.length, driveFileId, accountId: drafts[0]?.accountId };
            const txs: Tx[] = drafts.map(d => {
              const acc = data.accounts.find(a => a.id === d.accountId);
              return {
                id: uid('tx'), date: d.date, accountId: d.accountId, counterparty: d.counterparty, note: d.note, pi: d.pi,
                amount: d.amount, currency: d.currency, chargedAed: d.chargedAed,
                ...(d.fee ? (acc?.kind === 'card' ? { fxFee: d.fee } : { txFee: d.fee }) : {}),
                ...(d.txFee ? { txFee: d.txFee } : {}), ...(d.fxFee ? { fxFee: d.fxFee } : {}), ...(d.feeNative ? { feeNative: d.feeNative } : {}),
                ...(d.ref ? { ref: d.ref } : {}), ...(d.internal ? { internal: true } : {}),
                ...(d.internal ? { type: 'B' as const, typeBy: 'auto' as const } : typeFor(d, acc, data)), statementId: st.id, source: 'import',
              };
            });
            const used = new Set(data.transactions.map(t => t.refId).filter(Boolean) as string[]);
            const ms = new Map(matchAll(txs, data.reference || [], used).map(m => [m.txId, m]));
            addTxs(txs, st);
            balances.forEach(b => { const a = data.accounts.find(x => x.id === b.accountId); if (a && (!a.balanceDate || a.balanceDate <= b.date)) saveAccount({ ...a, balance: b.value, balanceDate: b.date }); });
            const open = txs.filter(t => t.type === 'U' && !t.internal && !ms.has(t.id)).length;
            setDone(`Imported ${txs.length} transaction${txs.length === 1 ? '' : 's'} from ${file.name}${ms.size ? ` · ${ms.size} sorted from your Excel list` : ''}${open ? ` · ${open} need a decision` : ''}${driveFileId ? ' · file saved in Google Drive' : ''}.`);
            setLoaded(null); setFile(null); setBusy(false);
          }} />
      )}

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold text-muted m-0 mt-2">EXCEL LIST (BUSINESS / PRIVATE)</h2>
        {(data.reference || []).length === 0 ? (
          <div className="bg-card border border-line rounded-xl p-4 text-[13px] text-muted">
            Not uploaded yet. Drop your Excel ledger above: it is not imported as transactions, only used to tell which statement
            transactions were business or private, with PI # and comment.
          </div>
        ) : (() => {
          const ref = data.reference!;
          const from = ref.reduce((m, r) => (r.date < m ? r.date : m), ref[0].date);
          const to = ref.reduce((m, r) => (r.date > m ? r.date : m), ref[0].date);
          const matched = data.transactions.filter(t => t.refId).length;
          return (
            <div className="bg-card border border-line rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-semibold">{ref.length} rows · {shortDate(from)} {from.slice(0, 4)} – {shortDate(to)} {to.slice(0, 4)}</div>
                <div className="text-xs text-muted">
                  <span className="text-biz-strong">{ref.filter(r => r.type === 'B').length} business</span> · <span className="text-priv-strong">{ref.filter(r => r.type === 'P').length} private</span> · {matched} matched with statement transactions
                </div>
              </div>
              <button type="button" className="btn btn-ghost btn-sm" onClick={async () => { if (await ask('Remove the Excel list? Transactions keep types you chose by hand; the others go back to their defaults.')) setReference([]); }}>Remove</button>
            </div>
          );
        })()}
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold text-muted m-0 mt-2">IMPORTED STATEMENTS</h2>
        {data.statements.length === 0 ? <Empty title="No statements imported yet" /> : (
          <div className="bg-card border border-line rounded-xl overflow-hidden">
            {data.statements.map(s => (
              <div key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-line last:border-0">
                <div className="min-w-0">
                  <div className="font-semibold truncate">{s.name}</div>
                  <div className="text-xs text-note">{longDate(s.importedAt.slice(0, 10))} · {s.count} transactions{s.driveFileId ? ' · in Google Drive' : ''}</div>
                </div>
                <button type="button" className="btn btn-ghost btn-sm" onClick={async () => {
                  if (await ask(`Remove ${s.name} and its ${s.count} imported transactions?`)) deleteStatement(s.id, true);
                }}>Undo import</button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

type Balance = { accountId: string; value: number; date: string };

function Preview({ file, loaded, accounts, onCancel, onImport, onSheet }: {
  file: File; loaded: Loaded; accounts: Account[]; onCancel: () => void; onImport: (d: Draft[], b: Balance[]) => void; onSheet: (s: string) => void;
}) {
  const { data, saveAccount } = useStore();
  const ledger = loaded.kind === 'table' ? detectLedger(loaded.rows) : null;
  const guessAcc = () => {
    const n = file.name.toLowerCase();
    return accounts.find(a => (a.kind === 'card' && /card|karte|debit/.test(n)))?.id
      || accounts.find(a => a.kind === 'bank' && n.includes(a.currency.toLowerCase()))?.id || accounts[0]?.id || '';
  };
  const [accountId, setAccountId] = useState(guessAcc);
  const [targets, setTargets] = useState<GroupTarget[]>(() => (ledger ? defaultTargets(ledger, accounts) : []));
  const header0 = loaded.kind === 'table' ? detectHeader(loaded.rows) : 0;
  const [header, setHeader] = useState(header0);
  const [map, setMap] = useState<ColumnMap>(() => (loaded.kind === 'table' ? detectColumns(loaded.rows[header0] || []) : {}));
  const [invert, setInvert] = useState(false);
  const [outgoing, setOutgoing] = useState(true);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [flipped, setFlipped] = useState<Set<string>>(new Set());
  const [setBal, setSetBal] = useState(true);
  const account = accounts.find(a => a.id === accountId) || accounts[0];

  // Statements of a known bank (Wio, NBD): accounts and balances come from the file itself.
  const known = useMemo(() => (ledger ? null : readStatement(loaded, accounts, data.settings.rates, file.name)), [loaded, ledger, accounts, data.settings.rates, file.name]);
  const existing = useMemo(() => new Set(data.transactions.map(dupKey)), [data.transactions]);
  const drafts = useMemo(() => {
    let d: Draft[] = [];
    if (known) d = known.drafts;
    else if (loaded.kind === 'pdf') d = parsePdf(loaded.lines, account, outgoing);
    else if (ledger) d = parseLedger(loaded.rows, ledger, targets, accounts);
    else d = parseGeneric(loaded.rows, header, map, account, invert);
    return d.map(x => ({ ...x, amount: flipped.has(x.key) ? -x.amount : x.amount }));
  }, [loaded, known, ledger, targets, accounts, header, map, account, invert, outgoing, flipped]);
  // Same transaction already in the ledger (also from the other format: PDF vs CSV), or earlier in this file.
  const dupSet = useMemo(() => new Set(duplicateFinder(data.transactions).check(drafts.filter(d => d.accountId)).dups.map(d => d.key)), [data.transactions, drafts]);
  const isDup = (d: Draft) => dupSet.has(d.key) || existing.has(dupKey(d));
  const excel = useMemo(() => {
    const used = new Set(data.transactions.map(t => t.refId).filter(Boolean) as string[]);
    const pseudo = drafts.map(d => ({ ...d, id: d.key, type: 'U', source: 'import' }) as Tx);
    return new Map(matchAll(pseudo, data.reference || [], used).map(m => [m.txId, m]));
  }, [drafts, data.reference, data.transactions]);
  const chosen = drafts.filter(d => !excluded.has(d.key) && !isDup(d) && !!d.accountId);
  const dupCount = drafts.filter(isDup).length;

  const withBal = drafts.filter(d => d.balance != null);
  const latest = withBal.length ? withBal.reduce((a, b) => (b.date >= a.date ? b : a)) : null;
  const foundBalances: Balance[] = known ? known.balances : latest && !ledger ? [{ accountId: latest.accountId, value: latest.balance!, date: latest.date }] : [];
  const balances = setBal ? foundBalances : [];

  const header_ = loaded.kind === 'table' ? (loaded.rows[header] || []) : [];
  const toggle = (set: Set<string>, k: string) => { const n = new Set(set); n.has(k) ? n.delete(k) : n.add(k); return n; };

  return (
    <section className="bg-card border border-line rounded-2xl p-4 sm:p-6 flex flex-col gap-5">
      <div className="flex flex-wrap justify-between items-start gap-3">
        <div className="min-w-0">
          <div className="font-semibold text-base truncate">{file.name}</div>
          <div className="text-[13px] text-muted">
            {known ? `${known.bank} statement ·${known.period ? `${longDate(known.period.from)} – ${longDate(known.period.to)} · ` : ''}${known.bank === 'Wio' ? 'all accounts · fees attached to their payments' : 'account recognised from the statement'}`
              : loaded.kind === 'pdf' ? 'PDF statement · lines with a date and an amount were picked up' : ledger ? 'Recognised as your Excel ledger' : 'Table · columns detected from the headings'}
          </div>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>Choose another file</button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {loaded.kind === 'table' && loaded.sheets.length > 1 && (
          <label className="label">Sheet
            <select className="input" value={loaded.sheet} onChange={e => onSheet(e.target.value)}>{loaded.sheets.map(s => <option key={s}>{s}</option>)}</select>
          </label>
        )}
        {ledger ? ledger.groups.map((g, i) => (
          <label key={i} className="label">Column group “{g.name}” ({Object.keys(g.cols).join(', ')})
            <select className="input" value={targets[i]} onChange={e => setTargets(t => t.map((x, j) => (j === i ? e.target.value : x)))}>
              <option value="bank">Wio account of the same currency</option>
              {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
        )) : !known && (
          <label className="label">Account
            <select className="input" value={accountId} onChange={e => setAccountId(e.target.value)}>{accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
          </label>
        )}
        {loaded.kind === 'pdf' && !known && (
          <label className="flex items-center gap-2 text-[13px] text-soft self-end h-10"><input type="checkbox" checked={outgoing} onChange={e => setOutgoing(e.target.checked)} className="w-4 h-4" />Amounts without a sign are money out</label>
        )}
        {loaded.kind === 'table' && !ledger && !known && (
          <>
            <label className="label">Heading row
              <input className="input tnum" type="number" min={1} max={loaded.rows.length} value={header + 1}
                onChange={e => { const h = Math.max(0, (+e.target.value || 1) - 1); setHeader(h); setMap(detectColumns(loaded.rows[h] || [])); }} />
            </label>
            <label className="flex items-center gap-2 text-[13px] text-soft self-end h-10"><input type="checkbox" checked={invert} onChange={e => setInvert(e.target.checked)} className="w-4 h-4" />Flip signs (money out shows as positive)</label>
          </>
        )}
      </div>

      {loaded.kind === 'table' && !ledger && !known && (
        <details className="bg-inset rounded-xl p-3" open={!map.date || (map.amount == null && map.debit == null && map.credit == null)}>
          <summary className="cursor-pointer text-[13px] font-semibold">Columns</summary>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 mt-3">
            {ROLES.map((r: Role) => (
              <label key={r} className="label">{ROLE_LABEL[r]}
                <select className="input" value={map[r] ?? ''} onChange={e => setMap(m => ({ ...m, [r]: e.target.value === '' ? undefined : +e.target.value }))}>
                  <option value="">—</option>
                  {header_.map((h, i) => <option key={i} value={i}>{String(h || `Column ${i + 1}`)}</option>)}
                </select>
              </label>
            ))}
          </div>
        </details>
      )}

      {known && known.unknown.length > 0 && (
        <div className="bg-inset border border-priv/40 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 text-[13px]">
          <span className="text-priv-strong">This statement belongs to {known.unknown.length === 1 ? 'an account' : 'accounts'} not in the app yet: {known.unknown.map(u => u.name).join(', ')}.</span>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => known.unknown.forEach((u: NewAccount) => saveAccount(accountFrom(u)))}>Create {known.unknown.length === 1 ? 'account' : `${known.unknown.length} accounts`}</button>
        </div>
      )}

      {drafts.length === 0 ? (
        <Empty title={known ? 'No transactions in this period' : 'No transactions found in this file'}>
          {known ? (foundBalances.length ? 'Only the account balance will be updated.' : 'Nothing to import.') : loaded.kind === 'pdf' ? 'This PDF layout isn’t recognised yet. Export the statement as CSV or Excel from the bank, or send me a sample so the PDF reader can learn it.' : 'Check the heading row and the Date / Amount columns above.'}
        </Empty>
      ) : (
        <div className="border border-line rounded-xl overflow-auto max-h-[480px]">
          <table className="w-full min-w-[760px] border-collapse text-[13px]">
            <thead className="sticky top-0 bg-card">
              <tr className="text-left text-xs text-muted">
                <th className="px-3 py-2.5 border-b border-line w-8"><span className="sr-only">Include</span></th>
                <th className="px-3 py-2.5 border-b border-line">Date</th>
                <th className="px-3 py-2.5 border-b border-line">Counterparty</th>
                <th className="px-3 py-2.5 border-b border-line">Account</th>
                <th className="px-3 py-2.5 border-b border-line text-right">Amount</th>
                <th className="px-3 py-2.5 border-b border-line text-right">Fee</th>
                <th className="px-3 py-2.5 border-b border-line">Type</th>
              </tr>
            </thead>
            <tbody>
              {drafts.map(d => {
                const dup = isDup(d);
                const acc = accounts.find(a => a.id === d.accountId);
                return (
                  <tr key={d.key} className={dup || excluded.has(d.key) || !d.accountId ? 'opacity-45' : ''}>
                    <td className="px-3 py-2 border-b border-line2"><input type="checkbox" className="w-4 h-4" aria-label="Include" disabled={dup || !d.accountId} checked={!dup && !!d.accountId && !excluded.has(d.key)} onChange={() => setExcluded(s => toggle(s, d.key))} /></td>
                    <td className="px-3 py-2 border-b border-line2 whitespace-nowrap text-note">{shortDate(d.date)} {d.date.slice(0, 4)}</td>
                    <td className="px-3 py-2 border-b border-line2"><div className="font-semibold">{d.counterparty}</div>{(d.note || dup) && <div className="text-xs text-note">{dup ? 'Already imported' : d.note}</div>}</td>
                    <td className="px-3 py-2 border-b border-line2 text-note whitespace-nowrap">{acc?.name}</td>
                    <td className="px-3 py-2 border-b border-line2 text-right whitespace-nowrap tnum">
                      <button type="button" title="Flip in / out" onClick={() => setFlipped(s => toggle(s, d.key))} className={`font-semibold ${d.amount > 0 ? 'text-pos' : ''} hover:underline`}>{money(d.amount, true)} {d.currency}</button>
                      {d.chargedAed != null && d.currency !== 'AED' && <div className="text-xs text-note">charged {money(Math.abs(d.chargedAed))} AED</div>}
                    </td>
                    <td className="px-3 py-2 border-b border-line2 text-right text-note tnum whitespace-nowrap">{(() => { const f = (d.fee || 0) + (d.txFee || 0) + (d.fxFee || 0); return f ? `${money(f)} AED` : '—'; })()}</td>
                    <td className="px-3 py-2 border-b border-line2">
                      {d.internal ? <span className="text-xs font-semibold text-muted">Exchange</span> : (
                        <span className="flex items-center gap-2">
                          {(() => {
                            const g = typeFor(d, acc, data);
                            const x = excel.get(d.key);
                            const shown = g.typeBy === 'rule' || !x ? g : { type: x.type, typeBy: 'excel' as const };
                            const why = { rule: 'Always rule', excel: 'Excel', learned: 'Learned' }[shown.typeBy as 'rule' | 'excel' | 'learned'];
                            return <><TypeMark type={shown.type} />{why && <span className="text-xs text-muted">{why}</span>}</>;
                          })()}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {foundBalances.length > 0 && (
        <label className="flex items-start gap-2 text-[13px] text-soft">
          <input type="checkbox" checked={setBal} onChange={e => setSetBal(e.target.checked)} className="w-4 h-4 mt-0.5" />
          <span>Update balances as of {longDate(foundBalances[0].date)}: {foundBalances.map(b => { const a = accounts.find(x => x.id === b.accountId); return `${a?.name} ${money(b.value)} ${a?.currency}`; }).join(' · ')}</span>
        </label>
      )}

      <div className="flex flex-wrap justify-between items-center gap-3 border-t border-line pt-4">
        <span className="text-[13px] text-note">{chosen.length} to import{dupCount ? ` · ${dupCount} already in the ledger (skipped)` : ''} · tap an amount to flip in/out</span>
        <div className="flex gap-2">
          <button type="button" className="btn btn-ghost" onClick={onCancel}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={!chosen.length && !balances.length} onClick={() => onImport(chosen, balances)}>{chosen.length ? `Import ${chosen.length}` : 'Update balance'}</button>
        </div>
      </div>
    </section>
  );
}

/** The Excel ledger: stored as a reference list for business / private, never as transactions. */
function ReferencePanel({ file, rows, layout, onCancel, onDone }: {
  file: File; rows: unknown[][]; layout: LedgerLayout; onCancel: () => void; onDone: (msg: string) => void;
}) {
  const { data, setReference, saveItems } = useStore();
  const [types, setTypes] = useState<('B' | 'P')[]>(() => defaultGroupTypes(layout));
  const entries = useMemo(() => parseReference(rows, layout, types), [rows, layout, types]);
  // Commission lines (no date, positive amount in the private columns) → projects with one booked deal each.
  const commissions = useMemo(() => {
    const known = new Set((data.deals || []).map(d => `${d.title}|${d.fixed}|${d.currency}`));
    return parseCommissions(rows, layout, types).filter(c => !known.has(`${c.label}|${c.amount}|${c.currency}`));
  }, [rows, layout, types, data.deals]);
  const [takeCom, setTakeCom] = useState(true);
  const sim = useMemo(() => rematch({ ...data, reference: entries }), [data, entries]);
  const open = sim.data.transactions.filter(t => t.type === 'U').length;
  const from = entries.length ? entries.reduce((m, r) => (r.date < m ? r.date : m), entries[0].date) : '';
  const to = entries.length ? entries.reduce((m, r) => (r.date > m ? r.date : m), entries[0].date) : '';

  return (
    <section className="bg-card border border-line rounded-2xl p-4 sm:p-6 flex flex-col gap-5">
      <div className="flex flex-wrap justify-between items-start gap-3">
        <div className="min-w-0">
          <div className="font-semibold text-base truncate">{file.name}</div>
          <div className="text-[13px] text-note">Recognised as your Excel ledger · used only to sort statement transactions into business and private</div>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>Choose another file</button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {layout.groups.map((g, i) => (
          <label key={i} className="label">Columns “{g.name}” ({Object.keys(g.cols).join(', ')})
            <select className="input" value={types[i]} onChange={e => setTypes(t => t.map((x, j) => (j === i ? (e.target.value as 'B' | 'P') : x)))}>
              <option value="B">Business</option>
              <option value="P">Private</option>
            </select>
          </label>
        ))}
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-inset rounded-xl p-3"><div className="text-xs text-muted">Rows in the Excel</div><div className="text-lg font-bold tnum">{entries.length}</div><div className="text-xs text-muted">{from && `${shortDate(from)} ${from.slice(0, 4)} – ${shortDate(to)} ${to.slice(0, 4)}`}</div></div>
        <div className="bg-inset rounded-xl p-3"><div className="text-xs text-muted">Business / private</div><div className="text-lg font-bold tnum"><span className="text-biz-strong">{entries.filter(e => e.type === 'B').length}</span> / <span className="text-priv-strong">{entries.filter(e => e.type === 'P').length}</span></div></div>
        <div className="bg-inset rounded-xl p-3"><div className="text-xs text-muted">Match statement transactions</div><div className="text-lg font-bold tnum">{sim.matched} of {data.transactions.length}</div></div>
        <div className="bg-inset rounded-xl p-3"><div className="text-xs text-muted">Still to review afterwards</div><div className="text-lg font-bold tnum">{open}</div></div>
      </div>
      <p className="m-0 text-[13px] text-muted">
        A statement transaction matches an Excel row when the date is within 7 days and the amount is the same (with or without fees; card payments by the AED amount charged), or nearly the same with a similar name.
        Types you chose by hand are never changed; PI # and comment only fill empty fields. Statements you import later are matched automatically.
      </p>

      {commissions.length > 0 && (
        <div className="bg-inset rounded-xl p-3 flex flex-col gap-2">
          <label className="flex items-center gap-2 text-[13px] font-semibold">
            <input type="checkbox" className="w-4 h-4" checked={takeCom} onChange={e => setTakeCom(e.target.checked)} />
            Also take over {commissions.length} commission line{commissions.length === 1 ? '' : 's'} as projects (booked)
          </label>
          <div className="text-xs text-muted">{commissions.map(c => `${c.label} ${money(c.amount)} ${c.currency}`).join(' · ')}</div>
          <div className="text-xs text-note">Each becomes a project with one booked deal under Projects; you can rename, merge details or add deals there.</div>
        </div>
      )}

      <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">
        <button type="button" className="btn btn-ghost" onClick={onCancel}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={!entries.length} onClick={() => {
          setReference(entries);
          let comNote = '';
          if (takeCom && commissions.length) {
            const date = to || today();
            const projects: Project[] = commissions.map(c => ({ id: uid('prj'), name: c.label.replace(/^Commi(ssion)?\s+/i, '').replace(/\s*\/\s*Exchange.*$/i, '').trim() || c.label, note: 'from the Excel' }));
            const deals: Deal[] = commissions.map((c, i) => ({ id: uid('deal'), projectId: projects[i].id, title: c.label, date, currency: c.currency, method: 'fixed', fixed: c.amount, status: 'booked', note: `Excel row ${c.row}` }));
            saveItems('projects', projects);
            saveItems('deals', deals);
            comNote = ` ${commissions.length} commission lines added under Projects.`;
          }
          onDone(`Excel list saved: ${entries.length} rows. ${sim.matched} statement transaction${sim.matched === 1 ? '' : 's'} matched${open ? ` · ${open} still need a decision` : ''}.${comNote}`);
        }}>Save Excel list{data.reference?.length ? ' (replaces the old one)' : ''}</button>
      </div>
    </section>
  );
}