/* ============================================================================
   START WRAPPER — keeps custody.db and uploaded files safe on hosts with no
   persistent disk (Render Free). The data is mirrored into a PostgreSQL
   database (Aiven / Neon / Supabase). Set DATABASE_URL to turn this on.
   - On start: restores the newest snapshot + uploaded files BEFORE the app opens the DB.
   - While running: every few seconds, if the DB changed, saves a new snapshot.
   - On shutdown (SIGTERM): saves a last snapshot.
   Without DATABASE_URL the app starts normally (use it with a Render Disk).
   ============================================================================ */
'use strict';
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const UPLOADS_DIR = process.env.UPLOADS_DIR || path.join(__dirname, 'uploads');
const DB_PATH = path.join(DATA_DIR, 'custody.db');
const KEEP = Number(process.env.SNAPSHOTS_KEEP || 8);
const EVERY_MS = Number(process.env.SNAPSHOT_EVERY_SECONDS || 15) * 1000;
fs.mkdirSync(DATA_DIR, { recursive: true }); fs.mkdirSync(UPLOADS_DIR, { recursive: true });

// 01-core-server.js only listens when run directly, so the wrapper starts the listener itself.
function boot() { const core = require('./01-core-server.js'); const PORT = process.env.PORT || 4000; core.app.listen(PORT, '0.0.0.0', () => console.log(`\n[CUSTODY] Custodial Centre MS running on port ${PORT} (via start.js)`)); }
if (!process.env.DATABASE_URL) { console.log('[PERSIST] DATABASE_URL not set — running with local files only.'); boot(); return; }

const { Pool } = require('pg');
// Remove ?sslmode=... from the URL: pg would then verify the certificate strictly and Aiven's CA would be rejected
// ("self-signed certificate in certificate chain"). We set SSL ourselves below.
function cleanUrl(u) { try { const x = new URL(u); ['sslmode', 'uselibpqcompat', 'sslrootcert', 'ssl'].forEach(k => x.searchParams.delete(k)); return x.toString(); } catch { return u; } }
const pool = new Pool({ connectionString: cleanUrl(process.env.DATABASE_URL), ssl: process.env.DB_SSL === 'false' ? undefined : { rejectUnauthorized: false }, max: 2, connectionTimeoutMillis: 15000 });
const log = (...a) => console.log('[PERSIST]', ...a);

async function ensureTables() {
  await pool.query(`CREATE TABLE IF NOT EXISTS persist_snapshots (id BIGSERIAL PRIMARY KEY, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), size_bytes INTEGER, data BYTEA NOT NULL)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS persist_files (path TEXT PRIMARY KEY, size_bytes INTEGER, mtime_ms BIGINT, data BYTEA NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
}
function walk(dir, base = dir, out = []) {
  for (const e of fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p, base, out); else out.push(path.relative(base, p).split(path.sep).join('/')); }
  return out;
}
async function restore() {
  await ensureTables();
  const snap = (await pool.query('SELECT id,created_at,data FROM persist_snapshots ORDER BY id DESC LIMIT 1')).rows[0];
  if (snap) {
    for (const f of [DB_PATH, DB_PATH + '-wal', DB_PATH + '-shm']) { try { fs.unlinkSync(f); } catch {} }
    fs.writeFileSync(DB_PATH, zlib.gunzipSync(snap.data));
    log(`Database restored from snapshot #${snap.id} (${new Date(snap.created_at).toISOString()}).`);
  } else log('No snapshot found yet — starting a new database.');
  const files = (await pool.query('SELECT path,data,mtime_ms FROM persist_files')).rows;
  for (const f of files) { const p = path.join(UPLOADS_DIR, f.path); if (!path.resolve(p).startsWith(path.resolve(UPLOADS_DIR))) continue; fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, f.data); const t = new Date(Number(f.mtime_ms)); try { fs.utimesSync(p, t, t); } catch {} }
  log(`${files.length} uploaded file(s) restored.`);
}

let Database, ro = null, lastVersion = null, busy = false, lastFiles = new Map();
function openRo() { if (!fs.existsSync(DB_PATH)) return null; if (!Database) Database = require('better-sqlite3'); if (!ro) ro = new Database(DB_PATH, { readonly: false, fileMustExist: true }); return ro; }
async function snapshot(force) {
  if (busy) return; busy = true;
  try {
    const d = openRo();
    if (d) {
      const v = d.pragma('data_version', { simple: true });
      if (force || v !== lastVersion) {
        const tmp = path.join(DATA_DIR, `.snap-${process.pid}.db`);
        await d.backup(tmp);
        const gz = zlib.gzipSync(fs.readFileSync(tmp)); fs.unlinkSync(tmp);
        await pool.query('INSERT INTO persist_snapshots(size_bytes,data) VALUES($1,$2)', [gz.length, gz]);
        await pool.query('DELETE FROM persist_snapshots WHERE id NOT IN (SELECT id FROM persist_snapshots ORDER BY id DESC LIMIT $1)', [KEEP]);
        lastVersion = v; log(`Snapshot saved (${Math.round(gz.length / 1024)} KB).`);
      }
    }
    // uploaded files: save new/changed, remove deleted
    const now = new Map();
    for (const rel of walk(UPLOADS_DIR)) { const st = fs.statSync(path.join(UPLOADS_DIR, rel)); const sig = `${st.size}:${Math.floor(st.mtimeMs)}`; now.set(rel, sig); if (lastFiles.get(rel) !== sig) { await pool.query('INSERT INTO persist_files(path,size_bytes,mtime_ms,data) VALUES($1,$2,$3,$4) ON CONFLICT(path) DO UPDATE SET size_bytes=$2,mtime_ms=$3,data=$4,updated_at=now()', [rel, st.size, Math.floor(st.mtimeMs), fs.readFileSync(path.join(UPLOADS_DIR, rel))]); } }
    for (const rel of lastFiles.keys()) if (!now.has(rel)) await pool.query('DELETE FROM persist_files WHERE path=$1', [rel]);
    lastFiles = now;
  } catch (e) { console.error('[PERSIST] snapshot failed:', e.message); } finally { busy = false; }
}

(async () => {
  try { await restore(); } catch (e) { console.error('[PERSIST] FATAL: cannot reach the backup database, refusing to start with empty data:', e.message); process.exit(1); }
  boot();
  setTimeout(async () => { await snapshot(true); setInterval(() => snapshot(false), EVERY_MS); }, 8000);
  let closing = false;
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, async () => { if (closing) return; closing = true; log('Shutting down — saving last snapshot…'); try { await snapshot(true); } catch {} process.exit(0); });
})();
