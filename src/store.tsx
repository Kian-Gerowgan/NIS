// App state: the whole ledger lives in one object, saved on the device and synced to Google Drive.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Account, Data, RefEntry, Rule, Statement, Tx, TxType } from './types';
import { applyMatch, matchAll, rematch } from './match';
import { classify } from './classify';
import { sampleData } from './sample';
import { norm, today, uid } from './util';
import { useDriveSync, type Sync } from './sync';

const KEY = 'nl:data:v1';
export type ItemList = 'projects' | 'deals' | 'incomeSources' | 'settlementEntries' | 'openItems' | 'invoices' | 'invoiceBook' | 'budgets' | 'agreements' | 'documents' | 'obligations' | 'asks' | 'news' | 'thirdParty' | 'nexusNotes';

function load(): Data {
  try {
    const d = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (d && d.version === 1) return classify(d);
  } catch { /* fall through */ }
  return sampleData();
}

function makeStore(data: Data, set: (fn: (d: Data) => Data) => void) {
  const tomb = (d: Data, ids: string[]) => ({ ...d.deleted, ...Object.fromEntries(ids.map(id => [id, today()])) });
  return {
    data,
    saveTx: (t: Tx) => set(d => {
      const i = d.transactions.findIndex(x => x.id === t.id);
      const list = [...d.transactions];
      if (i >= 0) list[i] = t; else list.unshift(t);
      return { ...d, transactions: list };
    }),
    /** Adds imported transactions; each is matched with a still-unused row of the Excel list right away. */
    addTxs: (txs: Tx[], statement?: Statement) => set(d => {
      const used = new Set(d.transactions.map(t => t.refId).filter(Boolean) as string[]);
      const ms = new Map(matchAll(txs, d.reference || [], used).map(m => [m.txId, m]));
      const added = txs.map(t => (ms.has(t.id) ? applyMatch(t, ms.get(t.id)!) : t));
      return classify({ ...d, transactions: [...added, ...d.transactions], statements: statement ? [statement, ...d.statements] : d.statements });
    }),
    /** Replaces the Excel reference list and re-matches all transactions. */
    setReference: (entries: RefEntry[]) => set(d => {
      const keep = new Set(entries.map(e => e.id));
      const gone = (d.reference || []).filter(r => !keep.has(r.id)).map(r => r.id);
      return classify(rematch({ ...d, reference: entries, deleted: tomb(d, gone) }).data);
    }),
    deleteTxs: (ids: string[]) => set(d => ({ ...d, transactions: d.transactions.filter(t => !ids.includes(t.id)), deleted: tomb(d, ids) })),
    /** A choice by hand: kept for good, and the app learns from it for the same counterparty. */
    setType: (ids: string[], type: TxType) => set(d => classify({ ...d, transactions: d.transactions.map(t => (ids.includes(t.id) ? { ...t, type, typeBy: 'manual' as const } : t)) })),
    patchTx: (id: string, patch: Partial<Tx>) => set(d => ({ ...d, transactions: d.transactions.map(t => (t.id === id ? { ...t, ...patch } : t)) })),
    saveAccount: (a: Account) => set(d => {
      const i = d.accounts.findIndex(x => x.id === a.id);
      const list = [...d.accounts];
      if (i >= 0) list[i] = a; else list.push(a);
      return { ...d, accounts: list };
    }),
    deleteAccount: (id: string) => set(d => ({ ...d, accounts: d.accounts.filter(a => a.id !== id), deleted: tomb(d, [id]) })),
    deleteStatement: (id: string, withTransactions: boolean) => set(d => {
      const txIds = withTransactions ? d.transactions.filter(t => t.statementId === id).map(t => t.id) : [];
      return { ...d, statements: d.statements.filter(s => s.id !== id), transactions: d.transactions.filter(t => !txIds.includes(t.id)), deleted: tomb(d, [id, ...txIds]) };
    }),
    /** An "Always" rule: every transaction whose counterparty contains this text gets this type (unless chosen by hand). */
    addRule: (counterparty: string, type: 'B' | 'P') => set(d => {
      const match = norm(counterparty);
      const rules: Rule[] = [...d.rules.filter(r => r.match !== match), { id: uid('rule'), match, label: counterparty, type }];
      return classify({ ...d, rules });
    }),
    deleteRule: (id: string) => set(d => classify({ ...d, rules: d.rules.filter(r => r.id !== id), deleted: tomb(d, [id]) })),
    /** Adds or replaces an item in one of the earnings / settlement lists. */
    saveItem: <K extends ItemList>(key: K, item: NonNullable<Data[K]>[number]) => set(d => {
      const list = [...((d[key] || []) as { id: string }[])];
      const i = list.findIndex(x => x.id === (item as { id: string }).id);
      if (i >= 0) list[i] = item; else list.push(item);
      return { ...d, [key]: list };
    }),
    saveItems: <K extends ItemList>(key: K, items: NonNullable<Data[K]>) => set(d => ({ ...d, [key]: [...((d[key] || []) as unknown[]), ...(items as unknown[])] })),
    deleteItems: (key: ItemList, ids: string[]) => set(d => ({ ...d, [key]: ((d[key] || []) as { id: string }[]).filter(x => !ids.includes(x.id)), deleted: tomb(d, ids) })),
    /** Deletes a project together with its deals. */
    deleteProject: (id: string) => set(d => {
      const dealIds = (d.deals || []).filter(x => x.projectId === id).map(x => x.id);
      return { ...d, projects: (d.projects || []).filter(p => p.id !== id), deals: (d.deals || []).filter(x => x.projectId !== id), deleted: tomb(d, [id, ...dealIds]) };
    }),
    /** New order of the projects under Earnings (ids, first to last). */
    setProjectOrder: (ids: string[]) => set(d => ({ ...d, projects: (d.projects || []).map(p => (ids.includes(p.id) ? { ...p, order: ids.indexOf(p.id) } : p)) })),
    /** Marks a fixed-income month as received (today) or not received. */
    toggleReceived: (sourceId: string, month: string) => set(d => ({
      ...d,
      incomeSources: (d.incomeSources || []).map(s => {
        if (s.id !== sourceId) return s;
        const received = { ...s.received };
        if (received[month]) delete received[month]; else received[month] = today();
        return { ...s, received };
      }),
    })),
    saveSettings: (s: Data['settings']) => set(d => classify({ ...d, settings: s })),
    /** Changes some settings from what they are at that moment: for a save at the end of a long read, when other settings may have changed meanwhile. */
    patchSettings: (f: (s: Data['settings']) => Partial<Data['settings']>) => set(d => ({ ...d, settings: { ...d.settings, ...f(d.settings) } })),
    replace: (d: Data) => set(() => classify(d)),
  };
}

type Store = ReturnType<typeof makeStore> & { sync: Sync };
const Ctx = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<Data>(load);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* storage full or blocked */ } }, [data]);
  // Local development only: the browser pane's storage is not durable. If it came up empty (demo data),
  // take the data back from the file copy in statements/backup/.
  useEffect(() => {
    if (!import.meta.env.DEV || !data.sample) return;
    fetch(`${import.meta.env.BASE_URL}__backup`).then(r => (r.ok ? r.json() : null)).then(d => {
      if (d && d.version === 1 && Array.isArray(d.transactions) && !d.sample) setData(d);
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Local development only: also keep a file copy (statements/backup/, see vite.config.ts).
  useEffect(() => {
    if (!import.meta.env.DEV || data.sample) return;
    const t = setTimeout(() => { fetch(`${import.meta.env.BASE_URL}__backup`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }).catch(() => {}); }, 1500);
    return () => clearTimeout(t);
  }, [data]);
  const set = useCallback((fn: (d: Data) => Data) => setData(d => ({ ...fn(d) })), []);
  const replaceData = useCallback((d: Data) => setData(d), []);
  const sync = useDriveSync(data, replaceData);
  const store = useMemo(() => ({ ...makeStore(data, set), sync }), [data, set, sync]);
  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

export function useStore() {
  const s = useContext(Ctx);
  if (!s) throw new Error('StoreProvider missing');
  return s;
}
