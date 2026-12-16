/* ============================================================================
   CUSTODY -- SECTION 26: FINAL SETUP, SELF-TEST & ACCEPTANCE
   ----------------------------------------------------------------------------
   Frontend + Backend combined. The closing section of the 26-file build:
     - Smart root route ("/") -- redirects to /dashboard or /login instead of
       Section 1's static placeholder (this route is registered earlier in
       the dynamic-load order, so it takes priority).
     - GET /system-check (Controller/ICT) -- verifies every section file loaded and
       every expected core table exists; a one-page "acceptance" checklist
       confirming the system is ready for production hosting.
============================================================================ */

const fs = require('fs');
const path = require('path');

module.exports = function (app, ctx) {
  const { db, renderShell } = ctx;

  // -------------------------------------------------------------------------
  // Smart root -- overrides Section 1's static placeholder because this
  // module mounts before Section 1 registers its own fallback "/" handler.
  // -------------------------------------------------------------------------
  app.get('/', (req, res) => {
    if (req.session.user) return res.redirect('/dashboard');
    res.redirect('/login');
  });

  const EXPECTED_TABLES = [
    'settings', 'roles', 'users', 'audit_logs', 'counters', 'login_history', 'sessions',
    'cell_blocks', 'inmates', 'next_of_kin', 'documents', 'welfare_transactions', 'inspections', 'assets', 'maintenance_logs',
    'cases', 'visitors', 'transfers', 'releases', 'programmes', 'programme_enrolments',
    'notifications', 'notification_reads'
  ];
  const EXPECTED_SECTIONS = 37;

  app.get('/system-check', ctx.requireAuth, ctx.requireRole('ctl', 'ict'), (req, res) => {
    const files = fs.readdirSync(__dirname).filter(function (f) { return /^\d{2}-.*\.js$/.test(f); });
    const tableRows = EXPECTED_TABLES.map(function (t) {
      const exists = !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name = ?").get(t);
      return { name: t, exists: exists };
    });
    const missingTables = tableRows.filter(function (t) { return !t.exists; });
    const allSectionsPresent = files.length >= EXPECTED_SECTIONS;
    const overallOk = allSectionsPresent && missingTables.length === 0;

    const sectionRowsHtml = files.sort().map(function (f) {
      return '<span class="badge green" style="margin:3px;">' + f.replace('.js', '') + '</span>';
    }).join('');

    const tableRowsHtml = tableRows.map(function (t) {
      return '<tr style="border-top:1px solid var(--border);"><td style="padding:8px;">' + t.name + '</td>' +
        '<td style="padding:8px;"><span class="badge ' + (t.exists ? 'green' : 'red') + '">' + (t.exists ? 'Akwai' : 'BABU') + '</span></td></tr>';
    }).join('');

    const bodyHtml = '<h2>Gwajin Kammala Tsarin (System Self-Check &amp; Acceptance)</h2>' +
      '<div class="card" style="max-width:720px;margin:16px 0;border-left:4px solid ' + (overallOk ? 'var(--green)' : 'var(--red)') + ';">' +
      '<h3 style="font-size:16px;">' + (overallOk ? '✅ Tsarin Ya Kammala Cikin Nasara (System Complete)' : '⚠️ Akwai Abin Da Ya Rage') + '</h3>' +
      '<p style="color:var(--mute);font-size:13px;margin-top:6px;">Files ' + files.length + ' / ' + EXPECTED_SECTIONS + ' an samo su. Tebura ' + (EXPECTED_TABLES.length - missingTables.length) + ' / ' + EXPECTED_TABLES.length + ' sun kammala.</p>' +
      '</div>' +
      '<div class="card" style="max-width:720px;margin-bottom:16px;"><h3 style="font-size:13px;margin-bottom:10px;">Sassan da Aka Loda (Loaded Section Files)</h3>' + sectionRowsHtml + '</div>' +
      '<div class="card" style="max-width:720px;"><h3 style="font-size:13px;margin-bottom:10px;">Tebura na Asali (Core Tables)</h3>' +
      '<table style="width:100%;border-collapse:collapse;font-size:12.5px;">' + tableRowsHtml + '</table></div>' +
      '<div style="margin-top:16px;"><a href="/system-status" class="btn">Duba System Status (Section 25)</a></div>';
    res.send(renderShell({ title: 'System Check', activeMenu: '', user: req.session.user, bodyHtml: bodyHtml }));
  });
};
