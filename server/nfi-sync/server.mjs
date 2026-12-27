// NFI sync: keeps the one data file of the NFI app on the server, so the app in any browser and the
// assistant on the same server work from the same state. Two calls, both behind a token:
//   GET  /nfi-api/data   the file, with its version in the ETag header
//   PUT  /nfi-api/data   a new state; only accepted when it was made from the current version (If-Match)
// Every state that is replaced is kept in history/, so nothing is lost by a wrong save.
// No dependencies: Node's own modules only.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DIR = process.env.NFI_DATA_DIR || '/data';
const TOKEN = process.env.NFI_SYNC_TOKEN || '';
const PORT = +(process.env.PORT || 8080);
const MAX_BYTES = 25 * 1024 * 1024;
/** Replaced states kept: every one of the last KEEP_LAST saves, and the last one of each day for KEEP_DAYS days. */
const KEEP_LAST = 50;
const KEEP_DAYS = 90;

const FILE = path.join(DIR, 'ledger-data.json');
const META = path.join(DIR, 'version.json');
const HISTORY = path.join(DIR, 'history');

if (TOKEN.length < 24) { console.error('NFI_SYNC_TOKEN is missing or too short; refusing to start.'); process.exit(1); }
fs.mkdirSync(HISTORY, { recursive: true });

const version = () => { try { return +JSON.parse(fs.readFileSync(META, 'utf8')).version || 0; } catch { return 0; } };
const etag = v => `"${v}"`;
const allowed = req => {
  const got = Buffer.from(String(req.headers.authorization || '').replace(/^Bearer\s+/i, ''));
  const want = Buffer.from(TOKEN);
  return got.length === want.length && crypto.timingSafeEqual(got, want);
};
const send = (res, status, body, headers = {}) => {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(text);
};
const writeAtomic = (file, text) => { const tmp = `${file}.tmp`; fs.writeFileSync(tmp, text); fs.renameSync(tmp, file); };

/** Thins the history: all of the newest, then one per day, nothing older than KEEP_DAYS. */
function prune() {
  const files = fs.readdirSync(HISTORY).filter(f => /^ledger-\d{8}T\d{6}Z-v\d+\.json$/.test(f)).sort().reverse();
  const days = new Set();
  const oldest = new Date(Date.now() - KEEP_DAYS * 864e5).toISOString().slice(0, 10).replace(/-/g, '');
  files.forEach((f, i) => {
    const day = f.slice(7, 15);
    const keep = i < KEEP_LAST || (day >= oldest && !days.has(day));
    days.add(day);
    if (!keep) fs.rmSync(path.join(HISTORY, f), { force: true });
  });
}

function read(req) {
  return new Promise((resolve, reject) => {
    const parts = []; let size = 0;
    req.on('data', c => { size += c.length; if (size > MAX_BYTES) { reject(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); } else parts.push(c); });
    req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = (req.url || '').split('?')[0].replace(/\/+$/, '');
    if (url === '/nfi-api/health') return send(res, 200, { ok: true });
    if (url !== '/nfi-api/data') return send(res, 404, { error: 'not found' });
    if (!allowed(req)) return send(res, 401, { error: 'token missing or wrong' });

    if (req.method === 'GET' || req.method === 'HEAD') {
      if (!fs.existsSync(FILE)) return send(res, 404, { error: 'no data yet' }, { ETag: etag(0) });
      const v = version();
      if (req.headers['if-none-match'] === etag(v)) { res.writeHead(304, { ETag: etag(v), 'Cache-Control': 'no-store' }); return res.end(); }
      return send(res, 200, req.method === 'HEAD' ? '' : fs.readFileSync(FILE, 'utf8'), { ETag: etag(v) });
    }

    if (req.method === 'PUT') {
      const v = version();
      // The save must name the version it was made from. Without it, or with an older one, another device saved in between.
      if (req.headers['if-match'] !== etag(v)) return send(res, 412, { error: 'the data on the server is newer', version: v }, { ETag: etag(v) });
      const text = await read(req);
      let data;
      try { data = JSON.parse(text); } catch { return send(res, 400, { error: 'not valid JSON' }); }
      if (!data || typeof data !== 'object' || !Array.isArray(data.transactions) || !data.settings) return send(res, 400, { error: 'not an NFI data file' });
      if (fs.existsSync(FILE)) {
        const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
        fs.copyFileSync(FILE, path.join(HISTORY, `ledger-${stamp}-v${v}.json`));
      }
      writeAtomic(FILE, text);
      writeAtomic(META, JSON.stringify({ version: v + 1, saved: new Date().toISOString() }));
      prune();
      return send(res, 200, { version: v + 1 }, { ETag: etag(v + 1) });
    }
    return send(res, 405, { error: 'method not allowed' }, { Allow: 'GET, HEAD, PUT' });
  } catch (e) {
    return send(res, e?.status || 500, { error: e?.status === 413 ? 'file too large' : 'server error' });
  }
});
server.listen(PORT, '0.0.0.0', () => console.log(`nfi-sync listening on ${PORT}, data version ${version()}`));
