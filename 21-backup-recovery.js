/* ============================================================================
   CUSTODY -- SECTION 21: BACKUP & RECOVERY
   ----------------------------------------------------------------------------
   Frontend + Backend combined. Controller/ICT-only. Since the whole system runs on a
   single SQLite file, backup = safe file copy. Provides:
     - GET  /backup                list existing backups + create button
     - POST /backup/create         snapshot data/custody.db -> data/backups/*.db
     - GET  /backup/download/:file download a backup file
     - POST /backup/restore        upload a .db file to restore (with confirm)
============================================================================ */

const fs = require('fs');
const path = require('path');
const multer = require('multer');

module.exports = function (app, ctx) {
  const { db, renderShell, logAudit } = ctx;
  const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
  const BACKUP_DIR = path.join(DATA_DIR, 'backups');
  const DB_PATH = path.join(DATA_DIR, 'custody.db');
  if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR, { recursive: true });

  const upload = multer({ dest: path.join(DATA_DIR, 'tmp-restore') });

  function listBackups() {
    if (!fs.existsSync(BACKUP_DIR)) return [];
    return fs.readdirSync(BACKUP_DIR)
      .filter(function (f) { return f.endsWith('.db'); })
      .map(function (f) {
        const stat = fs.statSync(path.join(BACKUP_DIR, f));
        return { name: f, size: stat.size, mtime: stat.mtime };
      })
      .sort(function (a, b) { return b.mtime - a.mtime; });
  }

  app.get('/backup', ctx.requireAuth, ctx.requireRole('ctl', 'ict'), (req, res) => {
    const backups = listBackups();
    const msg = req.query.msg ? '<p style="color:var(--green);font-size:13px;margin-bottom:12px;">' + escapeHtml(req.query.msg) + '</p>' : '';
    const rowsHtml = backups.map(function (b) {
      return '<tr style="border-top:1px solid var(--border);">' +
        '<td style="padding:9px;">' + b.name + '</td>' +
        '<td style="padding:9px;">' + (b.size / 1024).toFixed(1) + ' KB</td>' +
        '<td style="padding:9px;">' + new Date(b.mtime).toLocaleString() + '</td>' +
        '<td style="padding:9px;"><a class="btn" style="padding:5px 10px;font-size:11px;" href="/backup/download/' + encodeURIComponent(b.name) + '">Sauke (Download)</a></td></tr>';
    }).join('') || '<tr><td colspan="4" style="padding:16px;text-align:center;color:var(--mute);">Babu ajiyar bayanai tukuna.</td></tr>';

    const bodyHtml = '<h2>Ajiyar Bayanai &amp; Dawo da Su (Backup &amp; Recovery)</h2>' + msg +
      '<p style="color:var(--mute);font-size:13px;margin:6px 0 18px;">Tsarin yana amfani da database guda daya (SQLite) -- ajiyar bayanai kwafin wannan file ne kai tsaye, mai sauki kuma amintacce.</p>' +
      '<form method="POST" action="/backup/create" style="margin-bottom:18px;"><button class="btn orange">Yi Ajiyar Bayanai Yanzu (Create Backup)</button></form>' +
      '<div class="card"><table style="width:100%;border-collapse:collapse;font-size:12.5px;">' +
      '<thead><tr style="text-align:left;color:var(--mute);"><th style="padding:8px;">Sunan File</th><th style="padding:8px;">Girma</th><th style="padding:8px;">Lokaci</th><th style="padding:8px;">Aiki</th></tr></thead>' +
      '<tbody>' + rowsHtml + '</tbody></table></div>' +
      '<div class="card" style="margin-top:16px;max-width:520px;">' +
      '<h3 style="font-size:13px;margin-bottom:10px;color:var(--red);">Dawo da Bayanai (Restore) -- Hankali!</h3>' +
      '<p style="font-size:12px;color:var(--mute);margin-bottom:10px;">Wannan aikin zai maye gurbin DUKKAN bayanan yanzu da wanda ke cikin file da za a shigar. Ba za a iya soke wannan aikin ba.</p>' +
      '<form method="POST" action="/backup/restore" enctype="multipart/form-data" onsubmit="return confirm(\'Ka tabbata? Wannan zai share bayanan yanzu.\');">' +
      '<input type="file" name="dbfile" accept=".db" required style="margin-bottom:10px;">' +
      '<button class="btn red">Dawo da Bayanai (Restore)</button></form></div>';
    res.send(renderShell({ title: 'Backup & Recovery', activeMenu: 'Settings', user: req.session.user, bodyHtml: bodyHtml }));
  });

  app.post('/backup/create', ctx.requireAuth, ctx.requireRole('ctl', 'ict'), (req, res) => {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dest = path.join(BACKUP_DIR, 'custody-backup-' + stamp + '.db');
    try {
      db.pragma('wal_checkpoint(TRUNCATE)');
      fs.copyFileSync(DB_PATH, dest);
      logAudit({ user: req.session.user, module: 'Backup', action: 'Backup Created', record_ref: dest });
      res.redirect('/backup?msg=' + encodeURIComponent('An kirkiri ajiyar bayanai cikin nasara.'));
    } catch (e) {
      res.redirect('/backup?msg=' + encodeURIComponent('Kuskure: ' + e.message));
    }
  });

  app.get('/backup/download/:file', ctx.requireAuth, ctx.requireRole('ctl', 'ict'), (req, res) => {
    const file = path.basename(req.params.file);
    const full = path.join(BACKUP_DIR, file);
    if (!fs.existsSync(full)) return res.status(404).send('Ba a samu file ba.');
    logAudit({ user: req.session.user, module: 'Backup', action: 'Backup Downloaded', record_ref: file });
    res.download(full);
  });

  app.post('/backup/restore', ctx.requireAuth, ctx.requireRole('ctl'), upload.single('dbfile'), (req, res) => {
    if (!req.file) return res.redirect('/backup?msg=' + encodeURIComponent('Ba a zabi file ba.'));
    try {
      const safety = path.join(BACKUP_DIR, 'pre-restore-' + Date.now() + '.db');
      fs.copyFileSync(DB_PATH, safety);
      fs.copyFileSync(req.file.path, DB_PATH);
      fs.unlinkSync(req.file.path);
      logAudit({ user: req.session.user, module: 'Backup', action: 'Database Restored', record_ref: req.file.originalname });
      res.redirect('/backup?msg=' + encodeURIComponent('An dawo da bayanai cikin nasara. Ana bukatar sake kunna server domin cikakken tasiri.'));
    } catch (e) {
      res.redirect('/backup?msg=' + encodeURIComponent('Kuskure: ' + e.message));
    }
  });
};

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/[&<>"']/g, function (c) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
  });
}
