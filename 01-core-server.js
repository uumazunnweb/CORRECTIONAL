/* ============================================================================
   CUSTODIAL CENTRE MANAGEMENT SYSTEM — SECTION 1: CORE SERVER & DATABASE
   ----------------------------------------------------------------------------
   Single entry point. Opens the SQLite database, defines roles / access rules /
   registration numbers / branding / language, the shared HTML shell, and loads
   every NN-*.js section file in order.
   Run with:  npm install && npm start   (listens on process.env.PORT)
============================================================================ */

require('dotenv').config();
const path = require('path');
const fs = require('fs');
const express = require('express');
const session = require('express-session');
const Database = require('better-sqlite3');

// ---------------------------------------------------------------------------
// 1.1 PATHS  (DATA_DIR and UPLOADS_DIR come from the environment on Render)
// ---------------------------------------------------------------------------
const ROOT = __dirname;
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const PUBLIC_DIR = path.join(ROOT, 'public');
const UPLOADS_DIR = process.env.UPLOADS_DIR || path.join(ROOT, 'uploads');
[DATA_DIR, PUBLIC_DIR, UPLOADS_DIR].forEach(d => { if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true }); });
process.env.DATA_DIR = DATA_DIR;
process.env.UPLOADS_DIR = UPLOADS_DIR;

// ---------------------------------------------------------------------------
// 1.2 DATABASE  (new file name: custody.db)
// ---------------------------------------------------------------------------
const DB_FILE = 'custody.db';
const db = new Database(path.join(DATA_DIR, DB_FILE));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
  CREATE TABLE IF NOT EXISTS roles (
    id INTEGER PRIMARY KEY AUTOINCREMENT, role_key TEXT UNIQUE NOT NULL, role_name TEXT NOT NULL, description TEXT
  );
  CREATE TABLE IF NOT EXISTS users (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    display_id         TEXT UNIQUE,              -- e.g. CMD/CTL/2026/000001
    full_name          TEXT,
    email              TEXT UNIQUE,
    phone              TEXT UNIQUE,
    password_hash      TEXT,
    role_key           TEXT NOT NULL,
    status             TEXT NOT NULL DEFAULT 'pending_activation',
    must_change_pw     INTEGER NOT NULL DEFAULT 1,
    profile_complete   INTEGER NOT NULL DEFAULT 0,
    edc_password_hash  TEXT,
    photo_path         TEXT,
    created_at         TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at         TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (role_key) REFERENCES roles(role_key)
  );
  CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, user_name TEXT, user_role TEXT, module TEXT, action TEXT,
    record_ref TEXT, old_value TEXT, new_value TEXT, ip_address TEXT, status TEXT DEFAULT 'success', created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS counters (counter_key TEXT PRIMARY KEY, last_value INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS sessions (sid TEXT PRIMARY KEY, sess TEXT NOT NULL, expires INTEGER NOT NULL);
`);

// Optional text fields: trim, and save NULL when blank (so UNIQUE never fails on blanks)
function nul(v) {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
}
// Plain-language message for database errors (never a bare "Server Error")
function friendlyDbError(e) {
  const m = String((e && e.message) || '');
  if (/UNIQUE constraint failed: users\.phone/.test(m)) return 'This phone number is already used by another record. Leave the phone blank or use a different number.';
  if (/UNIQUE constraint failed: users\.email/.test(m)) return 'This email address is already used by another record. Leave the email blank or use a different one.';
  if (/UNIQUE constraint failed/.test(m)) return 'A record with the same unique value already exists. Please check the details and try again.';
  if (/FOREIGN KEY/.test(m)) return 'One of the linked records no longer exists. Please go back and choose again.';
  if (/NOT NULL constraint failed/.test(m)) return 'A required field is missing. Please go back and fill in all required fields.';
  return 'The record could not be saved. Please check the details and try again.';
}

// ---------------------------------------------------------------------------
// ORGANISATION CODE (from env ORG_CODE, editable later in Settings)
// ---------------------------------------------------------------------------
function getOrgCode() {
  try {
    const row = db.prepare(`SELECT value FROM settings WHERE key = 'org_code'`).get();
    if (row && row.value) return row.value;
  } catch (e) { /* ignore */ }
  return String(process.env.ORG_CODE || 'CMD').trim().toUpperCase().replace(/[^A-Z0-9]/g, '') || 'CMD';
}
function setOrgCode(v) {
  const clean = String(v || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!clean) return false;
  db.prepare(`INSERT INTO settings (key, value) VALUES ('org_code', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(clean);
  return true;
}

// ---------------------------------------------------------------------------
// ROLES — one registry (see the Roles sheet). Internal key = lowercase prefix.
// ---------------------------------------------------------------------------
const ROLE_META = {
  ctl: { name: 'Controller of Corrections',        prefix: 'CTL', desc: 'Head of the command — full access', fields: [['office', 'Office / Unit']] },
  dct: { name: 'Deputy Controller',                prefix: 'DCT', desc: 'Deputy to the Controller', fields: [['office', 'Office / Unit']] },
  ict: { name: 'Head of ICT',                      prefix: 'ICT', desc: 'System / technical administration', fields: [['qualification', 'Qualification / Certification'], ['office', 'Office / Unit']] },
  reg: { name: 'Registry / Admin Officer',         prefix: 'REG', desc: 'Registry, records and correspondence', fields: [['office', 'Office / Unit']] },
  cco: { name: 'Chief Custodial Officer',          prefix: 'CCO', desc: 'Head of Custody & Security', fields: [['rank', 'Rank'], ['service_no', 'Service No.'], ['custody_unit', 'Custody Unit'], ['duty_days', 'Duty Days']] },
  cus: { name: 'Custodial Officer (Warder)',       prefix: 'CUS', desc: 'Custody & Security officer', fields: [['rank', 'Rank'], ['service_no', 'Service No.'], ['block_assigned', 'Block Assigned'], ['shift', 'Shift (Morning / Afternoon / Night)']] },
  wro: { name: 'Welfare & Rehabilitation Officer', prefix: 'WRO', desc: 'Welfare and rehabilitation of inmates', fields: [['qualification', 'Qualification'], ['programme_area', 'Programme Area'], ['shift', 'Shift']] },
  med: { name: 'Medical Officer',                  prefix: 'MED', desc: 'Clinic in custody (optional role)', fields: [['license_no', 'Licence No.'], ['qualification', 'Qualification'], ['clinic_unit', 'Clinic Unit'], ['shift', 'Shift']] },
  rec: { name: 'Records Officer',                  prefix: 'REC', desc: 'Records and documentation', fields: [['records_unit', 'Records Unit'], ['qualification', 'Qualification'], ['service_no', 'Service No.']] },
  lcl: { name: 'Legal & Court Liaison Officer',    prefix: 'LCL', desc: 'Legal unit and court liaison', fields: [['qualification', 'Qualification'], ['call_to_bar_no', 'Call-to-Bar No.'], ['court_circuit', 'Court Circuit']] },
  stf: { name: 'Other Authorised Staff',           prefix: 'STF', desc: 'Access granted feature by feature by the Controller', fields: [['department', 'Department / Unit']] },
  inm: { name: 'Inmate',                           prefix: 'INM', desc: 'Inmate record (no login by default)', fields: [] },
};
const FULL_ACCESS_ROLES = ['ctl', 'dct'];
const STAFF_ROLE_KEYS = Object.keys(ROLE_META).filter(k => k !== 'inm');
const insertRole = db.prepare(`INSERT INTO roles (role_key, role_name, description) VALUES (?, ?, ?)
  ON CONFLICT(role_key) DO UPDATE SET role_name = excluded.role_name, description = excluded.description`);
db.transaction(() => Object.entries(ROLE_META).forEach(([k, m]) => insertRole.run(k, m.name, m.desc)))();
try { db.exec(`ALTER TABLE users ADD COLUMN extra_json TEXT`); } catch (e) { /* exists */ }
function parseExtra(u) { try { return JSON.parse((u && u.extra_json) || '{}'); } catch (e) { return {}; } }

// Which modules each role may open (ctl, dct = everything; stf = per-feature grants)
const ROLE_ACCESS = {
  ict: ['staff', 'audit', 'settings', 'backup', 'access', 'api', 'notifications', 'reports', 'chat', 'groups', 'documents'],
  reg: ['inmates', 'blocks', 'documents', 'notifications', 'reports', 'chat', 'groups', 'staff'],
  cco: ['inmates', 'blocks', 'inspections', 'transfers', 'visitors', 'documents', 'reports', 'chat', 'groups', 'staff'],
  cus: ['inmates', 'blocks', 'inspections', 'assets', 'visitors', 'documents', 'chat', 'groups'],
  wro: ['inmates', 'programmes', 'visitors', 'welfare', 'notifications', 'chat', 'groups'],
  med: ['inmates', 'blocks', 'documents', 'notifications', 'chat', 'groups'],
  rec: ['inmates', 'cases', 'documents', 'reports', 'notifications', 'chat', 'groups'],
  lcl: ['inmates', 'cases', 'transfers', 'documents', 'chat', 'groups'],
  inm: ['notifications', 'chat'],
};
// CONFIDENTIAL modules: only the roles the Roles sheet lists (ctl / dct have full access).
// The Roles sheet lists no role for Release / Discharge, so it is Controller + Deputy only.
const CONFIDENTIAL_MODULES = {
  cases:     ['ctl', 'dct', 'rec', 'lcl'],
  transfers: ['ctl', 'dct', 'cco', 'lcl'],
  releases:  ['ctl', 'dct'],
};
// Roles that may SEE case details (offence, court, sentence, release date) inside the inmate record
const CASE_VIEW_ROLES = ['ctl', 'dct', 'reg', 'cco', 'rec', 'lcl'];
// Roles that may register / edit inmates
const INMATE_WRITE_ROLES = ['ctl', 'dct', 'reg', 'cco', 'rec'];
const PATH_MODULE = [['/inmates', 'inmates'], ['/blocks', 'blocks'], ['/welfare', 'welfare'], ['/inspections', 'inspections'], ['/assets', 'assets'],
  ['/cases', 'cases'], ['/visitors', 'visitors'], ['/transfers', 'transfers'], ['/releases', 'releases'], ['/programmes', 'programmes'],
  ['/documents', 'documents'], ['/reports', 'reports'], ['/staff', 'staff'], ['/audit-logs', 'audit'], ['/settings', 'settings'], ['/backup', 'backup'],
  ['/access-control', 'access'], ['/api/v1', 'api_public'], ['/api', 'api'], ['/notifications', 'notifications'], ['/chat', 'chat'], ['/groups', 'groups']];

// Registration number:  {ORG_CODE}/{PREFIX}/{YEAR}/{6-digit serial}
// One atomic counter per prefix and year.
function nextNumber(a, b) {
  const prefix = String(b || a).toUpperCase();          // legacy callers pass (counterKey, prefix)
  const year = new Date().getFullYear();
  const key = `${prefix}:${year}`;
  const tx = db.transaction(() => {
    db.prepare(`INSERT INTO counters (counter_key, last_value) VALUES (?, 0) ON CONFLICT(counter_key) DO NOTHING`).run(key);
    db.prepare(`UPDATE counters SET last_value = last_value + 1 WHERE counter_key = ?`).run(key);
    return db.prepare(`SELECT last_value FROM counters WHERE counter_key = ?`).get(key).last_value;
  });
  return `${getOrgCode()}/${prefix}/${year}/${String(tx()).padStart(6, '0')}`;
}

function logAudit({ user = null, module, action, record_ref = null, old_value = null, new_value = null, ip = null, status = 'success' }) {
  db.prepare(`INSERT INTO audit_logs (user_id, user_name, user_role, module, action, record_ref, old_value, new_value, ip_address, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    user ? user.id : null, user ? user.full_name : 'system', user ? user.role_key : 'system',
    module, action, record_ref,
    old_value ? JSON.stringify(old_value) : null, new_value ? JSON.stringify(new_value) : null, ip, status);
}

// ---------------------------------------------------------------------------
// 1.3 BRANDING — sober navy with khaki / gold
// ---------------------------------------------------------------------------
const BRAND = {
  systemName: 'CUSTODIAL CENTRE MANAGEMENT SYSTEM',
  shortName: 'CUSTODIAL CENTRE MS',
  motto: 'Safe Custody. Humane Treatment. Rehabilitation.',
  footer: 'Custodial Centre Management System — Safe Custody, Humane Treatment.',
  logo: '/logo.png',
  colors: {
    navy: '#14233C', navyDark: '#0B1626', green: '#4F6B3A', orange: '#B8902F', purple: '#4A4E69',
    brown: '#7A6A3F', teal: '#3E5C76', red: '#9B2C2C', bg: '#F3F1EA', card: '#FFFFFF', border: '#DDD8C9',
    textMain: '#1B1F27', textMute: '#5E6270',
  },
  font: `'Inter', 'Roboto', -apple-system, sans-serif`,
};
db.prepare(`INSERT OR IGNORE INTO settings (key, value) VALUES ('branding', ?)`).run(JSON.stringify(BRAND));
try { const saved = JSON.parse(db.prepare(`SELECT value FROM settings WHERE key='branding'`).get().value); ['systemName', 'shortName', 'motto', 'footer'].forEach(k => { if (saved[k]) BRAND[k] = saved[k]; }); } catch (e) { /* ignore */ }

// ---------------------------------------------------------------------------
// 1.4 EXPRESS APP
// ---------------------------------------------------------------------------
const app = express();
app.set('trust proxy', 1); // Render sits behind a proxy
const FRONTEND_URL = process.env.FRONTEND_URL || ''; // e.g. https://www.yourcentre.com (Whogohost)
app.use((req, res, next) => {
  if (FRONTEND_URL && req.headers.origin === FRONTEND_URL.replace(/\/$/, '')) {
    res.setHeader('Access-Control-Allow-Origin', req.headers.origin);
    res.setHeader('Vary', 'Origin');
  }
  next();
});
app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ extended: true, limit: '15mb' }));
app.use(express.static(PUBLIC_DIR));

// SQLite-backed session store (no extra package, replaces MemoryStore)
class SqliteSessionStore extends session.Store {
  constructor() {
    super();
    this._get = db.prepare('SELECT sess FROM sessions WHERE sid = ? AND expires > ?');
    this._set = db.prepare('INSERT INTO sessions (sid, sess, expires) VALUES (?, ?, ?) ON CONFLICT(sid) DO UPDATE SET sess = excluded.sess, expires = excluded.expires');
    this._del = db.prepare('DELETE FROM sessions WHERE sid = ?');
    this._clean = db.prepare('DELETE FROM sessions WHERE expires <= ?');
    setInterval(() => { try { this._clean.run(Date.now()); } catch (e) { /* ignore */ } }, 15 * 60 * 1000).unref();
  }
  _exp(sess) { return sess && sess.cookie && sess.cookie.expires ? new Date(sess.cookie.expires).getTime() : Date.now() + 8 * 3600 * 1000; }
  get(sid, cb) { try { const r = this._get.get(sid, Date.now()); cb(null, r ? JSON.parse(r.sess) : null); } catch (e) { cb(e); } }
  set(sid, sess, cb) { try { this._set.run(sid, JSON.stringify(sess), this._exp(sess)); cb && cb(null); } catch (e) { cb && cb(e); } }
  destroy(sid, cb) { try { this._del.run(sid); cb && cb(null); } catch (e) { cb && cb(e); } }
  touch(sid, sess, cb) { try { this._set.run(sid, JSON.stringify(sess), this._exp(sess)); cb && cb(null); } catch (e) { cb && cb(e); } }
}
let SESSION_SECRET = process.env.SESSION_SECRET;
if (!SESSION_SECRET) {
  SESSION_SECRET = require('crypto').randomBytes(32).toString('hex');
  console.warn('[CUSTODY] SESSION_SECRET is not set — using a temporary random secret. Everyone will be logged out on every restart. Set SESSION_SECRET in the environment.');
}
app.use(session({
  store: new SqliteSessionStore(),
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 1000 * 60 * 60 * 8 }, // 8 hours
}));

// ---------------------------------------------------------------------------
// 1.4b LANGUAGE SYSTEM (per-user, English default, English + Hausa)
// A user's language choice does NOT change any other user's language.
// Priority: logged-in user's saved preference > cookie > default 'en'.
// ---------------------------------------------------------------------------
try { db.exec(`ALTER TABLE users ADD COLUMN preferred_language TEXT DEFAULT 'en'`); } catch (e) { /* column already exists */ }

const SUPPORTED_LANGS = ['en', 'ha'];
const LANG_META = { en: { label: 'English', flag: '🇬🇧' }, ha: { label: 'Hausa', flag: '🇳🇬' } };
const TRANSLATIONS = {
  en: {
    dashboard: 'Dashboard', inmates: 'Inmates', blocks: 'Cell Blocks', welfare: 'Inmate Welfare', inspections: 'Inspections & Incidents',
    assets: 'Assets & Equipment', cases: 'Case & Sentence', visitors: 'Visitors Log', transfers: 'Transfers', releases: 'Release / Discharge',
    programmes: 'Rehabilitation Programmes', documents: 'Case Documents', notifications: 'Notifications', reports: 'Reports', staff: 'Staff',
    edc: 'Enterprise Data Center', audit_logs: 'Audit Logs', settings: 'Settings', chat: 'Chat', groups: 'Groups', modules: 'Module Management',
    appearance: 'Appearance', search_placeholder: 'Search inmates, blocks, visitors, staff...', login: 'Login', logout: 'Logout',
    install_app: '📲 Install App', language: 'Language',
  },
  ha: {
    dashboard: 'Dashboard', inmates: 'Fursunoni', blocks: 'Sassan Kurkuku', welfare: 'Jin Daɗin Fursunoni', inspections: 'Bincike da Rahoton Abubuwan da Suka Faru',
    assets: 'Kadarori da Kayan Aiki', cases: 'Shari\u2019a da Hukunci', visitors: 'Littafin Baƙi', transfers: 'Canja Wuri', releases: 'Sakin Fursuna',
    programmes: 'Shirye-shiryen Gyaran Hali', documents: 'Takardun Shari\u2019a', notifications: 'Sanarwa', reports: 'Rahotanni', staff: 'Ma\u2019aikata',
    edc: 'Enterprise Data Center', audit_logs: 'Rikodin Ayyuka', settings: 'Saitunan Tsarin', chat: 'Hira', groups: 'Kungiyoyi', modules: 'Sarrafa Sassa',
    appearance: 'Kamanni', search_placeholder: 'Bincika fursunoni, sassa, baƙi, ma\u2019aikata...', login: 'Shiga', logout: 'Fita',
    install_app: '📲 Shigar da App', language: 'Harshe',
  },
};
const LANG_STATE = { value: 'en' };
function getCookieVal(req, name) {
  const header = req.headers.cookie || '';
  const match = header.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
  return match ? decodeURIComponent(match[1]) : null;
}
app.use((req, res, next) => {
  let lang = 'en';
  if (req.session && req.session.user && req.session.user.preferred_language && SUPPORTED_LANGS.includes(req.session.user.preferred_language)) {
    lang = req.session.user.preferred_language;
  } else {
    const cookieLang = getCookieVal(req, 'fgm_lang');
    if (SUPPORTED_LANGS.includes(cookieLang)) lang = cookieLang;
  }
  LANG_STATE.value = lang;
  req.fgmLang = lang;
  next();
});
function t(key) { return (TRANSLATIONS[LANG_STATE.value] && TRANSLATIONS[LANG_STATE.value][key]) || TRANSLATIONS.en[key] || key; }
app.get('/lang/:code', (req, res) => {
  const code = SUPPORTED_LANGS.includes(req.params.code) ? req.params.code : 'en';
  res.cookie('fgm_lang', code, { maxAge: 365 * 24 * 60 * 60 * 1000 });
  if (req.session && req.session.user) {
    try {
      db.prepare(`UPDATE users SET preferred_language = ? WHERE id = ?`).run(code, req.session.user.id);
      req.session.user.preferred_language = code;
    } catch (e) { /* ignore */ }
  }
  res.redirect(req.get('referer') || '/dashboard');
});

// ---------------------------------------------------------------------------
// 1.4c THEME / APPEARANCE SYSTEM (GM-configurable, does not touch business logic)
// BRAND.colors is mutated in place at runtime so every already-loaded module
// (which reads BRAND.colors fresh on every renderShell call) reflects it
// immediately, the same pattern used for live branding edits.
// ---------------------------------------------------------------------------
db.exec(`
  CREATE TABLE IF NOT EXISTS themes (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    theme_key   TEXT UNIQUE NOT NULL,
    theme_name  TEXT NOT NULL,
    colors_json TEXT NOT NULL,
    is_active   INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT DEFAULT CURRENT_TIMESTAMP
  );
`);
const THEME_PRESETS = {
  navy_khaki: {
    theme_name: 'Navy / Khaki & Gold (Default)',
    colors: { navy: '#14233C', navyDark: '#0B1626', green: '#4F6B3A', orange: '#B8902F', purple: '#4A4E69', brown: '#7A6A3F', teal: '#3E5C76', red: '#9B2C2C', bg: '#F3F1EA', card: '#FFFFFF', border: '#DDD8C9', textMain: '#1B1F27', textMute: '#5E6270' },
  },
  dark: {
    theme_name: 'Dark',
    colors: { navy: '#12151C', navyDark: '#0A0C11', green: '#6F9A4F', orange: '#D4AC4A', purple: '#8A8FB5', brown: '#A08A4E', teal: '#5F86A8', red: '#D05555', bg: '#0F1116', card: '#1A1D26', border: '#2A2E3A', textMain: '#EDEFF4', textMute: '#9BA3B4' },
  },
};
(function seedThemes() {
  const insertTheme = db.prepare(`INSERT OR IGNORE INTO themes (theme_key, theme_name, colors_json, is_active) VALUES (?,?,?,?)`);
  let i = 0;
  for (const key in THEME_PRESETS) {
    insertTheme.run(key, THEME_PRESETS[key].theme_name, JSON.stringify(THEME_PRESETS[key].colors), i === 0 ? 1 : 0);
    i++;
  }
  const active = db.prepare(`SELECT * FROM themes WHERE is_active = 1 LIMIT 1`).get();
  if (active) { try { Object.assign(BRAND.colors, JSON.parse(active.colors_json)); } catch (e) {} }
})();

// Attach shared helpers to every request so section files can use req.app.locals
app.locals.db = db;
app.locals.BRAND = BRAND;
app.locals.nextNumber = nextNumber;
app.locals.logAudit = logAudit;

// ---------------------------------------------------------------------------
// 1.5 SHARED HTML SHELL
// Every section re-uses this so the whole app has ONE consistent look.
// Usage from other files: const { renderShell } = req.app.locals;
// ---------------------------------------------------------------------------
function isModuleEnabled(key) {
  try {
    const row = db.prepare(`SELECT enabled FROM module_settings WHERE module_key = ?`).get(key);
    return row ? !!row.enabled : true; // fail-open (visible) if not yet configured
  } catch (e) { return true; }
}
function staffHasFeature(userId, key) {
  try {
    const row = db.prepare(`SELECT 1 FROM staff_permissions WHERE user_id = ? AND feature_key = ? AND granted = 1`).get(userId, key);
    return !!row;
  } catch (e) { return false; }
}
function requireModule(key) {
  return function (req, res, next) {
    if (isModuleEnabled(key)) return next();
    const body = renderShell({
      title: 'Feature Unavailable', activeMenu: '', user: req.session.user,
      bodyHtml: `<div class="card" style="max-width:520px;margin:40px auto;text-align:center;">
        <h2 style="margin-bottom:10px;">This feature is currently disabled</h2>
        <p style="color:var(--mute);font-size:13px;">The Controller has turned this module off. Your data is safe and will return automatically once it is re-enabled.</p>
        <a href="/dashboard" class="btn" style="margin-top:16px;display:inline-block;">Back to Dashboard</a>
      </div>`
    });
    res.status(403).send(body);
  };
}
function requireModuleApi(key) {
  return function (req, res, next) {
    if (isModuleEnabled(key)) return next();
    res.status(403).json({ error: 'Module disabled by administrator' });
  };
}
function requireStaffFeature(key) {
  return function (req, res, next) {
    const u = req.session.user;
    if (!u) return res.redirect('/login');
    if (u.role_key !== 'stf') return next(); // other roles unaffected by this gate
    if (staffHasFeature(u.id, key)) return next();
    return res.status(403).send(renderShell({
      title: 'Access Denied', activeMenu: '', user: u,
      bodyHtml: '<div class="card" style="max-width:480px;margin:40px auto;text-align:center;"><h2>Access Denied</h2><p style="color:var(--mute);font-size:13px;margin-top:8px;">The Controller has not granted you access to this feature.</p><a href="/dashboard" class="btn" style="margin-top:16px;display:inline-block;">Back to Dashboard</a></div>'
    }));
  };
}

function renderShell({ title = BRAND.shortName, activeMenu = '', user = null, bodyHtml = '', extraHead = '' }) {
  const c = BRAND.colors;
  return `<!DOCTYPE html>
<html lang="${LANG_STATE.value}">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${title} — ${BRAND.shortName}</title>
<link rel="manifest" href="/manifest.json" />
<meta name="theme-color" content="${c.navy}" />
<link rel="icon" href="/icon-192.png" />
<link rel="apple-touch-icon" href="/icon-192.png" />
<meta name="mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
<meta name="apple-mobile-web-app-title" content="${BRAND.shortName}" />
<style>
  :root{
    --navy:${c.navy}; --navy-dark:${c.navyDark}; --green:${c.green}; --orange:${c.orange};
    --purple:${c.purple}; --brown:${c.brown}; --teal:${c.teal}; --red:${c.red};
    --bg:${c.bg}; --card:${c.card}; --border:${c.border}; --text:${c.textMain}; --mute:${c.textMute};
  }
  *{box-sizing:border-box;margin:0;padding:0;}
  body{font-family:${BRAND.font};background:var(--bg);color:var(--text);}
  a{text-decoration:none;color:inherit;}
  .layout{display:flex;min-height:100vh;}
  .sidebar{width:250px;background:var(--navy);color:#fff;display:flex;flex-direction:column;flex-shrink:0;}
  .sidebar .brand{display:flex;align-items:center;gap:10px;padding:18px 16px;border-bottom:1px solid rgba(255,255,255,.12);}
  .sidebar .brand img{width:38px;height:38px;object-fit:contain;background:#fff;border-radius:8px;padding:3px;}
  .sidebar .brand span{font-size:13px;font-weight:600;line-height:1.2;}
  .sidebar nav{flex:1;padding:10px 8px;overflow-y:auto;}
  .sidebar nav a{display:block;padding:10px 14px;border-radius:8px;font-size:14px;color:rgba(255,255,255,.85);margin-bottom:2px;}
  .sidebar nav a:hover{background:rgba(255,255,255,.08);}
  .sidebar nav a.active{background:var(--orange);color:#fff;font-weight:600;}
  .main{flex:1;display:flex;flex-direction:column;min-width:0;}
  .topbar{height:60px;background:#fff;border-bottom:1px solid var(--border);display:flex;align-items:center;justify-content:space-between;padding:0 20px;position:sticky;top:0;z-index:10;}
  .topbar .search{flex:1;max-width:420px;}
  .topbar .search input{width:100%;padding:9px 14px;border:1px solid var(--border);border-radius:8px;font-size:13px;}
  .topbar .right{display:flex;align-items:center;gap:16px;font-size:13px;color:var(--mute);}
  .content{padding:22px;flex:1;}
  .footer{padding:14px 22px;font-size:12px;color:var(--mute);text-align:center;border-top:1px solid var(--border);background:#fff;}
  .card{background:var(--card);border:1px solid var(--border);border-radius:12px;padding:18px;}
  .btn{display:inline-block;padding:9px 16px;border-radius:8px;border:none;background:var(--navy);color:#fff;font-size:13px;font-weight:600;cursor:pointer;}
  .btn.orange{background:var(--orange);}
  .btn.green{background:var(--green);}
  .btn.red{background:var(--red);}
  .badge{display:inline-block;padding:3px 10px;border-radius:999px;font-size:11px;font-weight:600;}
  .badge.green{background:#E6F4EA;color:var(--green);}
  .badge.orange{background:#FEF0E2;color:var(--orange);}
  .badge.red{background:#FCE8E8;color:var(--red);}
  .badge.gray{background:#EEF0F2;color:var(--mute);}
  .langMenu.open{display:block !important;}
  .langMenu a:hover{background:#F4F6F8;}
  /* -------------------------------------------------------------------
     SECTION 24 -- MOBILE / RESPONSIVE UX
     Below 860px: sidebar becomes an off-canvas drawer toggled by a
     hamburger button injected into the topbar; content takes full width.
  --------------------------------------------------------------------- */
  .menuToggle{display:none;background:none;border:none;color:var(--navy);font-size:20px;cursor:pointer;padding:4px 8px;}
  @media(max-width:860px){
    .layout{position:relative;}
    .sidebar{position:fixed;left:-260px;top:0;bottom:0;z-index:50;transition:left .22s ease;box-shadow:4px 0 24px rgba(0,0,0,.25);}
    .sidebar.mobileOpen{left:0;}
    .menuToggle{display:inline-block;}
    .topbar .search{display:none;}
    .content{padding:14px;}
    .card{padding:14px;}
    table{font-size:12px;}
  }
  @media(max-width:480px){
    .qv-panel{width:100vw;max-width:100vw;right:-100vw;}
    .topbar .right span{display:none;}
  }
  ${extraHead}
</style>
</head>
<body>
<div class="layout">
  <aside class="sidebar">
    <div class="brand">
      <img src="${BRAND.logo}" alt="logo" />
      <span>${BRAND.shortName}<br/><small style="opacity:.7;font-weight:400;">${BRAND.motto}</small></span>
    </div>
    <nav>
      ${(function () {
        const role = user ? user.role_key : null;
        const links = [];
        const add = (href, key, label) => links.push(sidebarLink(href, label || t(key), activeMenu));
        add('/dashboard', 'dashboard');
        if (role) {
          // [module key, href, label key, module-switch key]
          const ITEMS = [
            ['inmates', '/inmates', 'inmates'], ['blocks', '/blocks', 'blocks'], ['welfare', '/welfare', 'welfare', 'welfare'],
            ['inspections', '/inspections', 'inspections'], ['assets', '/assets', 'assets'],
            ['cases', '/cases', 'cases', 'cases'], ['visitors', '/visitors', 'visitors', 'visitors'], ['transfers', '/transfers', 'transfers', 'transfers'],
            ['releases', '/releases', 'releases', 'releases'], ['programmes', '/programmes', 'programmes', 'programmes'],
            ['documents', '/documents', 'documents', 'documents'], ['notifications', '/notifications', 'notifications', 'notifications'],
            ['reports', '/reports', 'reports', 'reports'], ['chat', '/chat', 'chat', 'chat'], ['groups', '/groups', 'groups', 'group_chat'],
            ['staff', '/staff', 'staff'],
          ];
          ITEMS.forEach(([mod, href, label, sw]) => {
            if (!canAccessModule(user, mod)) return;
            if (sw && !isModuleEnabled(sw)) return;
            add(href, label);
          });
          if (role === 'ctl') add('/edc', 'edc');
          if (canAccessModule(user, 'audit')) add('/audit-logs', 'audit_logs');
          if (role === 'ctl') { add('/modules', 'modules'); add('/appearance', 'appearance'); }
          if (canAccessModule(user, 'backup')) add('/backup', null, 'Backup & Recovery');
          if (canAccessModule(user, 'access')) add('/access-control', null, 'Access Control');
          if (canAccessModule(user, 'settings')) add('/settings', 'settings');
        }
        return links.join('\n      ');
      })()}
    </nav>
  </aside>
  <div class="main">
    <div class="topbar">
      <button class="menuToggle" onclick="document.querySelector('.sidebar').classList.toggle('mobileOpen')">&#9776;</button>
      <div class="search"><input type="text" placeholder="${t('search_placeholder')}" /></div>
      <div class="right">
        <div class="langSwitch" style="position:relative;">
          <button class="langBtn" style="background:#F4F6F8;border:1px solid var(--border);border-radius:8px;padding:8px 12px;font-size:12.5px;cursor:pointer;" onclick="document.getElementById('langMenu').classList.toggle('open')">${LANG_META[LANG_STATE.value].flag} ${LANG_META[LANG_STATE.value].label} ▾</button>
          <div id="langMenu" class="langMenu" style="display:none;position:absolute;top:calc(100% + 6px);right:0;background:#fff;border:1px solid var(--border);border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.12);min-width:140px;z-index:60;overflow:hidden;">
            ${SUPPORTED_LANGS.map(code => `<a href="/lang/${code}" style="display:block;padding:10px 14px;font-size:13px;color:var(--text);">${LANG_META[code].flag} ${LANG_META[code].label}</a>`).join('')}
          </div>
        </div>
        <button id="installAppBtn" class="btn green" style="display:none;" onclick="installCsApp()">${t('install_app')}</button>
        <span id="clock"></span>
        ${user ? `<span>${user.full_name || user.email}</span><a class="btn" href="/logout">${t('logout')}</a>` : `<a class="btn" href="/login">${t('login')}</a>`}
      </div>
    </div>
    <div class="content">
      ${bodyHtml}
    </div>
    <div class="footer">${BRAND.footer}</div>
  </div>
</div>

<!-- Quick View Panel (Section 7 engine) -->
<div id="qvOverlay" class="qv-overlay" onclick="closeQuickView()"></div>
<div id="qvPanel" class="qv-panel">
  <div class="qv-header">
    <span id="qvTitle">Quick View</span>
    <button onclick="closeQuickView()" class="qv-close">✕</button>
  </div>
  <div id="qvBody" class="qv-body"><div class="qv-loading">Loading...</div></div>
</div>
<style>
  .qv-overlay{position:fixed;inset:0;background:rgba(10,31,68,.45);display:none;z-index:40;}
  .qv-overlay.open{display:block;}
  .qv-panel{position:fixed;top:0;right:-420px;width:400px;max-width:92vw;height:100vh;background:#fff;z-index:41;box-shadow:-8px 0 30px rgba(0,0,0,.2);transition:right .25s ease;display:flex;flex-direction:column;}
  .qv-panel.open{right:0;}
  .qv-header{padding:16px 18px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;font-weight:700;font-size:14px;background:var(--navy);color:#fff;}
  .qv-close{background:none;border:none;color:#fff;font-size:16px;cursor:pointer;}
  .qv-body{padding:18px;overflow-y:auto;flex:1;font-size:13.5px;}
  .qv-loading{color:var(--mute);text-align:center;padding:40px 0;}
  .qv-row{display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px dashed var(--border);}
  .qv-row .k{color:var(--mute);}
  .qv-row .v{font-weight:600;text-align:right;}
</style>
<script>
  document.addEventListener('click', function(e){
    var menu = document.getElementById('langMenu');
    var btn = document.querySelector('.langBtn');
    if (menu && menu.classList.contains('open') && !menu.contains(e.target) && e.target !== btn) menu.classList.remove('open');
  });
  var _langBtn = document.querySelector('.langBtn');
  if (_langBtn) _langBtn.addEventListener('click', function(){ document.getElementById('langMenu').classList.toggle('open'); });
  function tick(){ document.getElementById('clock').textContent = new Date().toLocaleString(); }
  tick(); setInterval(tick, 1000);

  // Register service worker so the app becomes installable (PWA)
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    });
  }

  // Capture the browser's install prompt and expose a button for it
  let deferredInstallPrompt = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    const btn = document.getElementById('installAppBtn');
    if (btn) btn.style.display = 'inline-block';
  });
  function installCsApp(){
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    deferredInstallPrompt = null;
  }

  // ---- Quick View Panel Engine (Section 7) --------------------------------
  function openQuickView(url, title){
    const overlay = document.getElementById('qvOverlay');
    const panel = document.getElementById('qvPanel');
    const body = document.getElementById('qvBody');
    const titleEl = document.getElementById('qvTitle');
    titleEl.textContent = title || 'Quick View';
    body.innerHTML = '<div class="qv-loading">Loading...</div>';
    overlay.classList.add('open');
    panel.classList.add('open');
    fetch(url)
      .then(r => r.text())
      .then(html => { body.innerHTML = html; })
      .catch(() => { body.innerHTML = '<div class="qv-loading">Kuskure wajen loading. Sake gwadawa.</div>'; });
  }
  function closeQuickView(){
    document.getElementById('qvOverlay').classList.remove('open');
    document.getElementById('qvPanel').classList.remove('open');
  }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeQuickView(); });
</script>
</body>
</html>`;
}

function sidebarLink(href, label, activeMenu) {
  const active = activeMenu === label ? ' active' : '';
  return `<a class="${active.trim()}" href="${href}">${label}</a>`;
}

app.locals.renderShell = renderShell;

// ---------------------------------------------------------------------------
// 1.6 DYNAMIC MODULE LOADER
// Sections 2..26 each export: module.exports = function(app, ctx) { ...routes... }
// ctx = { db, BRAND, nextNumber, logAudit, renderShell }
// This lets us build the app one section at a time without ever breaking it.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// 1.5b ROLE → MODULE ACCESS GATE. One place decides who may open what.
// Confidential modules are enforced here for EVERY route (and again in their own
// route files) and every view is written to the audit log.
// ---------------------------------------------------------------------------
function canAccessModule(user, mod) {
  if (!user) return false;
  const role = user.role_key;
  if (CONFIDENTIAL_MODULES[mod]) return CONFIDENTIAL_MODULES[mod].includes(role);
  if (FULL_ACCESS_ROLES.includes(role)) return mod !== 'edc';
  if (role === 'stf') return staffHasFeature(user.id, mod);
  return (ROLE_ACCESS[role] || []).includes(mod);
}
function deniedPage(req, res, msg) {
  const u = req.session && req.session.user;
  const body = `<div class="card" style="max-width:480px;margin:40px auto;text-align:center;"><h2>Access Denied</h2><p style="color:var(--mute);font-size:13px;margin-top:8px;">${msg || 'Your role does not have access to this section.'}</p><a href="/dashboard" class="btn" style="margin-top:16px;display:inline-block;">Back to Dashboard</a></div>`;
  return res.status(403).send(renderShell({ title: 'Access Denied', activeMenu: '', user: u, bodyHtml: body }));
}
app.use((req, res, next) => {
  const u = req.session && req.session.user;
  if (!u) return next();
  const hit = PATH_MODULE.find(([p]) => req.path === p || req.path.startsWith(p + '/'));
  if (!hit) return next();
  const mod = hit[1];
  if (mod === 'api_public') return next();            // key-protected read-only API handles itself
  if (CONFIDENTIAL_MODULES[mod]) {
    const ok = CONFIDENTIAL_MODULES[mod].includes(u.role_key);
    try {
      logAudit({ user: u, module: 'CONFIDENTIAL: ' + mod, action: ok ? `${req.method} ${req.path}` : `Blocked ${req.method} ${req.path}`, ip: req.ip, status: ok ? 'success' : 'failed' });
    } catch (e) { /* never block on audit failure */ }
    if (!ok) return deniedPage(req, res, 'This is a confidential module. Your role is not authorised to open it.');
    return next();
  }
  if (FULL_ACCESS_ROLES.includes(u.role_key) || u.role_key === 'stf') return next(); // stf: per-route feature gates
  if ((ROLE_ACCESS[u.role_key] || []).includes(mod)) return next();
  return deniedPage(req, res);
});

// ---------------------------------------------------------------------------
// 1.5c AUTHENTICATED FILE SERVING  (replaces the public /uploads folder)
// ---------------------------------------------------------------------------
app.get('/uploads/:file', (req, res) => {
  const u = req.session && req.session.user;
  if (!u) return res.status(401).send('Please log in to view this file.');
  const file = path.basename(req.params.file);
  const full = path.join(UPLOADS_DIR, file);
  if (!fs.existsSync(full)) return res.status(404).send('File not found.');
  let allowed = false;
  if (file.startsWith('staff-')) allowed = true;                                          // staff photos: any logged-in user
  else if (file.startsWith('inmate-') || file.startsWith('nok-')) allowed = canAccessModule(u, 'inmates');
  else if (file.startsWith('doc-')) {
    const d = db.prepare(`SELECT category FROM documents WHERE file_path = ?`).get('/uploads/' + file);
    if (!canAccessModule(u, 'documents')) allowed = false;
    else if (d && CONFIDENTIAL_DOC_CATEGORIES.includes(d.category)) allowed = CONFIDENTIAL_MODULES.cases.includes(u.role_key) || CONFIDENTIAL_MODULES.releases.includes(u.role_key);
    else allowed = true;
  }
  if (!allowed) {
    try { logAudit({ user: u, module: 'Files', action: 'Blocked file request', record_ref: file, ip: req.ip, status: 'failed' }); } catch (e) { /* ignore */ }
    return deniedPage(req, res, 'You are not allowed to open this file.');
  }
  res.setHeader('Cache-Control', 'private, no-store');
  res.sendFile(full);
});

const CONFIDENTIAL_DOC_CATEGORIES = ['Committal Warrant', 'Remand Warrant', 'Court Order', 'Release Order'];

const ctx = { ROLE_META, ROLE_ACCESS, STAFF_ROLE_KEYS, FULL_ACCESS_ROLES, CONFIDENTIAL_MODULES, CASE_VIEW_ROLES, INMATE_WRITE_ROLES, CONFIDENTIAL_DOC_CATEGORIES,
  parseExtra, db, BRAND, nextNumber, logAudit, renderShell, t, isModuleEnabled, staffHasFeature, requireModule, requireModuleApi, requireStaffFeature,
  LANG_STATE, THEME_PRESETS, nul, friendlyDbError, getOrgCode, setOrgCode, canAccessModule, deniedPage, UPLOADS_DIR, DATA_DIR, DB_FILE };
const sectionFiles = fs.readdirSync(ROOT)
  .filter(f => /^\d{2}-.*\.js$/.test(f) && f !== '01-core-server.js')
  .sort();

sectionFiles.forEach(file => {
  try {
    const mount = require(path.join(ROOT, file));
    if (typeof mount === 'function') {
      mount(app, ctx);
      console.log(`[CUSTODY] Loaded ${file}`);
    }
  } catch (err) {
    console.error(`[CUSTODY] Failed to load ${file}:`, err.stack || err.message);
  }
});

// ---------------------------------------------------------------------------
// 1.7 FALLBACK ROOT (section 26 replaces it with a redirect) + HEALTH CHECK
// ---------------------------------------------------------------------------
app.get('/', (req, res) => res.redirect(req.session && req.session.user ? '/dashboard' : '/login'));
app.get('/health', (req, res) => {
  let dbOk = true;
  try { db.prepare('SELECT 1').get(); } catch (e) { dbOk = false; }
  res.status(dbOk ? 200 : 500).json({ status: dbOk ? 'ok' : 'error', app: 'custodial-centre-ms', time: new Date().toISOString() });
});

// Last-resort error handler: plain language, never a bare "Server Error"
app.use((err, req, res, next) => {
  console.error('[CUSTODY] Request error:', err && err.stack || err);
  if (res.headersSent) return next(err);
  const status = err && /UNIQUE|NOT NULL|FOREIGN KEY/.test(String(err.message)) ? 400 : (err && err.status) || 500;
  const msg = status === 400 ? friendlyDbError(err) : (err && err.code === 'LIMIT_FILE_SIZE' ? 'That file is too large. Please choose a smaller file.' : 'Something went wrong while processing your request. Please go back and try again.');
  res.status(err && err.code === 'LIMIT_FILE_SIZE' ? 400 : status).send(renderShell({ title: 'Problem', user: req.session && req.session.user, bodyHtml: `<div class="card" style="max-width:520px;margin:40px auto;text-align:center;"><h3 style="color:var(--red)">Could not complete this action</h3><p style="font-size:13px;margin:10px 0 16px;color:var(--mute);">${msg}</p><a class="btn" href="javascript:history.back()">Go back</a></div>` }));
});

// ---------------------------------------------------------------------------
// 1.8 START SERVER
// ---------------------------------------------------------------------------
const PORT = process.env.PORT || 4000;
if (require.main === module) {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`\n[CUSTODY] Custodial Centre MS running on port ${PORT} (database: ${DB_FILE}, org code: ${getOrgCode()})`);
    console.log(`[CUSTODY] Loaded ${sectionFiles.length} additional section file(s).`);
  });
}

module.exports = { app, db, BRAND, nextNumber, logAudit, renderShell };
