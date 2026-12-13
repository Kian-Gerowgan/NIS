// Thin Google Drive client for the browser (same approach as My Travel Planner): sign-in via
// Google Identity Services, file operations via the Drive v3 REST API. The app only touches
// files it created itself (`drive.file` scope): its data file and the uploaded statements.

export const GOOGLE_CLIENT_ID = '667767558184-ulqiff1cnhnrhb2ib8vhhrclgm3tjr16.apps.googleusercontent.com';
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const FIELDS = 'id,version,modifiedTime';
const TOKEN_KEY = 'nl:gtoken';

/** The suite's folder in Drive, and this app's folder inside it: Drive › NIS › NFI. */
export const SUITE_FOLDER = 'NIS';
export const APP_FOLDER = 'NFI';
/** The app's folder before the suite had a name; moved into the suite's folder when found. */
const OLD_ROOT_FOLDER = 'Nexium Ledger';
export const BACKUP_FOLDER = 'Backups';
export const STATEMENT_FOLDER = 'Statements';
export const DATA_FILE = 'ledger-data.json';

export interface DriveFile { id: string; version: string; modifiedTime: string; }
export class AuthError extends Error {}

let gisPromise: Promise<void> | null = null;
export function loadGoogleSignIn() {
  if (!gisPromise) {
    gisPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => { gisPromise = null; reject(new Error('Could not load Google sign-in. Check your internet connection.')); };
      document.head.appendChild(s);
    });
  }
  return gisPromise;
}

type Token = { token: string; exp: number; scope?: string };
let token: Token | null = (() => {
  try { const t = JSON.parse(localStorage.getItem(TOKEN_KEY) || 'null'); return t && t.exp > Date.now() && t.scope === SCOPE ? t : null; } catch { return null; }
})();

export const hasValidToken = () => !!token && token.exp > Date.now() + 60_000;

function clearToken() {
  token = null;
  try { localStorage.removeItem(TOKEN_KEY); } catch { /* storage unavailable */ }
}

/** Opens Google's sign-in popup. Must be called from a click handler, or the browser blocks the popup. */
export async function signIn(firstTime: boolean): Promise<void> {
  const g = () => (window as any).google?.accounts?.oauth2;
  if (!g()) await loadGoogleSignIn();
  return new Promise((resolve, reject) => {
    const client = g().initTokenClient({
      client_id: GOOGLE_CLIENT_ID,
      scope: SCOPE,
      callback: (r: any) => {
        if (r.error) { reject(new Error(r.error_description || r.error)); return; }
        token = { token: r.access_token, exp: Date.now() + (Number(r.expires_in) || 3600) * 1000, scope: SCOPE };
        try { localStorage.setItem(TOKEN_KEY, JSON.stringify(token)); } catch { /* storage unavailable */ }
        resolve();
      },
      error_callback: (e: any) => reject(new Error(e?.type === 'popup_closed' ? 'The Google sign-in window was closed.' : e?.type === 'popup_failed_to_open' ? 'The browser blocked the Google sign-in window. Allow pop-ups for this site.' : 'Google sign-in failed.')),
    });
    client.requestAccessToken({ prompt: firstTime ? 'consent' : '' });
  });
}

export function signOut() {
  const t = token;
  clearToken();
  try { if (t) (window as any).google?.accounts?.oauth2?.revoke(t.token, () => {}); } catch { /* ignore */ }
}

async function call(url: string, init: RequestInit = {}) {
  if (!hasValidToken()) throw new AuthError('Google sign-in has expired.');
  const res = await fetch(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${token!.token}` } });
  if (res.status === 401) { clearToken(); throw new AuthError('Google sign-in has expired.'); }
  if (!res.ok) throw new Error(`Google Drive answered ${res.status}: ${(await res.text()).slice(0, 160)}`);
  return res;
}
const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
const json = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export async function ensureFolder(name: string, parentId?: string): Promise<string> {
  const q = `name='${esc(name)}' and mimeType='${FOLDER_MIME}' and trashed=false` + (parentId ? ` and '${parentId}' in parents` : '');
  const j = await (await call(`${API}/files?q=${encodeURIComponent(q)}&fields=files(id,capabilities/canAddChildren)&orderBy=createdTime&pageSize=20&spaces=drive`)).json();
  const found = (j.files || []).find((f: any) => f.capabilities?.canAddChildren);
  if (found) return found.id;
  const r = await call(`${API}/files?fields=id`, json({ name, mimeType: FOLDER_MIME, parents: parentId ? [parentId] : undefined }));
  return (await r.json()).id;
}

async function findFolder(name: string, parentId?: string): Promise<string | undefined> {
  const q = `name='${esc(name)}' and mimeType='${FOLDER_MIME}' and trashed=false` + (parentId ? ` and '${parentId}' in parents` : '');
  const j = await (await call(`${API}/files?q=${encodeURIComponent(q)}&fields=files(id,capabilities/canAddChildren)&orderBy=createdTime&pageSize=20&spaces=drive`)).json();
  return (j.files || []).find((x: any) => x.capabilities?.canAddChildren)?.id;
}

/** This app's folder, Drive › NIS › NFI. A folder from before (known by its id on this device, or found under its
 *  old name) is moved there and renamed: its id and everything in it stay the same, so other devices keep working. */
export async function appFolder(knownId?: string): Promise<string> {
  let suite = await findFolder(SUITE_FOLDER);
  let old: { id: string; name: string; parents: string[] } | undefined;
  if (knownId) {
    try { const j = await (await call(`${API}/files/${knownId}?fields=id,name,parents,trashed`)).json(); if (!j.trashed) old = { id: j.id, name: j.name, parents: j.parents || [] }; }
    catch (e) { if (e instanceof AuthError) throw e; /* folder is gone: look it up by name below */ }
  }
  if (old && suite && old.name === APP_FOLDER && old.parents.includes(suite)) return old.id;
  if (!old) {
    const here = suite && await findFolder(APP_FOLDER, suite);
    if (here) return here;
    const id = await findFolder(OLD_ROOT_FOLDER);
    if (id) { const j = await (await call(`${API}/files/${id}?fields=id,name,parents`)).json(); old = { id, name: j.name, parents: j.parents || [] }; }
  }
  if (!suite) suite = await ensureFolder(SUITE_FOLDER);
  if (!old) return ensureFolder(APP_FOLDER, suite);
  const move = old.parents.includes(suite) ? '' : `addParents=${suite}${old.parents.length ? `&removeParents=${old.parents.join(',')}` : ''}&`;
  await call(`${API}/files/${old.id}?${move}fields=id`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: APP_FOLDER }) });
  return old.id;
}

export async function findFile(name: string, parentId: string): Promise<DriveFile | null> {
  const q = `name='${esc(name)}' and '${parentId}' in parents and trashed=false`;
  const j = await (await call(`${API}/files?q=${encodeURIComponent(q)}&fields=files(${FIELDS})&orderBy=createdTime&pageSize=1&spaces=drive`)).json();
  return j.files?.[0] || null;
}

export async function getMeta(id: string): Promise<DriveFile> {
  return (await call(`${API}/files/${id}?fields=${FIELDS}`)).json();
}

export async function downloadJson(id: string): Promise<any> {
  return (await call(`${API}/files/${id}?alt=media`)).json();
}

export async function createJson(parentId: string, name: string, data: unknown): Promise<DriveFile> {
  const b = 'nl' + Math.random().toString(36).slice(2);
  const body = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [parentId], mimeType: 'application/json' })}\r\n`
    + `--${b}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(data)}\r\n--${b}--`;
  const r = await call(`${UPLOAD}/files?uploadType=multipart&fields=${FIELDS}`, { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${b}` }, body });
  return r.json();
}

export async function updateJson(id: string, data: unknown): Promise<DriveFile> {
  const r = await call(`${UPLOAD}/files/${id}?uploadType=media&fields=${FIELDS}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  return r.json();
}

export async function uploadBlob(parentId: string, name: string, blob: Blob): Promise<DriveFile> {
  const init = await call(`${UPLOAD}/files?uploadType=resumable&fields=${FIELDS}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': blob.type || 'application/octet-stream' },
    body: JSON.stringify({ name, parents: [parentId] }),
  });
  const location = init.headers.get('Location');
  if (!location) throw new Error('Google Drive did not accept the upload.');
  const res = await fetch(location, { method: 'PUT', headers: { 'Content-Type': blob.type || 'application/octet-stream' }, body: blob });
  if (!res.ok) throw new Error(`Upload to Google Drive failed (${res.status}).`);
  return res.json();
}

export async function downloadBlob(id: string): Promise<Blob> {
  return (await call(`${API}/files/${id}?alt=media`)).blob();
}

export async function copyFile(id: string, name: string, parentId: string) {
  await call(`${API}/files/${id}/copy?fields=id`, json({ name, parents: [parentId] }));
}

// ---------- Read-only access to your own statement folders ("Fetch statements") ----------
// Separate token with drive.readonly: needed to see files the app didn't create itself.
// Asked for only when you press "Fetch statements"; the app only lists and downloads, never changes anything there.
const READ_SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
const READ_TOKEN_KEY = 'nl:gtoken:read';
let readToken: Token | null = (() => {
  try { const t = JSON.parse(localStorage.getItem(READ_TOKEN_KEY) || 'null'); return t && t.exp > Date.now() ? t : null; } catch { return null; }
})();
export const hasReadToken = () => !!readToken && readToken.exp > Date.now() + 60_000;

/** Google popup asking for read access to your Drive. Call from a click handler. */
export async function signInRead(): Promise<void> {
  const g = () => (window as any).google?.accounts?.oauth2;
  if (!g()) await loadGoogleSignIn();
  return new Promise((resolve, reject) => {
    const client = g().initTokenClient({
      client_id: GOOGLE_CLIENT_ID,
      scope: READ_SCOPE,
      callback: (r: any) => {
        if (r.error) { reject(new Error(r.error_description || r.error)); return; }
        readToken = { token: r.access_token, exp: Date.now() + (Number(r.expires_in) || 3600) * 1000, scope: READ_SCOPE };
        try { localStorage.setItem(READ_TOKEN_KEY, JSON.stringify(readToken)); } catch { /* storage unavailable */ }
        resolve();
      },
      error_callback: (e: any) => reject(new Error(e?.type === 'popup_closed' ? 'The Google window was closed.' : e?.type === 'popup_failed_to_open' ? 'The browser blocked the Google window. Allow pop-ups for this site.' : 'Google sign-in failed.')),
    });
    client.requestAccessToken({ prompt: '' });
  });
}

async function readCall(url: string) {
  if (!hasReadToken()) throw new AuthError('Google read access has expired.');
  const res = await fetch(url, { headers: { Authorization: `Bearer ${readToken!.token}` } });
  if (res.status === 401) { readToken = null; try { localStorage.removeItem(READ_TOKEN_KEY); } catch { /* ignore */ } throw new AuthError('Google read access has expired.'); }
  if (!res.ok) throw new Error(`Google Drive answered ${res.status}: ${(await res.text()).slice(0, 160)}`);
  return res;
}

/** A path as pasted: Windows' "Copy as path" puts it in quotation marks. */
const clean = (path: string) => path.trim().replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').trim();
/** Splits a folder path as you see it on the PC ("G:\My Drive\A\B") or in Drive ("My Drive/A/B") into its folder names. */
export function pathParts(path: string): string[] {
  const parts = clean(path).replace(/^[A-Za-z]:/, '').split(/[\\/]+/).map(s => s.trim()).filter(Boolean);
  if (parts[0] && /^(my drive|meine ablage)$/i.test(parts[0])) parts.shift();
  return parts;
}

/** Finds a folder in My Drive by its path. */
export async function resolveFolder(path: string): Promise<string> {
  let parent = 'root';
  for (const name of pathParts(path)) {
    const q = `name='${esc(name)}' and '${parent}' in parents and mimeType='${FOLDER_MIME}' and trashed=false`;
    const j = await (await readCall(`${API}/files?q=${encodeURIComponent(q)}&fields=files(id)&pageSize=2&spaces=drive`)).json();
    if (!j.files?.length) throw new Error(`Folder “${name}” not found in Google Drive (path: ${clean(path)}).`);
    parent = j.files[0].id;
  }
  return parent;
}

export interface FolderFile { id: string; name: string; mimeType: string; modifiedTime: string; size?: string; }
/** Files (not folders) directly inside a Drive folder. */
export async function listFolder(folderId: string): Promise<FolderFile[]> {
  const out: FolderFile[] = [];
  let page = '';
  do {
    const q = `'${folderId}' in parents and mimeType!='${FOLDER_MIME}' and trashed=false`;
    const j = await (await readCall(`${API}/files?q=${encodeURIComponent(q)}&fields=nextPageToken,files(id,name,mimeType,modifiedTime,size)&pageSize=200&spaces=drive${page ? `&pageToken=${page}` : ''}`)).json();
    out.push(...(j.files || []));
    page = j.nextPageToken || '';
  } while (page);
  return out;
}

/** Folders directly inside a Drive folder. */
export async function listSubfolders(folderId: string): Promise<{ id: string; name: string }[]> {
  const out: { id: string; name: string }[] = [];
  let page = '';
  do {
    const q = `'${folderId}' in parents and mimeType='${FOLDER_MIME}' and trashed=false`;
    const j = await (await readCall(`${API}/files?q=${encodeURIComponent(q)}&fields=nextPageToken,files(id,name)&pageSize=200&spaces=drive${page ? `&pageToken=${page}` : ''}`)).json();
    out.push(...(j.files || []));
    page = j.nextPageToken || '';
  } while (page);
  return out;
}

/** Every file in a Drive folder and its subfolders (three levels deep), with the subfolders it lies in. */
export async function listFolderDeep(folderId: string, sub: string[] = []): Promise<(FolderFile & { sub: string[] })[]> {
  const out = (await listFolder(folderId)).map(f => ({ ...f, sub }));
  if (sub.length < 3) for (const d of await listSubfolders(folderId)) out.push(...await listFolderDeep(d.id, [...sub, d.name]));
  return out;
}

export async function downloadForRead(id: string): Promise<Blob> {
  return (await readCall(`${API}/files/${id}?alt=media`)).blob();
}
