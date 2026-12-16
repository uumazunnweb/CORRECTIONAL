/* ============================================================================
   CUSTODIAL CENTRE MS -- SECTION 28: MODULE / FEATURE MANAGEMENT
   ----------------------------------------------------------------------------
   Controller-only. Lets the Controller of Corrections turn optional modules ON/OFF for the
   whole application. OFF = hidden from navigation + blocked at the API layer
   via ctx.requireModule()/ctx.requireModuleApi() (defined in Section 1 core
   server so every route file can use the guard regardless of load order).
   OFF NEVER deletes data -- only visibility/access.
============================================================================ */

module.exports = function (app, ctx) {
  const { db, renderShell, logAudit } = ctx;

  db.exec(`
    CREATE TABLE IF NOT EXISTS module_settings (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      module_key  TEXT UNIQUE NOT NULL,
      module_name TEXT NOT NULL,
      enabled     INTEGER NOT NULL DEFAULT 1,
      updated_at  TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const DEFAULT_MODULES = [
    ['welfare', 'Inmate Welfare / Trust Account'],
    ['cases', 'Case & Sentence (confidential)'],
    ['visitors', 'Visitors Log'],
    ['transfers', 'Transfers (confidential)'],
    ['releases', 'Release / Discharge (confidential)'],
    ['programmes', 'Rehabilitation Programmes'],
    ['reports', 'Reports & Analytics'],
    ['documents', 'Case Documents'],
    ['notifications', 'Notifications'],
    ['chat', 'Direct Chat'],
    ['group_chat', 'Group Chat'],
    ['staff_features', 'Staff Feature Management (master switch)'],
  ];
  (function seed() {
    const ins = db.prepare(`INSERT OR IGNORE INTO module_settings (module_key, module_name, enabled) VALUES (?,?,1)`);
    DEFAULT_MODULES.forEach(m => ins.run(m[0], m[1]));
  })();

  app.get('/modules', ctx.requireAuth, ctx.requireRole('ctl'), (req, res) => {
    const rows = db.prepare(`SELECT * FROM module_settings ORDER BY module_name`).all();
    const rowsHtml = rows.map(function (m) {
      return '<div style="display:flex;justify-content:space-between;align-items:center;padding:14px 0;border-bottom:1px solid var(--border);">' +
        '<div><b>' + m.module_name + '</b><div style="font-size:11px;color:var(--mute);">' + m.module_key + '</div></div>' +
        '<form method="POST" action="/modules/' + m.module_key + '/toggle">' +
        '<button class="btn ' + (m.enabled ? 'green' : 'red') + '" style="min-width:80px;">' + (m.enabled ? 'ON' : 'OFF') + '</button>' +
        '</form></div>';
    }).join('');
    const bodyHtml = '<h2>Module Management</h2>' +
      '<p style="color:var(--mute);font-size:13px;margin:6px 0 18px;">Turn features on or off across the whole application. Disabling a module hides it from navigation and blocks direct access -- it never deletes any data.</p>' +
      '<div class="card" style="max-width:640px;">' + rowsHtml + '</div>';
    res.send(renderShell({ title: 'Module Management', activeMenu: '', user: req.session.user, bodyHtml }));
  });

  app.post('/modules/:key/toggle', ctx.requireAuth, ctx.requireRole('ctl'), (req, res) => {
    const row = db.prepare(`SELECT * FROM module_settings WHERE module_key = ?`).get(req.params.key);
    if (!row) return res.redirect('/modules');
    const newVal = row.enabled ? 0 : 1;
    db.prepare(`UPDATE module_settings SET enabled = ?, updated_at = CURRENT_TIMESTAMP WHERE module_key = ?`).run(newVal, req.params.key);
    logAudit({ user: req.session.user, module: 'Module Management', action: (newVal ? 'Module Enabled' : 'Module Disabled'), record_ref: req.params.key });
    res.redirect('/modules');
  });
};
