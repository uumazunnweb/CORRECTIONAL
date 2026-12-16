/* ============================================================================
   CUSTODY -- SECTION 22: AUDIT LOGS VIEWER
   ----------------------------------------------------------------------------
   Frontend + Backend combined. Every module already writes immutable records
   into audit_logs via ctx.logAudit (Section 1). This section is the read-only
   viewer with filters by module/user/date, Controller/ICT-only.
============================================================================ */

module.exports = function (app, ctx) {
  const { db, renderShell, logAudit } = ctx;

  app.get('/audit-logs', ctx.requireAuth, ctx.requireRole('ctl', 'ict'), (req, res) => {
    const q = req.query || {};
    const moduleF = q.module || '';
    const userF = q.user || '';
    let sql = 'SELECT * FROM audit_logs WHERE 1=1';
    const params = [];
    if (moduleF) { sql += ' AND module = ?'; params.push(moduleF); }
    if (userF) { sql += ' AND user_name LIKE ?'; params.push('%' + userF + '%'); }
    sql += ' ORDER BY id DESC LIMIT 250';
    const rows = db.prepare(sql).all(...params);

    const modules = db.prepare('SELECT DISTINCT module FROM audit_logs ORDER BY module').all().map(function (r) { return r.module; });

    const rowsHtml = rows.map(function (r) {
      return '<tr style="border-top:1px solid var(--border);">' +
        '<td style="padding:8px;white-space:nowrap;">' + new Date(r.created_at).toLocaleString() + '</td>' +
        '<td style="padding:8px;">' + escapeHtml(r.user_name || 'system') + '<br><span style="font-size:10.5px;color:var(--mute);">' + (r.user_role || '') + '</span></td>' +
        '<td style="padding:8px;">' + escapeHtml(r.module || '-') + '</td>' +
        '<td style="padding:8px;">' + escapeHtml(r.action || '-') + '</td>' +
        '<td style="padding:8px;">' + escapeHtml(r.record_ref || '-') + '</td>' +
        '<td style="padding:8px;"><span class="badge ' + (r.status === 'success' ? 'green' : 'red') + '">' + r.status + '</span></td></tr>';
    }).join('') || '<tr><td colspan="6" style="padding:16px;text-align:center;color:var(--mute);">Babu bayani.</td></tr>';

    const optionsHtml = modules.map(function (m) { return '<option value="' + escapeHtml(m) + '" ' + (moduleF === m ? 'selected' : '') + '>' + escapeHtml(m) + '</option>'; }).join('');

    const bodyHtml = '<h2>Rikodin Ayyuka (Audit Logs)</h2>' +
      '<p style="color:var(--mute);font-size:13px;margin:6px 0 16px;">Cikakken tarihin ayyukan da aka yi a cikin tsarin -- ba za a iya gyara ko share ba.</p>' +
      '<div class="card" style="margin-bottom:14px;"><form method="GET" style="display:flex;gap:10px;flex-wrap:wrap;">' +
      '<select name="module" style="padding:9px;border:1px solid var(--border);border-radius:8px;font-size:13px;"><option value="">Duk Sassan (Modules)</option>' + optionsHtml + '</select>' +
      '<input type="text" name="user" value="' + escapeHtml(userF) + '" placeholder="Bincike mai amfani..." style="padding:9px;border:1px solid var(--border);border-radius:8px;font-size:13px;flex:1;min-width:180px;">' +
      '<button class="btn">Tace (Filter)</button></form></div>' +
      '<div class="card" style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:12.5px;">' +
      '<thead><tr style="text-align:left;color:var(--mute);"><th style="padding:8px;">Lokaci</th><th style="padding:8px;">Mai Amfani</th><th style="padding:8px;">Sashe</th><th style="padding:8px;">Aiki</th><th style="padding:8px;">Rikodi</th><th style="padding:8px;">Matsayi</th></tr></thead>' +
      '<tbody>' + rowsHtml + '</tbody></table></div>';
    res.send(renderShell({ title: 'Audit Logs', activeMenu: 'Audit Logs', user: req.session.user, bodyHtml: bodyHtml }));
  });
};

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/[&<>"']/g, function (c) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
  });
}
