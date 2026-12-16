/* ============================================================================
   CUSTODY -- SECTION 20: SYSTEM SETTINGS & BRANDING CONFIGURATION
   ----------------------------------------------------------------------------
   Frontend + Backend combined. Controller/ICT-only. Lets the administrator edit the
   live branding object (ctx.BRAND is a shared reference mutated in-place, so
   changes reflect across the whole app immediately -- no restart needed) and
   view system-wide counters used by the Smart Numbering Engine (Section 9).
============================================================================ */

module.exports = function (app, ctx) {
  const { db, renderShell, logAudit, BRAND } = ctx;

  app.get('/settings', ctx.requireAuth, ctx.requireRole('ctl', 'ict'), (req, res) => {
    const counters = db.prepare('SELECT * FROM counters ORDER BY counter_key').all();
    const saved = req.query.saved ? '<p style="color:var(--green);font-size:13px;margin-bottom:12px;">An sabunta saitunan cikin nasara.</p>' : '';

    const countersHtml = counters.map(function (c) {
      return '<tr style="border-top:1px solid var(--border);"><td style="padding:8px;">' + c.counter_key + '</td><td style="padding:8px;">' + c.last_value + '</td></tr>';
    }).join('') || '<tr><td colspan="2" style="padding:12px;text-align:center;color:var(--mute);">Babu ma\'auni tukuna.</td></tr>';

    const bodyHtml = '<h2>Saitunan Tsarin (System Settings)</h2>' + saved +
      '<div class="card" style="max-width:640px;margin-top:14px;">' +
      '<h3 style="font-size:14px;margin-bottom:12px;">Alamar Cibiya (Branding)</h3>' +
      '<form method="POST" action="/settings/branding">' +
      '<div style="margin-bottom:12px;"><label style="font-size:12px;color:var(--mute);">Cikakken Sunan Tsarin</label>' +
      '<input name="systemName" value="' + escapeHtml(BRAND.systemName) + '" style="width:100%;padding:9px;border:1px solid var(--border);border-radius:8px;"></div>' +
      '<div style="margin-bottom:12px;"><label style="font-size:12px;color:var(--mute);">Gajeren Suna</label>' +
      '<input name="shortName" value="' + escapeHtml(BRAND.shortName) + '" style="width:100%;padding:9px;border:1px solid var(--border);border-radius:8px;"></div>' +
      '<div style="margin-bottom:12px;"><label style="font-size:12px;color:var(--mute);">Taken (Motto)</label>' +
      '<input name="motto" value="' + escapeHtml(BRAND.motto) + '" style="width:100%;padding:9px;border:1px solid var(--border);border-radius:8px;"></div>' +
      '<div style="margin-bottom:16px;"><label style="font-size:12px;color:var(--mute);">Rubutun Kasa (Footer)</label>' +
      '<input name="footer" value="' + escapeHtml(BRAND.footer) + '" style="width:100%;padding:9px;border:1px solid var(--border);border-radius:8px;"></div>' +
      '<button class="btn orange">Ajiye Saitunan</button>' +
      '</form></div>' +
      '<div class="card" style="max-width:640px;margin-top:16px;">' +
      '<h3 style="font-size:14px;margin-bottom:12px;">Injin Lambobin Zamani (Smart Number Counters)</h3>' +
      '<table style="width:100%;border-collapse:collapse;font-size:12.5px;"><thead><tr style="text-align:left;color:var(--mute);"><th style="padding:8px;">Prefix</th><th style="padding:8px;">Na Karshe</th></tr></thead><tbody>' + countersHtml + '</tbody></table>' +
      '</div>' +
      '<div style="margin-top:16px;display:flex;gap:10px;flex-wrap:wrap;">' +
      '<a href="/backup" class="btn">Backup &amp; Recovery</a>' +
      '<a href="/access-control" class="btn">Access Control</a>' +
      '<a href="/audit-logs" class="btn">Audit Logs</a>' +
      '</div>';
    res.send(renderShell({ title: 'Settings', activeMenu: 'Settings', user: req.session.user, bodyHtml: bodyHtml }));
  });

  app.post('/settings/org-code', ctx.requireAuth, ctx.requireRole('ctl', 'ict'), (req, res) => {
    const old = ctx.getOrgCode();
    if (!ctx.setOrgCode(req.body.org_code)) return ctx.ui.fail(req, res, 'Enter a code using letters and numbers only (for example CMD or KDC).', '/settings');
    logAudit({ user: req.session.user, module: 'Settings', action: 'Organisation Code Changed', old_value: old, new_value: ctx.getOrgCode() });
    res.redirect('/settings?saved=1');
  });

  app.post('/settings/branding', ctx.requireAuth, ctx.requireRole('ctl', 'ict'), (req, res) => {
    const b = req.body;
    // Mutate the SHARED BRAND object in-place so every module (same reference) reflects it immediately
    if (b.systemName) BRAND.systemName = b.systemName;
    if (b.shortName) BRAND.shortName = b.shortName;
    if (b.motto) BRAND.motto = b.motto;
    if (b.footer) BRAND.footer = b.footer;
    db.prepare("INSERT INTO settings (key, value) VALUES ('branding', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(BRAND));
    logAudit({ user: req.session.user, module: 'Settings', action: 'Branding Updated', new_value: b });
    res.redirect('/settings?saved=1');
  });
};

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/[&<>"']/g, function (c) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
  });
}
