// Keeps the ledger in sync with `NIS/NFI/ledger-data.json` in Google Drive (same design as
// My Travel Planner). Every device keeps a full local copy, so the app works offline; Drive is the
// master. Concurrent edits are merged per account/transaction/statement/rule against the last synced
// snapshot; when the same item changed on two devices, this device's version wins and the other
// version is first saved as a conflict backup in Drive › Backups, so nothing is lost.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as drive from './drive';
import type { Data } from './types';
import { DEFAULT_SETTINGS, emptyData } from './sample';
import { today } from './util';

type Item = { id: string };
const LISTS = ['accounts', 'transactions', 'statements', 'rules', 'reference', 'projects', 'deals', 'incomeSources', 'settlementEntries', 'openItems', 'invoices', 'invoiceBook', 'budgets', 'agreements', 'documents', 'obligations', 'asks', 'news', 'thirdParty', 'nexusNotes'] as const;
type ListKey = typeof LISTS[number];

export type SyncStatus = 'off' | 'idle' | 'syncing' | 'needs-auth' | 'offline' | 'error';
export interface SyncState { status: SyncStatus; lastSync?: number; error?: string; }
export type FirstChoice = 'empty' | 'upload';

interface Meta {
  connected: boolean;
  /** 2 = the app's folder is Drive › NIS › NFI (checked, and moved there when it was the old folder). */
  layout?: number;
  folderId?: string; backupsId?: string; statementsId?: string; fileId?: string;
  baseVersion?: string; base?: Data;
  lastSync?: number; lastBackupDay?: string;
}

const META_KEY = 'nl:sync:v1';
const loadMeta = (): Meta => { try { return JSON.parse(localStorage.getItem(META_KEY) || '') || { connected: false }; } catch { return { connected: false }; } };
const saveMeta = (m: Meta) => { try { localStorage.setItem(META_KEY, JSON.stringify(m)); } catch { /* storage unavailable */ } };

const strip = (d: Partial<Data>): Data => ({
  version: 1, accounts: d.accounts || [], transactions: d.transactions || [], statements: d.statements || [], rules: d.rules || [], reference: d.reference || [],
  projects: d.projects || [], deals: d.deals || [], incomeSources: d.incomeSources || [], settlementEntries: d.settlementEntries || [], openItems: d.openItems || [], invoices: d.invoices || [], invoiceBook: d.invoiceBook || [], budgets: d.budgets || [], agreements: d.agreements || [], documents: d.documents || [], obligations: d.obligations || [], asks: d.asks || [], news: d.news || [], thirdParty: d.thirdParty || [], nexusNotes: d.nexusNotes || [],
  settings: d.settings || DEFAULT_SETTINGS, deleted: d.deleted || {},
});
const canon = (d?: Partial<Data>) => (d ? JSON.stringify([...LISTS.map(k => d[k] || []), d.settings || null, d.deleted || {}]) : '');

const TOMBSTONE_DAYS = 400;
function withTombstones(data: Data, ...sources: (Partial<Data> | undefined)[]): Data {
  const cutoff = new Date(Date.now() - TOMBSTONE_DAYS * 864e5).toISOString().slice(0, 10);
  const deleted: Record<string, string> = {};
  [data, ...sources].forEach(s => Object.entries(s?.deleted || {}).forEach(([id, at]) => { if (String(at) >= cutoff && (!deleted[id] || deleted[id] < at)) deleted[id] = at; }));
  const out: any = { ...data, deleted };
  LISTS.forEach(k => { out[k] = ((data[k] || []) as Item[]).filter(x => !deleted[x.id]); });
  return out;
}

function mergeList(base: Item[], local: Item[], remote: Item[]) {
  const b = new Map(base.map(x => [x.id, x])), l = new Map(local.map(x => [x.id, x])), r = new Map(remote.map(x => [x.id, x]));
  const order = [...remote.map(x => x.id), ...local.map(x => x.id).filter(id => !r.has(id))];
  const out: Item[] = [];
  let conflicts = 0;
  for (const id of order) {
    const bi = b.get(id), li = l.get(id), ri = r.get(id);
    const lChanged = JSON.stringify(li) !== JSON.stringify(bi);
    const rChanged = JSON.stringify(ri) !== JSON.stringify(bi);
    let pick = ri;
    if (lChanged && !rChanged) pick = li;
    else if (lChanged && rChanged && JSON.stringify(li) !== JSON.stringify(ri)) { pick = li ?? ri; conflicts++; }
    if (pick) out.push(pick);
  }
  return { list: out, conflicts };
}

function merge(base: Data, local: Data, remote: Data) {
  const out: any = { ...strip(remote) };
  let conflicts = 0;
  LISTS.forEach(k => { const m = mergeList((base[k] || []) as Item[], (local[k] || []) as Item[], (remote[k] || []) as Item[]); out[k] = m.list; conflicts += m.conflicts; });
  const settingsChanged = JSON.stringify(local.settings) !== JSON.stringify(base.settings);
  out.settings = settingsChanged ? local.settings : remote.settings;
  return { data: withTombstones(out as Data, local), conflicts };
}

const isDemo = (x: any) => typeof x?.id === 'string' && x.id.startsWith('demo-');

// First connect of a device that already has its own data: Drive wins for everything it has;
// the device only adds its own new items, never demo data.
function adopt(local: Data, remote: Data): Data {
  const out: any = { ...strip(remote) };
  LISTS.forEach(k => {
    const r = (remote[k] || []) as Item[];
    const ids = new Set(r.map(x => x.id));
    out[k] = [...r, ...((local[k] || []) as Item[]).filter(x => !ids.has(x.id) && !isDemo(x))];
  });
  return withTombstones(out as Data, local);
}

export function useDriveSync(data: Data, replaceData: (d: Data) => void) {
  const meta = useRef<Meta>(loadMeta());
  const dataRef = useRef(data);
  dataRef.current = data;
  const busy = useRef(false);
  const again = useRef(false);
  const [state, setState] = useState<SyncState>(() => ({ status: meta.current.connected ? (drive.hasValidToken() ? 'idle' : 'needs-auth') : 'off', lastSync: meta.current.lastSync }));
  const [choice, setChoice] = useState<null | ((c: FirstChoice) => void)>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const pending = meta.current.connected && canon(data) !== canon(meta.current.base);

  const askFirstChoice = () => new Promise<FirstChoice>(resolve => setChoice(() => (c: FirstChoice) => { setChoice(null); resolve(c); }));

  const backup = async (m: Meta, name: string) => {
    if (m.fileId && m.backupsId) await drive.copyFile(m.fileId, name, m.backupsId);
  };

  const run = useCallback(async (interactive = false) => {
    const m = meta.current;
    if (!m.connected) return;
    if (busy.current) { again.current = true; return; }
    if (!navigator.onLine) { setState(s => ({ ...s, status: 'offline' })); return; }
    if (!drive.hasValidToken()) {
      if (!interactive) { setState(s => ({ ...s, status: 'needs-auth' })); return; }
      try { await drive.signIn(false); } catch (e: any) { setState(s => ({ ...s, status: 'needs-auth', error: e.message })); return; }
    }
    busy.current = true;
    setState(s => ({ ...s, status: 'syncing' }));
    try {
      if (!m.folderId || m.layout !== 2) { m.folderId = await drive.appFolder(m.folderId); m.layout = 2; saveMeta(m); }
      if (!m.backupsId) m.backupsId = await drive.ensureFolder(drive.BACKUP_FOLDER, m.folderId);
      if (!m.fileId) m.fileId = (await drive.findFile(drive.DATA_FILE, m.folderId))?.id;

      const local = dataRef.current;
      let result: Data;
      if (!m.fileId) {
        // First device to connect: create the data file in Drive.
        let start = strip(local);
        if (local.sample) start = (await askFirstChoice()) === 'empty' ? strip(emptyData()) : strip({ ...local, transactions: local.transactions.map(t => ({ ...t, id: t.id.replace(/^demo-/, 'tx-'), source: 'manual' as const })) });
        const f = await drive.createJson(m.folderId, drive.DATA_FILE, start);
        m.fileId = f.id; m.baseVersion = f.version; m.lastBackupDay = today();
        result = start;
        replaceData({ ...start, sample: false });
      } else {
        const remoteMeta = await drive.getMeta(m.fileId);
        if (remoteMeta.version === m.baseVersion) {
          if (canon(local) !== canon(m.base)) {
            if (m.lastBackupDay !== today()) { await backup(m, `ledger-data-${today()}.json`); m.lastBackupDay = today(); }
            m.baseVersion = (await drive.updateJson(m.fileId, strip(local))).version;
          }
          result = strip(local);
        } else {
          const remote = strip(await drive.downloadJson(m.fileId));
          let merged: Data, conflicts = 0;
          if (!m.base) merged = local.sample ? remote : adopt(local, remote);
          else ({ data: merged, conflicts } = merge(m.base, local, remote));
          if (canon(merged) !== canon(remote)) {
            if (conflicts) await backup(m, `ledger-data-conflict-${new Date().toISOString().slice(0, 16).replace(':', '-')}.json`);
            else if (m.lastBackupDay !== today()) { await backup(m, `ledger-data-${today()}.json`); m.lastBackupDay = today(); }
            m.baseVersion = (await drive.updateJson(m.fileId, merged)).version;
          } else m.baseVersion = remoteMeta.version;
          result = merged;
          const now = dataRef.current;
          const apply = now === local ? merged : merge(strip(local), now, merged).data;
          if (canon(apply) !== canon(now) || now.sample) replaceData({ ...apply, sample: false });
          if (conflicts) setNotice(`${conflicts} item${conflicts === 1 ? ' was' : 's were'} changed on two devices. This device’s version was kept; the other is saved in Drive › NIS › NFI › Backups.`);
        }
      }
      m.base = result; m.lastSync = Date.now();
      saveMeta(m);
      setState({ status: 'idle', lastSync: m.lastSync });
    } catch (e: any) {
      saveMeta(m);
      if (e instanceof drive.AuthError) setState(s => ({ ...s, status: 'needs-auth' }));
      else if (!navigator.onLine) setState(s => ({ ...s, status: 'offline' }));
      else setState(s => ({ ...s, status: 'error', error: e.message || String(e) }));
    } finally {
      busy.current = false;
      if (again.current) { again.current = false; setTimeout(() => run(false), 300); }
    }
  }, [replaceData]);

  const connect = useCallback(async () => {
    try { await drive.signIn(true); } catch (e: any) { setState({ status: 'off', error: e.message }); return; }
    meta.current = { connected: true };
    saveMeta(meta.current);
    await run(true);
  }, [run]);

  const disconnect = useCallback(() => {
    drive.signOut();
    meta.current = { connected: false };
    saveMeta(meta.current);
    setState({ status: 'off' });
  }, []);

  /** Stores an uploaded statement file in Drive › NIS › NFI › Statements. Returns the Drive file id, or undefined when not connected. */
  const uploadStatement = useCallback(async (file: File): Promise<string | undefined> => {
    const m = meta.current;
    if (!m.connected || !drive.hasValidToken() || !navigator.onLine) return undefined;
    if (!m.folderId || m.layout !== 2) { m.folderId = await drive.appFolder(m.folderId); m.layout = 2; }
    if (!m.statementsId) m.statementsId = await drive.ensureFolder(drive.STATEMENT_FOLDER, m.folderId);
    saveMeta(m);
    return (await drive.uploadBlob(m.statementsId, file.name, file)).id;
  }, []);

  useEffect(() => { drive.loadGoogleSignIn().catch(() => {}); }, []);

  useEffect(() => {
    run(false);
    const onVisible = () => { if (document.visibilityState === 'visible') run(false); };
    const onOnline = () => run(false);
    const onOffline = () => setState(s => (s.status === 'off' ? s : { ...s, status: 'offline' }));
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    const t = setInterval(() => { if (document.visibilityState === 'visible') run(false); }, 60_000);
    return () => { document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('online', onOnline); window.removeEventListener('offline', onOffline); clearInterval(t); };
  }, [run]);

  useEffect(() => {
    if (!pending) return;
    const t = setTimeout(() => run(false), 2500);
    return () => clearTimeout(t);
  }, [data, pending, run]);

  return useMemo(() => ({
    ...state, pending, connected: meta.current.connected,
    syncNow: () => run(true), connect, disconnect, uploadStatement,
    choice, notice, clearNotice: () => setNotice(null),
  }), [state, pending, run, connect, disconnect, uploadStatement, choice, notice]);
}

export type Sync = ReturnType<typeof useDriveSync>;
