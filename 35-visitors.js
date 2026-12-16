/* ============================================================================
   CUSTODIAL CENTRE MS — SECTION 35: VISITORS LOG
   Register of visitors per inmate with time in and time out (prefix VIS).
     GET /visitors  /visitors/new   POST new, :id/out
============================================================================ */
module.exports = function (app, ctx) {
  const { db, renderShell, logAudit, nextNumber } = ctx; const { esc } = ctx; const U = ctx.ui;
  db.exec(`CREATE TABLE IF NOT EXISTS visitors (
    id INTEGER PRIMARY KEY AUTOINCREMENT, visit_number TEXT UNIQUE, inmate_id INTEGER NOT NULL, visitor_name TEXT NOT NULL, id_type TEXT, id_number TEXT,
    relationship TEXT, phone TEXT, purpose TEXT, time_in TEXT DEFAULT CURRENT_TIMESTAMP, time_out TEXT, recorded_by TEXT, FOREIGN KEY (inmate_id) REFERENCES users(id));`);
  const ROLES = ['ctl', 'dct', 'cco', 'cus', 'wro', 'stf'];
  const base = [ctx.requireAuth, ctx.requireModule('visitors'), ctx.requireRole(...ROLES), ctx.requireStaffFeature('visitors'), ctx.requireOnboardingComplete];
  app.get('/visitors', ...base, (req, res) => {
    const day = req.query.day || ''; const q = (req.query.q || '').trim();
    let sql = `SELECT v.*, u.full_name, u.display_id FROM visitors v JOIN users u ON u.id = v.inmate_id WHERE 1=1`; const p = [];
    if (day) { sql += ` AND date(v.time_in) = ?`; p.push(day); }
    if (q) { sql += ` AND (v.visitor_name LIKE ? OR u.full_name LIKE ? OR v.visit_number LIKE ?)`; p.push(`%${q}%`, `%${q}%`, `%${q}%`); }
    const rows = db.prepare(sql + ` ORDER BY v.id DESC LIMIT 300`).all(...p);
    res.send(renderShell({ title: 'Visitors Log', activeMenu: ctx.t('visitors'), user: req.session.user, bodyHtml: `${U.css}
      <div style="display:flex;justify-content:space-between;margin-bottom:14px;"><h2>🚪 Visitors Log</h2><a href="/visitors/new" class="btn orange">➕ Sign In Visitor</a></div>
      <div class="card"><form method="GET" style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px;"><input class="inp" style="flex:1;" name="q" value="${esc(q)}" placeholder="Search visitor / inmate / number..." /><input class="inp" style="width:auto;" type="date" name="day" value="${esc(day)}" /><button class="btn">Filter</button></form>
      ${rows.length ? U.table(['No.', 'Visitor', 'Relationship', 'Inmate Visited', 'Time In', 'Time Out', ''], rows.map(r => [esc(r.visit_number), `${esc(r.visitor_name)}<div style="font-size:11px;color:var(--mute);">${esc([r.id_type, r.id_number].filter(Boolean).join(' '))}</div>`, esc(r.relationship || '—'), `${esc(r.full_name)} <span style="color:var(--mute);">${esc(r.display_id)}</span>`, new Date(r.time_in).toLocaleString(), r.time_out ? new Date(r.time_out).toLocaleString() : '<span class="badge orange">Inside</span>', r.time_out ? '' : `<form method="POST" action="/visitors/${r.id}/out"><button class="btn" style="padding:5px 10px;font-size:11.5px;">Sign Out</button></form>`])) : ctx.emptyState({ title: 'No visits', message: 'No visitors logged yet.' })}</div>` }));
  });
  app.get('/visitors/new', ...base, (req, res) => res.send(renderShell({ title: 'Sign In Visitor', activeMenu: ctx.t('visitors'), user: req.session.user, bodyHtml: `${U.css}<a href="/visitors" style="font-size:12.5px;color:var(--navy);">← Back</a>
    <div class="card" style="max-width:600px;margin-top:12px;"><h3 style="margin-bottom:14px;">Sign in a visitor</h3><form method="POST" action="/visitors/new">
    <div style="margin-bottom:12px;">${U.field('Inmate visited', 'inmate_id', { options: U.inmateOptions(), required: true })}</div>
    ${U.row(U.field('Visitor name', 'visitor_name', { required: true }), U.field('Relationship', 'relationship'))}
    ${U.row(U.field('ID type', 'id_type', { options: ['National ID', 'Driver\'s Licence', 'Voter\'s Card', 'International Passport', 'Other'], blank: '— choose —' }), U.field('ID number', 'id_number'), U.field('Phone (optional)', 'phone'))}
    <div style="margin-bottom:16px;">${U.field('Purpose', 'purpose')}</div><button class="btn orange">Sign In</button></form></div>` })));
  app.post('/visitors/new', ...base, U.safe((req, res) => {
    const b = req.body; const name = ctx.nul(b.visitor_name);
    const inm = db.prepare(`SELECT id FROM users WHERE id = ? AND role_key = 'inm' AND status = 'active'`).get(b.inmate_id);
    if (!name || !inm) return U.fail(req, res, 'Enter the visitor name and choose an inmate who is in custody.', '/visitors/new');
    const no = nextNumber('VIS');
    db.prepare(`INSERT INTO visitors (visit_number, inmate_id, visitor_name, id_type, id_number, relationship, phone, purpose, recorded_by) VALUES (?,?,?,?,?,?,?,?,?)`)
      .run(no, inm.id, name, ctx.nul(b.id_type), ctx.nul(b.id_number), ctx.nul(b.relationship), ctx.nul(b.phone), ctx.nul(b.purpose), req.session.user.full_name);
    logAudit({ user: req.session.user, module: 'Visitors Log', action: 'Visitor Signed In', record_ref: no });
    res.redirect('/visitors');
  }));
  app.post('/visitors/:id/out', ...base, U.safe((req, res) => {
    const v = db.prepare(`SELECT * FROM visitors WHERE id = ?`).get(req.params.id);
    if (v && !v.time_out) { db.prepare(`UPDATE visitors SET time_out = CURRENT_TIMESTAMP WHERE id = ?`).run(v.id); logAudit({ user: req.session.user, module: 'Visitors Log', action: 'Visitor Signed Out', record_ref: v.visit_number }); }
    res.redirect('/visitors');
  }));
};
