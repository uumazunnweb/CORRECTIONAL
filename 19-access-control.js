/* ============================================================================
   CUSTODY — SECTION 19: ACCESS CONTROL, ROLES & SECURITY POLICY
   ----------------------------------------------------------------------------
   Frontend + Backend combined. Controller/ICT-only. Provides:
     - GET  /access-control            Role registry + member counts
     - GET  /access-control/:role      Members of a role + lock/unlock actions
     - POST /access-control/:userId/lock | /unlock
     - GET  /access-control/login-history   Recent login attempts (all users)
   Route-level enforcement itself lives in ctx.requireRole (Section 3) on each
   route -- this section is the administrative visibility & override layer.
============================================================================ */

module.exports = function (app, ctx) {
  const { db, renderShell, logAudit } = ctx;

  app.get('/access-control', ctx.requireAuth, ctx.requireRole('ctl', 'ict'), (req, res) => {
    const roles = db.prepare(`SELECT * FROM roles ORDER BY role_name`).all().map(r => {
      const count = db.prepare(`SELECT COUNT(*) n FROM users WHERE role_key = ?`).get(r.role_key).n;
      const locked = db.prepare(`SELECT COUNT(*) n FROM users WHERE role_key = ? AND locked_until IS NOT NULL AND locked_until > datetime('now')`).get(r.role_key).n;
      return { role_key: r.role_key, role_name: r.role_name, description: r.description, count, locked };
    });
    const rowsHtml = roles.map(r => '<tr style="border-top:1px solid var(--border);cursor:pointer;" onclick="location.href=\'/access-control/' + r.role_key + '\'">' +
      '<td style="padding:9px;"><b>' + escapeHtml(r.role_name) + '</b></td>' +
      '<td style="padding:9px;color:var(--mute);">' + escapeHtml(r.description || '-') + '</td>' +
      '<td style="padding:9px;">' + r.count + '</td>' +
      '<td style="padding:9px;">' + (r.locked > 0 ? ('<span class="badge red">' + r.locked + ' kulle</span>') : '-') + '</td></tr>').join('');

    const bodyHtml = '<h2>Tsarin Iko &amp; Rawa (Access Control)</h2>' +
      '<p style="color:var(--mute);font-size:13px;margin:6px 0 18px;">Kula da rawoyi (roles), kididdigar ma\'aikata a kowace rawa, da matsayin kulle-kulle.</p>' +
      '<div class="card"><table style="width:100%;border-collapse:collapse;">' +
      '<thead><tr style="text-align:left;font-size:12px;color:var(--mute);"><th style="padding:8px;">Rawar (Role)</th><th style="padding:8px;">Bayani</th><th style="padding:8px;">Yawan Mutane</th><th style="padding:8px;">An Kulle</th></tr></thead>' +
      '<tbody>' + rowsHtml + '</tbody></table></div>' +
      '<div style="margin-top:16px;"><a href="/access-control/login-history" class="btn">Duba Tarihin Shiga (Login History)</a></div>';
    res.send(renderShell({ title: 'Access Control', activeMenu: '', user: req.session.user, bodyHtml: bodyHtml }));
  });

  app.get('/access-control/login-history', ctx.requireAuth, ctx.requireRole('ctl', 'ict'), (req, res) => {
    const rows = db.prepare('SELECT lh.*, u.full_name, u.role_key FROM login_history lh LEFT JOIN users u ON u.id = lh.user_id ORDER BY lh.id DESC LIMIT 150').all();
    const rowsHtml = rows.map(r => '<tr style="border-top:1px solid var(--border);">' +
      '<td style="padding:8px;">' + new Date(r.login_time).toLocaleString() + '</td>' +
      '<td style="padding:8px;">' + escapeHtml(r.full_name || r.identifier || '-') + '</td>' +
      '<td style="padding:8px;">' + (r.role_key || '-') + '</td>' +
      '<td style="padding:8px;">' + (r.ip_address || '-') + '</td>' +
      '<td style="padding:8px;"><span class="badge ' + (r.status === 'success' ? 'green' : 'red') + '">' + r.status + '</span></td></tr>').join('');
    const bodyHtml = '<h2>Tarihin Shiga Tsarin (Login History)</h2>' +
      '<div class="card" style="margin-top:14px;overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:12.5px;">' +
      '<thead><tr style="text-align:left;color:var(--mute);"><th style="padding:8px;">Lokaci</th><th style="padding:8px;">Mai Amfani</th><th style="padding:8px;">Rawa</th><th style="padding:8px;">IP</th><th style="padding:8px;">Matsayi</th></tr></thead>' +
      '<tbody>' + (rowsHtml || '<tr><td colspan="5" style="padding:16px;text-align:center;color:var(--mute);">Babu tarihi tukuna.</td></tr>') + '</tbody></table></div>';
    res.send(renderShell({ title: 'Login History', activeMenu: '', user: req.session.user, bodyHtml: bodyHtml }));
  });

  app.get('/access-control/:role', ctx.requireAuth, ctx.requireRole('ctl', 'ict'), (req, res) => {
    const role = db.prepare('SELECT * FROM roles WHERE role_key = ?').get(req.params.role);
    if (!role) return res.redirect('/access-control');
    const members = db.prepare('SELECT * FROM users WHERE role_key = ? ORDER BY full_name').all(role.role_key);
    const rowsHtml = members.map(function (m) {
      const locked = m.locked_until && new Date(m.locked_until) > new Date();
      const actionHtml = locked
        ? '<form method="POST" action="/access-control/' + m.id + '/unlock" style="display:inline;"><button class="btn green" style="padding:5px 10px;font-size:11px;">Bude</button></form>'
        : '<form method="POST" action="/access-control/' + m.id + '/lock" style="display:inline;"><button class="btn red" style="padding:5px 10px;font-size:11px;">Kulle</button></form>';
      return '<tr style="border-top:1px solid var(--border);">' +
        '<td style="padding:9px;">' + (m.display_id || '-') + '</td>' +
        '<td style="padding:9px;">' + escapeHtml(m.full_name || m.email || '-') + '</td>' +
        '<td style="padding:9px;"><span class="badge ' + (locked ? 'red' : (m.status === 'active' ? 'green' : 'gray')) + '">' + (locked ? 'Kulle' : m.status) + '</span></td>' +
        '<td style="padding:9px;">' + actionHtml + '</td></tr>';
    }).join('');
    const bodyHtml = '<a href="/access-control" style="font-size:12.5px;color:var(--mute);">&larr; Koma zuwa Access Control</a>' +
      '<h2 style="margin-top:8px;">' + escapeHtml(role.role_name) + '</h2>' +
      '<p style="color:var(--mute);font-size:13px;margin-bottom:16px;">' + escapeHtml(role.description || '') + '</p>' +
      '<div class="card"><table style="width:100%;border-collapse:collapse;">' +
      '<thead><tr style="text-align:left;font-size:12px;color:var(--mute);"><th style="padding:8px;">ID</th><th style="padding:8px;">Suna</th><th style="padding:8px;">Matsayi</th><th style="padding:8px;">Aiki</th></tr></thead>' +
      '<tbody>' + (rowsHtml || '<tr><td colspan="4" style="padding:16px;text-align:center;color:var(--mute);">Babu memba.</td></tr>') + '</tbody></table></div>';
    res.send(renderShell({ title: role.role_name, activeMenu: '', user: req.session.user, bodyHtml: bodyHtml }));
  });

  app.post('/access-control/:userId/lock', ctx.requireAuth, ctx.requireRole('ctl', 'ict'), (req, res) => {
    db.prepare("UPDATE users SET locked_until = datetime('now','+100 years') WHERE id = ?").run(req.params.userId);
    logAudit({ user: req.session.user, module: 'Access Control', action: 'Account Locked', record_ref: req.params.userId });
    res.redirect('/access-control');
  });

  app.post('/access-control/:userId/unlock', ctx.requireAuth, ctx.requireRole('ctl', 'ict'), (req, res) => {
    db.prepare('UPDATE users SET locked_until = NULL, failed_login_count = 0 WHERE id = ?').run(req.params.userId);
    logAudit({ user: req.session.user, module: 'Access Control', action: 'Account Unlocked', record_ref: req.params.userId });
    res.redirect('/access-control');
  });
};

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/[&<>"']/g, function (c) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
  });
}
