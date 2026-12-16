/* ============================================================================
   CUSTODIAL CENTRE MS -- SECTION 29: STAFF FEATURE MANAGEMENT
   ----------------------------------------------------------------------------
   Controller-only. Grants or revokes individual dashboard features for a specific
   staff (role_key='stf') user. Staff can NEVER grant themselves anything --
   every route here requires the Controller role. Disabling a feature hides the nav
   link (Section 1 sidebar) AND blocks the backend route (each staff-gated
   route re-checks staffHasFeature at request time).
============================================================================ */

module.exports = function (app, ctx) {
  const { db, renderShell, logAudit } = ctx;

  db.exec(`
    CREATE TABLE IF NOT EXISTS staff_permissions (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id      INTEGER NOT NULL,
      feature_key  TEXT NOT NULL,
      granted      INTEGER NOT NULL DEFAULT 0,
      granted_by   TEXT,
      updated_at   TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(user_id, feature_key),
      FOREIGN KEY (user_id) REFERENCES users(id)
    );
  `);

  // Confidential modules (cases, transfers, releases) can never be granted to 'stf'.
  const GRANTABLE_FEATURES = [
    ['inmates', 'Inmate Management (basic view)'],
    ['blocks', 'Cell Blocks'],
    ['welfare', 'Inmate Welfare'],
    ['inspections', 'Inspections & Incidents'],
    ['assets', 'Assets & Equipment'],
    ['visitors', 'Visitors Log'],
    ['programmes', 'Rehabilitation Programmes'],
    ['documents', 'Case Documents'],
    ['reports', 'Reports & Analytics'],
  ];

  app.get('/staff-permissions', ctx.requireAuth, ctx.requireRole('ctl'), (req, res) => {
    const staffList = db.prepare(`SELECT * FROM users WHERE role_key = 'stf' ORDER BY full_name`).all();
    const rowsHtml = staffList.map(function (s) {
      return '<a href="/staff/' + s.id + '/permissions" style="display:block;padding:14px;border:1px solid var(--border);border-radius:10px;margin-bottom:10px;background:#fff;">' +
        '<b>' + (s.full_name || s.email || s.display_id) + '</b>' +
        '<div style="font-size:11px;color:var(--mute);">' + (s.display_id || '') + '</div></a>';
    }).join('') || '<p style="color:var(--mute);font-size:13px;">No staff registered yet.</p>';
    const bodyHtml = '<h2>Staff Feature Management</h2>' +
      '<p style="color:var(--mute);font-size:13px;margin:6px 0 18px;">Grant individual staff members access to extra dashboard features. Only the Controller can change these -- staff cannot grant themselves anything.</p>' +
      '<div style="max-width:640px;">' + rowsHtml + '</div>';
    res.send(renderShell({ title: 'Staff Permissions', activeMenu: 'Staff', user: req.session.user, bodyHtml }));
  });

  app.get('/staff/:id/permissions', ctx.requireAuth, ctx.requireRole('ctl'), (req, res) => {
    const staffUser = db.prepare(`SELECT * FROM users WHERE id = ? AND role_key = 'stf'`).get(req.params.id);
    if (!staffUser) return res.redirect('/staff-permissions');
    const granted = db.prepare(`SELECT feature_key FROM staff_permissions WHERE user_id = ? AND granted = 1`).all(staffUser.id).map(r => r.feature_key);
    const rowsHtml = GRANTABLE_FEATURES.map(function (f) {
      const isOn = granted.includes(f[0]);
      return '<div style="display:flex;justify-content:space-between;align-items:center;padding:14px 0;border-bottom:1px solid var(--border);">' +
        '<b>' + f[1] + '</b>' +
        '<form method="POST" action="/staff/' + staffUser.id + '/permissions/' + f[0] + '/toggle">' +
        '<button class="btn ' + (isOn ? 'green' : 'red') + '" style="min-width:80px;">' + (isOn ? 'GRANTED' : 'DENIED') + '</button>' +
        '</form></div>';
    }).join('');
    const bodyHtml = '<a href="/staff-permissions" style="font-size:12.5px;color:var(--mute);">&larr; Back</a>' +
      '<h2 style="margin-top:8px;">' + (staffUser.full_name || staffUser.email) + '</h2>' +
      '<p style="color:var(--mute);font-size:13px;margin-bottom:16px;">Default dashboard: Notifications, Chat, Logout. Toggle extra features below.</p>' +
      '<div class="card" style="max-width:640px;">' + rowsHtml + '</div>';
    res.send(renderShell({ title: 'Staff Permissions', activeMenu: 'Staff', user: req.session.user, bodyHtml }));
  });

  app.post('/staff/:id/permissions/:feature/toggle', ctx.requireAuth, ctx.requireRole('ctl'), (req, res) => {
    const staffUser = db.prepare(`SELECT * FROM users WHERE id = ? AND role_key = 'stf'`).get(req.params.id);
    if (!staffUser) return res.redirect('/staff-permissions');
    const feature = req.params.feature;
    const existing = db.prepare(`SELECT * FROM staff_permissions WHERE user_id = ? AND feature_key = ?`).get(staffUser.id, feature);
    const newVal = existing ? (existing.granted ? 0 : 1) : 1;
    db.prepare(`INSERT INTO staff_permissions (user_id, feature_key, granted, granted_by) VALUES (?,?,?,?)
      ON CONFLICT(user_id, feature_key) DO UPDATE SET granted = excluded.granted, granted_by = excluded.granted_by, updated_at = CURRENT_TIMESTAMP`)
      .run(staffUser.id, feature, newVal, req.session.user.full_name);
    logAudit({ user: req.session.user, module: 'Staff Permissions', action: (newVal ? 'Feature Granted' : 'Feature Revoked'), record_ref: staffUser.display_id + ':' + feature });
    res.redirect('/staff/' + staffUser.id + '/permissions');
  });
};
