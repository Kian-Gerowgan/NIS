// Two places can hold the master copy, chosen per device in Settings: the owner's own server (the data
// file next to the assistant, which can then read it), or Google Drive. With the server as master, a copy
// is still written to Drive whenever this device is signed in to Google, as a backup outside the server.
// Keeps the ledger in sync with `NIS/NFI/ledger-data.json` in Google Drive (same design as
// My Travel Planner). Every device keeps a full local copy, so the app works offline; Drive is the
// master. Concurrent edits are merged per account/transaction/statement/rule against the last synced
// snapshot; when the same item changed on two devices, this device's version wins and the other
// version is first saved as a conflict backup in Drive › Backups, so nothing is lost.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as drive from './drive';
import * as server from './server';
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
  /** Where the master copy is; Drive when not set. */
  mode?: 'drive' | 'server';
  /** Server mode: when the copy in Drive was last written, and whether a newer state still waits to be copied. */
  driveCopy?: number; copyPending?: boolean;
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
  const signedIn = (m: Meta) => (m.mode === 'server' ? server.hasToken() : drive.hasValidToken());
  const [state, setState] = useState<SyncState>(() => ({ status: meta.current.connected ? (signedIn(meta.current) ? 'idle' : 'needs-auth') : 'off', lastSync: meta.current.lastSync }));
  const [driveCopy, setDriveCopy] = useState<{ at?: number; pending: boolean }>(() => ({ at: meta.current.driveCopy, pending: !!meta.current.copyPending }));
  const [choice, setChoice] = useState<null | ((c: FirstChoice) => void)>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const pending = meta.current.connected && canon(data) !== canon(meta.current.base);

  const askFirstChoice = () => new Promise<FirstChoice>(resolve => setChoice(() => (c: FirstChoice) => { setChoice(null); resolve(c); }));

  const backup = async (m: Meta, name: string) => {
    if (m.fileId && m.backupsId) await drive.copyFile(m.fileId, name, m.backupsId);
  };

  /** Server mode: writes the current state to the data file in Drive, when this device is signed in to Google. A failure only leaves the copy waiting. */
  const copyToDrive = async (m: Meta, data: Data) => {
    if (!m.copyPending) return;
    if (drive.hasValidToken() && navigator.onLine) {
      try {
        if (!m.folderId || m.layout !== 2) { m.folderId = await drive.appFolder(m.folderId); m.layout = 2; }
        if (!m.fileId) m.fileId = (await drive.findFile(drive.DATA_FILE, m.folderId))?.id;
        if (m.fileId) await drive.updateJson(m.fileId, data); else m.fileId = (await drive.createJson(m.folderId, drive.DATA_FILE, data)).id;
        m.driveCopy = Date.now(); m.copyPending = false;
      } catch { /* stays pending; tried again with the next sync */ }
    }
    saveMeta(m);
    setDriveCopy({ at: m.driveCopy, pending: !!m.copyPending });
  };

  /** One round with the server as master. Same steps as with Drive; the server keeps the replaced states itself. */
  const serverRound = async (m: Meta): Promise<Data> => {
    const local = dataRef.current;
    const v = await server.version();
    let result: Data;
    if (v === '0') {
      // Nothing on the server yet: this device's data becomes the first state.
      let start = strip(local);
      if (local.sample) start = (await askFirstChoice()) === 'empty' ? strip(emptyData()) : strip({ ...local, transactions: local.transactions.map(t => ({ ...t, id: t.id.replace(/^demo-/, 'tx-'), source: 'manual' as const })) });
      m.baseVersion = await server.save(start, v);
      m.copyPending = true;
      result = start;
      replaceData({ ...start, sample: false });
    } else if (v === m.baseVersion && m.base) {
      if (canon(local) !== canon(m.base)) { m.baseVersion = await server.save(strip(local), v); m.copyPending = true; }
      result = strip(local);
    } else {
      const got = await server.load();
      const remote = strip(got.data as Partial<Data>);
      let merged: Data, conflicts = 0;
      if (!m.base) merged = local.sample ? remote : adopt(local, remote);
      else ({ data: merged, conflicts } = merge(m.base, local, remote));
      if (canon(merged) !== canon(remote)) m.baseVersion = await server.save(merged, got.version);
      else m.baseVersion = got.version;
      // The server holds something new, whoever saved it: the copy in Drive is due on this device too.
      m.copyPending = true;
      result = merged;
      const now = dataRef.current;
      const apply = now === local ? merged : merge(strip(local), now, merged).data;
      if (canon(apply) !== canon(now) || now.sample) replaceData({ ...apply, sample: false });
      if (conflicts) setNotice(`${conflicts} item${conflicts === 1 ? ' was' : 's were'} changed on two devices. This device’s version was kept; the other is in the server’s history.`);
    }
    return result;
  };

  const run = useCallback(async (interactive = false) => {
    const m = meta.current;
    if (!m.connected) return;
    if (busy.current) { again.current = true; return; }
    if (!navigator.onLine) { setState(s => ({ ...s, status: 'offline' })); return; }
    if (m.mode === 'server') {
      if (!server.hasToken()) { setState(s => ({ ...s, status: 'needs-auth' })); return; }
      busy.current = true;
      setState(s => ({ ...s, status: 'syncing' }));
      try {
        m.base = await serverRound(m); m.lastSync = Date.now();
        saveMeta(m);
        setState({ status: 'idle', lastSync: m.lastSync });
        await copyToDrive(m, m.base);
      } catch (e: any) {
        saveMeta(m);
        if (e instanceof server.StaleError) again.current = true;
        else if (e instanceof server.ServerAuthError) setState(s => ({ ...s, status: 'needs-auth', error: e.message }));
        else if (!navigator.onLine) setState(s => ({ ...s, status: 'offline' }));
        else setState(s => ({ ...s, status: 'error', error: e.message || String(e) }));
      } finally {
        busy.current = false;
        if (again.current) { again.current = false; setTimeout(() => run(false), 300); }
      }
      return;
    }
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

  /** Makes the server the master on this device. What is on the server wins; items only this device has are added. */
  const connectServer = useCallback(async () => {
    meta.current = { connected: true, mode: 'server', copyPending: true };
    saveMeta(meta.current);
    setDriveCopy({ pending: true });
    await run(true);
  }, [run]);

  /** Server mode: signs in to Google so the copy in Drive can be written, and writes it. */
  const signInForCopy = useCallback(async () => {
    try { await drive.signIn(!meta.current.driveCopy); } catch { return; }
    const m = meta.current;
    if (m.mode === 'server' && m.base) { m.copyPending = true; await copyToDrive(m, m.base); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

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
    ...state, pending, connected: meta.current.connected, mode: (meta.current.connected ? meta.current.mode || 'drive' : undefined) as 'drive' | 'server' | undefined,
    driveCopy, googleSignedIn: drive.hasValidToken(),
    syncNow: () => run(true), connect, connectServer, signInForCopy, disconnect, uploadStatement,
    choice, notice, clearNotice: () => setNotice(null),
  }), [state, pending, run, connect, connectServer, signInForCopy, disconnect, uploadStatement, choice, notice, driveCopy]);
}

export type Sync = ReturnType<typeof useDriveSync>;
