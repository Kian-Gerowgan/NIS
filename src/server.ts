// The app's data file on the owner's own server (the small sync service next to the assistant's gateway).
// Same token as NEXUS-01. A save names the version it was made from; the server refuses it when another
// device saved in between, and keeps every replaced state in its history.
import { nexusRoot, nexusToken } from './Nexus';

export class ServerAuthError extends Error {}
/** Another device saved first: read again, merge, then save. */
export class StaleError extends Error {}

const url = () => `${nexusRoot()}/nfi-api/data`;
const auth = () => ({ Authorization: `Bearer ${nexusToken()}` });
const tag = (r: Response) => (r.headers.get('ETag') || '').replace(/[^0-9]/g, '');
function check(r: Response) {
  if (r.status === 401 || r.status === 403) throw new ServerAuthError('The server did not accept the token.');
  // Only the sync service itself sends a version with its answers; anything else answering here is not it.
  if (!tag(r)) throw new Error(r.status === 404 ? 'The sync service was not found on the server.' : `The server answered ${r.status}.`);
}

export const hasToken = () => !!nexusToken();

/** Version of the data on the server; "0" when there is none yet. */
export async function version(): Promise<string> {
  const r = await fetch(url(), { method: 'HEAD', headers: auth(), cache: 'no-store' });
  check(r);
  if (r.status === 404) return '0';
  if (!r.ok) throw new Error(`The server answered ${r.status}.`);
  return tag(r);
}

export async function load(): Promise<{ data: unknown; version: string }> {
  const r = await fetch(url(), { headers: auth(), cache: 'no-store' });
  check(r);
  if (!r.ok) throw new Error(`The server answered ${r.status}.`);
  return { data: await r.json(), version: tag(r) };
}

/** Saves a state made from version `base`; returns the new version. */
export async function save(data: unknown, base: string): Promise<string> {
  const r = await fetch(url(), { method: 'PUT', headers: { ...auth(), 'Content-Type': 'application/json', 'If-Match': `"${base}"` }, body: JSON.stringify(data) });
  if (r.status === 412) throw new StaleError('The data on the server is newer.');
  check(r);
  if (!r.ok) throw new Error(`The server answered ${r.status}.`);
  return tag(r);
}
