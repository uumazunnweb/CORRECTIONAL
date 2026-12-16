/* ============================================================================
   CUSTODIAL CENTRE MS — SECTION 37: RELEASE / DISCHARGE  (CONFIDENTIAL)
   Only ctx.CONFIDENTIAL_MODULES.releases roles (Controller, Deputy).
   Recording a release marks the inmate Released, frees the cell and keeps the
   record. Prefix REL.
     GET /releases  /releases/new  /releases/:id   POST new
============================================================================ */
module.exports = function (app, ctx) {
  const { db, renderShell, logAudit, nextNumber } = ctx; const { esc } = ctx; const U = ctx.ui;
  db.exec(`CREATE TABLE IF NOT EXISTS releases (
    id INTEGER PRIMARY KEY AUTOINCREMENT, release_number TEXT UNIQUE, inmate_id INTEGER NOT NULL, release_type TEXT NOT NULL, release_date TEXT NOT NULL,
    authority TEXT, order_ref TEXT, notes TEXT, released_by TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (inmate_id) REFERENCES users(id));`);
  const ROLES = ctx.CONFIDENTIAL_MODULES.releases;
  const TYPES = ['Completed sentence', 'Bail', 'Court order / discharge', 'Presidential / state pardon', 'Acquittal', 'Other'];
  const base = [ctx.requireAuth, ctx.requireModule('releases'), ctx.requireRole(...ROLES), ctx.requireOnboardingComplete];
  app.get('/releases', ...base, (req, res) => {
    const rows = db.prepare(`SELECT r.*, u.full_name, u.display_id FROM releases r JOIN users u ON u.id = r.inmate_id ORDER BY r.id DESC LIMIT 300`).all();
    const due = db.prepare(`SELECT u.id, u.full_name, u.display_id, i.expected_release_date FROM inmates i JOIN users u ON u.id = i.user_id WHERE u.status='active' AND i.expected_release_date IS NOT NULL AND i.expected_release_date <= date('now','+30 days') ORDER BY i.expected_release_date LIMIT 20`).all();
    res.send(renderShell({ title: 'Release / Discharge', activeMenu: ctx.t('releases'), user: req.session.user, bodyHtml: `${U.css}
      <div style="display:flex;justify-content:space-between;margin-bottom:14px;"><h2>🔓 Release / Discharge <span class="badge red">Confidential</span></h2><a href="/releases/new" class="btn orange">➕ Record Release</a></div>
      <div class="card" style="margin-bottom:16px;"><h3 style="font-size:14px;margin-bottom:10px;">Due within 30 days</h3>${due.length ? due.map(d => `<div style="padding:6px 0;border-bottom:1px solid var(--border);font-size:13px;">${esc(d.full_name)} <span style="color:var(--mute);">${esc(d.display_id)}</span> — ${esc(d.expected_release_date)} <a style="float:right;color:var(--navy);" href="/releases/new?inmate=${d.id}">Release →</a></div>`).join('') : '<p style="color:var(--mute);font-size:13px;">None.</p>'}</div>
      <div class="card">${rows.length ? U.table(['No.', 'Inmate', 'Type', 'Date', 'Authority'], rows.map(r => [`<a href="/releases/${r.id}" style="color:var(--navy);font-weight:600;">${esc(r.release_number)}</a>`, `${esc(r.full_name)} <span style="color:var(--mute);">${esc(r.display_id)}</span>`, esc(r.release_type), esc(r.release_date), esc(r.authority || '—')])) : ctx.emptyState({ title: 'No releases', message: 'No releases recorded yet.' })}</div>` }));
  });
  app.get('/releases/new', ...base, (req, res) => res.send(renderShell({ title: 'Record Release', activeMenu: ctx.t('releases'), user: req.session.user, bodyHtml: `${U.css}<a href="/releases" style="font-size:12.5px;color:var(--navy);">← Back</a>
    <div class="card" style="max-width:600px;margin-top:12px;"><h3 style="margin-bottom:14px;">Record a release</h3><form method="POST" action="/releases/new">
    <div style="margin-bottom:12px;">${U.field('Inmate', 'inmate_id', { options: U.inmateOptions(), required: true, value: req.query.inmate || '' })}</div>
    ${U.row(U.field('Release type', 'release_type', { options: TYPES, required: true }), U.field('Release date', 'release_date', { type: 'date', value: U.today(), required: true }))}
    ${U.row(U.field('Authority (court / office)', 'authority'), U.field('Order / warrant reference', 'order_ref'))}
    <div style="margin-bottom:16px;">${U.field('Notes', 'notes', { rows: 2 })}</div><button class="btn orange">Release Inmate</button></form></div>` })));
  app.post('/releases/new', ...base, U.safe((req, res) => {
    const b = req.body; const type = TYPES.includes(b.release_type) ? b.release_type : null;
    const inm = db.prepare(`SELECT u.id, u.display_id, i.cell_id FROM users u JOIN inmates i ON i.user_id = u.id WHERE u.id = ? AND u.role_key='inm' AND u.status='active'`).get(b.inmate_id);
    if (!inm || !type || !ctx.nul(b.release_date)) return U.fail(req, res, 'Choose an inmate who is in custody, a release type and a date.', '/releases/new');
    const no = nextNumber('REL');
    const id = db.transaction(() => {
      const r = db.prepare(`INSERT INTO releases (release_number, inmate_id, release_type, release_date, authority, order_ref, notes, released_by) VALUES (?,?,?,?,?,?,?,?)`).run(no, inm.id, type, b.release_date, ctx.nul(b.authority), ctx.nul(b.order_ref), ctx.nul(b.notes), req.session.user.full_name);
      db.prepare(`UPDATE users SET status='released', updated_at=CURRENT_TIMESTAMP WHERE id=?`).run(inm.id);
      db.prepare(`UPDATE inmates SET custody_status='Released', cell_id=NULL WHERE user_id=?`).run(inm.id);
      return r.lastInsertRowid;
    })();
    ctx.refreshCell(inm.cell_id);
    logAudit({ user: req.session.user, module: 'Release / Discharge', action: 'Inmate Released', record_ref: no, new_value: { inmate: inm.display_id, type } });
    res.redirect('/releases/' + id);
  }));
  app.get('/releases/:id', ...base, (req, res) => {
    const r = db.prepare(`SELECT r.*, u.full_name, u.display_id FROM releases r JOIN users u ON u.id = r.inmate_id WHERE r.id = ?`).get(req.params.id); if (!r) return res.redirect('/releases');
    res.send(renderShell({ title: r.release_number, activeMenu: ctx.t('releases'), user: req.session.user, bodyHtml: `${U.css}<a href="/releases" style="font-size:12.5px;color:var(--navy);">← Back</a>
      <div class="card" style="max-width:600px;margin-top:12px;"><h3 style="margin-bottom:12px;">${esc(r.release_number)} — Discharge Record</h3>${ctx.qvKeyValue({ Inmate: `${r.full_name} (${r.display_id})`, Type: r.release_type, Date: r.release_date, Authority: r.authority, 'Order ref.': r.order_ref, Notes: r.notes, 'Released by': r.released_by })}<button class="btn orange" style="margin-top:14px;" onclick="window.print()">🖨️ Print</button></div>` }));
  });
};
