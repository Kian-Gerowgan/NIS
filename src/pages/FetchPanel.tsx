import { useEffect, useState } from 'react';
import { useStore } from '../store';
import { downloadForRead, hasReadToken, listFolderDeep, loadGoogleSignIn, resolveFolder, signInRead } from '../drive';
import { alreadyImported, latestBalances, planFetch, statementFor, toTxs, type Plan, type SourceFile, seenKey, READERS } from '../fetch';
import { loadFile } from '../importers';
import { longDate } from '../util';
import type { Account } from '../types';
import type { Page } from '../App';

const STATEMENT_FILE = /\.(pdf|csv|xlsx?|txt)$/i;

/** "Fetch statements": reads new statement files from your Google Drive folders and imports them in one go. */
export function FetchPanel({ go, auto = 0 }: { go: (p: Page) => void; /** Changes when a fetch should start by itself. */ auto?: number }) {
  const { data, saveSettings, saveAccount, addTxs } = useStore();
  const folders = data.settings.statementFolders || [];
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ plans: Plan[]; newAccounts: Account[]; skipped: number } | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [done, setDone] = useState<string | null>(null);
  // The password of protected statements: kept only while this page is open, never saved and never synced.
  const [pw, setPw] = useState('');

  useEffect(() => { loadGoogleSignIn().catch(() => {}); }, []);

  const run = async () => {
    setError(null); setDone(null); setResult(null);
    try {
      if (!hasReadToken()) { setBusy('Waiting for Google…'); await signInRead(); }
      const files: SourceFile[] = [];
      let skipped = 0;
      const updated = [...folders];
      // Subfolders are read too, so one folder that holds a folder per bank is enough. A file reached twice counts once.
      const taken = new Set<string>();
      // After a new reader the remembered files get a second look.
      const seenBefore = data.settings.readers === READERS ? data.settings.seenFiles || [] : [];
      const known = { ...data, settings: { ...data.settings, seenFiles: seenBefore } };
      for (let i = 0; i < updated.length; i++) {
        const f = updated[i];
        setBusy('Looking for bank statements…');
        if (!f.folderId) { updated[i] = { ...f, folderId: await resolveFolder(f.path) }; }
        for (const x of await listFolderDeep(updated[i].folderId!)) {
          if (!STATEMENT_FILE.test(x.name) || taken.has(x.id)) continue;
          taken.add(x.id);
          if (alreadyImported(known, x)) { skipped++; continue; }
          files.push({ id: x.id, name: x.name, bank: f.bank, modifiedTime: x.modifiedTime, folder: x.sub.join(' › ') });
        }
      }
      if (updated.some((f, i) => f.folderId !== folders[i].folderId)) saveSettings({ ...data.settings, statementFolders: updated });
      const items: { file: SourceFile; loaded?: Awaited<ReturnType<typeof loadFile>>; error?: string }[] = [];
      for (let i = 0; i < files.length; i++) {
        setBusy(`Reading bank statements · ${i + 1} of ${files.length} · ${files[i].name}`);
        try {
          const blob = await downloadForRead(files[i].id);
          const loaded = await loadFile(new File([blob], files[i].name, { type: blob.type }), undefined, pw || undefined);
          items.push({ file: files[i], loaded });
        } catch (e: any) { items.push({ file: files[i], error: e?.message || String(e) }); }
      }
      const r = planFetch(items, data);
      // Remembered right away, so the next fetch only downloads what has been added since: files the app cannot read,
      // and files with nothing new. The latter only when no file of this run is still waiting to be imported,
      // because "nothing new" can mean "already in another file of this run".
      const waiting = r.plans.some(p => p.status === 'new');
      const done = r.plans.filter(p => p.status === 'unrecognised' || (p.status === 'nothing-new' && !waiting)).map(p => seenKey(p.file));
      if (done.length || data.settings.readers !== READERS) saveSettings({ ...data.settings, statementFolders: updated, readers: READERS, seenFiles: [...new Set([...seenBefore, ...done])] });
      setResult({ ...r, skipped });
      setChosen(new Set(r.plans.filter(p => p.status === 'new' || p.status === 'balance').map(p => p.file.id)));
    } catch (e: any) {
      setError(e?.message || String(e));
    } finally { setBusy(null); }
  };

  // Started from the Fetch data button: run right away when Google access is there.
  useEffect(() => { if (auto && folders.length && hasReadToken()) run(); }, [auto]); // eslint-disable-line react-hooks/exhaustive-deps

  const doImport = () => {
    if (!result) return;
    const plans = result.plans.filter(p => chosen.has(p.file.id));
    const used = new Set(plans.flatMap(p => [...p.fresh.map(x => x.accountId), ...(p.result?.balances || []).map(b => b.accountId)]));
    const accounts = [...data.accounts, ...result.newAccounts];
    const bal = latestBalances(plans);
    // New accounts first (with their balance), then balances of existing ones.
    result.newAccounts.filter(a => used.has(a.id)).forEach(a => { const b = bal.get(a.id); saveAccount(b ? { ...a, balance: b.value, balanceDate: b.date } : a); });
    data.accounts.forEach(a => { const b = bal.get(a.id); if (b && (!a.balanceDate || a.balanceDate <= b.date)) saveAccount({ ...a, balance: b.value, balanceDate: b.date }); });
    let count = 0;
    for (const p of plans) {
      const st = statementFor(p, p.fresh.length);
      const txs = toTxs(p.fresh, st.id, accounts, data);
      count += txs.length;
      addTxs(txs, st);
    }
    // Files with nothing new are remembered so the next fetch doesn't download them again.
    const nothing = result.plans.filter(p => p.status === 'nothing-new' && !chosen.has(p.file.id)).map(p => seenKey(p.file));
    if (nothing.length) saveSettings({ ...data.settings, seenFiles: [...new Set([...(data.settings.seenFiles || []), ...nothing])] });
    const created = result.newAccounts.filter(a => used.has(a.id)).map(a => a.name);
    setDone(`Imported ${count} transaction${count === 1 ? '' : 's'} from ${plans.length} statement${plans.length === 1 ? '' : 's'}${created.length ? ` · new account${created.length === 1 ? '' : 's'}: ${created.join(', ')}` : ''}.`);
    setResult(null);
  };

  if (!folders.length) {
    return (
      <section className="bg-card border border-line rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div><div className="font-semibold">Fetch statements from Google Drive</div><div className="text-[13px] text-muted">Add your bank statement folders in Settings first.</div></div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => go('settings')}>Set up folders</button>
      </section>
    );
  }

  const statusText = (p: Plan) => {
    if (p.status === 'error') return /password/i.test(p.error || '') ? (/incorrect/i.test(p.error || '') ? 'Protected · the password did not open it' : 'Protected · needs its password') : `Could not read: ${p.error}`;
    if (p.status === 'unrecognised') return 'Layout not recognised yet';
    if (p.status === 'balance') return 'No transactions · balance only';
    if (p.status === 'nothing-new') return `Nothing new${p.dups ? ` · ${p.dups} already in the ledger` : ''}`;
    return `${p.fresh.length} new${p.dups ? ` · ${p.dups} already in the ledger` : ''}`;
  };
  // Shown per bank, the latest statement first. The bank comes from the file itself; for a file the app cannot
  // read, from its name or folder. (The import itself keeps its own order: oldest first.)
  const bankOf = (p: Plan) => p.result?.bank || (['Wio', 'NBD', 'UBL'].find(b => new RegExp(b, 'i').test(`${p.file.folder || ''} ${p.file.name}`)) ?? 'Other files');
  const BANK_ORDER = ['Wio', 'NBD', 'UBL'];
  const rank = (b: string) => (BANK_ORDER.includes(b) ? BANK_ORDER.indexOf(b) : 99);
  const allAccounts = result ? [...data.accounts, ...result.newAccounts] : [];
  const currencies = (p: Plan) => [...new Set([...(p.result?.drafts || []).map(x => x.accountId), ...(p.result?.balances || []).map(b => b.accountId)].map(id => allAccounts.find(a => a.id === id)?.currency).filter(Boolean))].join(' · ');
  const groups = [...new Set((result?.plans || []).map(bankOf))].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).map(bank => ({
    bank,
    plans: (result?.plans || []).filter(p => bankOf(p) === bank).sort((a, b) => (b.result?.period?.to || '').localeCompare(a.result?.period?.to || '') || (b.result?.period?.from || '').localeCompare(a.result?.period?.from || '') || a.file.name.localeCompare(b.file.name)),
  }));
  const sel = result?.plans.filter(p => chosen.has(p.file.id)) || [];
  const locked = (result?.plans || []).filter(p => p.status === 'error' && /password/i.test(p.error || '')).length;
  const selCount = sel.reduce((n, p) => n + p.fresh.length, 0);
  const willCreate = result ? result.newAccounts.filter(a => sel.some(p => p.fresh.some(x => x.accountId === a.id) || p.result?.balances.some(b => b.accountId === a.id))) : [];

  return (
    <section className="bg-card border border-line rounded-2xl p-4 sm:p-5 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="font-semibold">Fetch statements from Google Drive</div>
          <div className="text-[13px] text-note truncate">{folders.length} folder{folders.length === 1 ? '' : 's'} with subfolders · only files not imported yet</div>
        </div>
        <button type="button" className="btn btn-primary" onClick={run} disabled={!!busy}>{busy ? 'Fetching…' : 'Fetch statements'}</button>
      </div>
      {busy && <div className="text-[13px] text-soft">{busy}</div>}
      {error && <div className="text-[13px] text-danger">{error}</div>}
      {done && <div className="text-[13px] text-pos">{done}</div>}

      {result && (result.plans.length === 0 ? (
        <div className="text-[13px] text-muted">No new statement files{result.skipped ? ` (${result.skipped} read before)` : ''}.</div>
      ) : (
        <>
          <div className="border border-line rounded-xl overflow-auto max-h-[420px]">
            <table className="w-full min-w-[640px] border-collapse text-[13px]">
              <thead className="sticky top-0 bg-card"><tr className="text-left text-xs text-muted">
                <th className="px-3 py-2 border-b border-line w-8"><span className="sr-only">Include</span></th>
                <th className="px-3 py-2 border-b border-line">File</th>
                <th className="px-3 py-2 border-b border-line">Currency</th>
                <th className="px-3 py-2 border-b border-line">Period</th>
                <th className="px-3 py-2 border-b border-line">What’s in it</th>
              </tr></thead>
              {groups.map(g => (
              <tbody key={g.bank}>
                <tr><th colSpan={5} scope="colgroup" className="px-3 py-1.5 border-b border-line bg-sel text-left text-xs font-semibold tracking-wider text-ink">{g.bank.toUpperCase()} <span className="font-normal text-note">· {g.plans.length} file{g.plans.length === 1 ? '' : 's'} · latest first</span></th></tr>
                {g.plans.map(p => {
                  const can = p.status === 'new' || p.status === 'balance';
                  return (
                    <tr key={p.file.id} className={can ? '' : 'text-muted'}>
                      <td className="px-3 py-2 border-b border-line2"><input type="checkbox" className="w-4 h-4" disabled={!can} checked={chosen.has(p.file.id)}
                        onChange={() => setChosen(s => { const n = new Set(s); n.has(p.file.id) ? n.delete(p.file.id) : n.add(p.file.id); return n; })} aria-label={`Include ${p.file.name}`} /></td>
                      <td className="px-3 py-2 border-b border-line2"><div className="font-semibold">{p.file.name}</div>{p.file.folder && <div className="text-xs text-note">{p.file.folder}</div>}</td>
                      <td className="px-3 py-2 border-b border-line2 whitespace-nowrap">{currencies(p) || '—'}</td>
                      <td className="px-3 py-2 border-b border-line2 whitespace-nowrap">{p.result?.period ? `${longDate(p.result.period.from)} – ${longDate(p.result.period.to)}` : '—'}</td>
                      <td className={`px-3 py-2 border-b border-line2 ${p.status === 'error' || p.status === 'unrecognised' ? 'text-priv-strong' : ''}`}>{statusText(p)}</td>
                    </tr>
                  );
                })}
              </tbody>
              ))}
            </table>
          </div>
          {locked > 0 && (
            <form className="flex flex-wrap items-end gap-3 rounded-xl border border-line px-4 py-3" onSubmit={e => { e.preventDefault(); if (pw) run(); }}>
              <label className="flex flex-col gap-1 min-w-[14rem] flex-1">
                <span className="text-[13px] font-semibold">{locked} statement{locked === 1 ? ' is' : 's are'} protected by a password</span>
                <span className="text-xs text-note">Type the password your bank gave you for its statements. It is used to read the files now and is not saved.</span>
                <input className="input mt-1" type="password" autoComplete="off" aria-label="Password of the statements" value={pw} onChange={e => setPw(e.target.value)} />
              </label>
              <button type="submit" className="btn btn-ghost" disabled={!pw || !!busy}>Read again</button>
            </form>
          )}
          {willCreate.length > 0 && <div className="text-[13px] text-priv-strong">New account{willCreate.length === 1 ? '' : 's'} will be created: {willCreate.map(a => a.name).join(', ')}</div>}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-[13px] text-note">{selCount} transactions from {sel.length} file{sel.length === 1 ? '' : 's'}{result.skipped ? ` · ${result.skipped} files read before` : ''}</span>
            <div className="flex gap-2">
              <button type="button" className="btn btn-ghost" onClick={() => setResult(null)}>Cancel</button>
              <button type="button" className="btn btn-primary" disabled={!sel.length} onClick={doImport}>Import</button>
            </div>
          </div>
        </>
      ))}
    </section>
  );
}
