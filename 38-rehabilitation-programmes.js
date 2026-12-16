/* ============================================================================
   CUSTODIAL CENTRE MS — SECTION 38: REHABILITATION PROGRAMMES
   Skills training, education, counselling. Inmates are enrolled and progress is
   tracked (prefix PRG).
     GET /programmes  /programmes/new  /programmes/:id   POST new, :id/enrol, :id/enrolment/:eid
============================================================================ */
module.exports = function (app, ctx) {
  const { db, renderShell, logAudit, nextNumber } = ctx; const { esc } = ctx; const U = ctx.ui;
  db.exec(`CREATE TABLE IF NOT EXISTS programmes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, programme_number TEXT UNIQUE, name TEXT NOT NULL, programme_type TEXT NOT NULL, instructor TEXT, start_date TEXT, end_date TEXT,
    capacity INTEGER DEFAULT 20, status TEXT NOT NULL DEFAULT 'Planned', description TEXT, created_by TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS programme_enrolments (
    id INTEGER PRIMARY KEY AUTOINCREMENT, programme_id INTEGER NOT NULL, inmate_id INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'Enrolled', progress INTEGER DEFAULT 0, remarks TEXT,
    enrolled_on TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE (programme_id, inmate_id), FOREIGN KEY (programme_id) REFERENCES programmes(id), FOREIGN KEY (inmate_id) REFERENCES users(id));`);
  const TYPES = ['Skills Training', 'Education', 'Counselling', 'Religious / Moral', 'Sports & Recreation'];
  const STAT = ['Planned', 'Ongoing', 'Completed', 'Cancelled'];
  const ROLES = ['ctl', 'dct', 'wro', 'stf'];
  const base = [ctx.requireAuth, ctx.requireModule('programmes'), ctx.requireRole(...ROLES), ctx.requireStaffFeature('programmes'), ctx.requireOnboardingComplete];
  app.get('/programmes', ...base, (req, res) => {
    const rows = db.prepare(`SELECT p.*, (SELECT COUNT(*) FROM programme_enrolments e WHERE e.programme_id = p.id AND e.status = 'Enrolled') n FROM programmes p ORDER BY p.id DESC LIMIT 200`).all();
    res.send(renderShell({ title: 'Rehabilitation Programmes', activeMenu: ctx.t('programmes'), user: req.session.user, bodyHtml: `${U.css}
      <div style="display:flex;justify-content:space-between;margin-bottom:14px;"><h2>🎓 Rehabilitation Programmes</h2><a href="/programmes/new" class="btn orange">➕ New Programme</a></div>
      <div class="card">${rows.length ? U.table(['No.', 'Programme', 'Type', 'Instructor', 'Dates', 'Enrolled', 'Status'], rows.map(r => [`<a href="/programmes/${r.id}" style="color:var(--navy);font-weight:600;">${esc(r.programme_number)}</a>`, esc(r.name), esc(r.programme_type), esc(r.instructor || '—'), esc([r.start_date, r.end_date].filter(Boolean).join(' → ') || '—'), `${r.n} / ${r.capacity}`, ctx.statusBadge(r.status)])) : ctx.emptyState({ title: 'No programmes', message: 'Create the first programme.' })}</div>` }));
  });
  app.get('/programmes/new', ...base, (req, res) => res.send(renderShell({ title: 'New Programme', activeMenu: ctx.t('programmes'), user: req.session.user, bodyHtml: `${U.css}<a href="/programmes" style="font-size:12.5px;color:var(--navy);">← Back</a>
    <div class="card" style="max-width:600px;margin-top:12px;"><h3 style="margin-bottom:14px;">New programme</h3><form method="POST" action="/programmes/new">
    ${U.row(U.field('Name', 'name', { required: true }), U.field('Type', 'programme_type', { options: TYPES }))}
    ${U.row(U.field('Instructor', 'instructor'), U.field('Capacity', 'capacity', { type: 'number', value: 20 }), U.field('Status', 'status', { options: STAT }))}
    ${U.row(U.field('Start date', 'start_date', { type: 'date' }), U.field('End date', 'end_date', { type: 'date' }))}
    <div style="margin-bottom:16px;">${U.field('Description', 'description', { rows: 2 })}</div><button class="btn orange">Create</button></form></div>` })));
  app.post('/programmes/new', ...base, U.safe((req, res) => {
    const b = req.body; const name = ctx.nul(b.name);
    if (!name || !TYPES.includes(b.programme_type)) return U.fail(req, res, 'Enter the programme name and choose a type.', '/programmes/new');
    if (b.start_date && b.end_date && b.end_date < b.start_date) return U.fail(req, res, 'The end date cannot be before the start date.', '/programmes/new');
    const no = nextNumber('PRG');
    const r = db.prepare(`INSERT INTO programmes (programme_number, name, programme_type, instructor, start_date, end_date, capacity, status, description, created_by) VALUES (?,?,?,?,?,?,?,?,?,?)`)
      .run(no, name, b.programme_type, ctx.nul(b.instructor), ctx.nul(b.start_date), ctx.nul(b.end_date), Math.max(1, parseInt(b.capacity, 10) || 20), STAT.includes(b.status) ? b.status : 'Planned', ctx.nul(b.description), req.session.user.full_name);
    logAudit({ user: req.session.user, module: 'Rehabilitation Programmes', action: 'Programme Created', record_ref: no });
    res.redirect('/programmes/' + r.lastInsertRowid);
  }));
  app.get('/programmes/:id', ...base, (req, res) => {
    const p = db.prepare(`SELECT * FROM programmes WHERE id = ?`).get(req.params.id); if (!p) return res.redirect('/programmes');
    const en = db.prepare(`SELECT e.*, u.full_name, u.display_id FROM programme_enrolments e JOIN users u ON u.id = e.inmate_id WHERE e.programme_id = ? ORDER BY e.id DESC`).all(p.id);
    res.send(renderShell({ title: p.programme_number, activeMenu: ctx.t('programmes'), user: req.session.user, bodyHtml: `${U.css}<a href="/programmes" style="font-size:12.5px;color:var(--navy);">← Back</a>
      <div style="display:grid;grid-template-columns:1fr 1.4fr;gap:18px;margin-top:12px;">
      <div class="card"><h3 style="font-size:14px;margin-bottom:12px;">${esc(p.name)}</h3>${ctx.qvKeyValue({ 'No.': p.programme_number, Type: p.programme_type, Instructor: p.instructor, Start: p.start_date, End: p.end_date, Capacity: p.capacity, Status: p.status, Description: p.description })}
        <form method="POST" action="/programmes/${p.id}/enrol" style="margin-top:14px;">${U.field('Enrol inmate', 'inmate_id', { options: U.inmateOptions(), required: true })}<button class="btn orange" style="margin-top:8px;">Enrol</button></form></div>
      <div class="card"><h3 style="font-size:14px;margin-bottom:12px;">Participants</h3>${en.length ? en.map(e => `<form method="POST" action="/programmes/${p.id}/enrolment/${e.id}" style="display:flex;gap:6px;align-items:center;padding:8px 0;border-bottom:1px solid var(--border);font-size:12.5px;flex-wrap:wrap;"><span style="flex:1;min-width:140px;"><b>${esc(e.full_name)}</b> <span style="color:var(--mute);">${esc(e.display_id)}</span></span><select name="status" class="inp" style="width:auto;padding:4px;">${['Enrolled', 'Completed', 'Dropped'].map(s => `<option ${e.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select><input name="progress" type="number" min="0" max="100" value="${e.progress || 0}" class="inp" style="width:70px;padding:4px;" />%<button class="btn" style="padding:4px 10px;font-size:11.5px;">Save</button></form>`).join('') : '<p style="color:var(--mute);font-size:13px;">No participants yet.</p>'}</div></div>` }));
  });
  app.post('/programmes/:id/enrol', ...base, U.safe((req, res) => {
    const p = db.prepare(`SELECT * FROM programmes WHERE id = ?`).get(req.params.id); if (!p) return res.redirect('/programmes');
    const inm = db.prepare(`SELECT id FROM users WHERE id = ? AND role_key='inm' AND status='active'`).get(req.body.inmate_id);
    if (!inm) return U.fail(req, res, 'Choose an inmate who is in custody.', '/programmes/' + p.id);
    const n = db.prepare(`SELECT COUNT(*) n FROM programme_enrolments WHERE programme_id = ? AND status = 'Enrolled'`).get(p.id).n;
    if (n >= p.capacity) return U.fail(req, res, 'This programme is full.', '/programmes/' + p.id);
    if (db.prepare(`SELECT 1 FROM programme_enrolments WHERE programme_id = ? AND inmate_id = ?`).get(p.id, inm.id)) return U.fail(req, res, 'This inmate is already enrolled in this programme.', '/programmes/' + p.id);
    db.prepare(`INSERT INTO programme_enrolments (programme_id, inmate_id) VALUES (?,?)`).run(p.id, inm.id);
    logAudit({ user: req.session.user, module: 'Rehabilitation Programmes', action: 'Inmate Enrolled', record_ref: p.programme_number });
    res.redirect('/programmes/' + p.id);
  }));
  app.post('/programmes/:id/enrolment/:eid', ...base, U.safe((req, res) => {
    const st = ['Enrolled', 'Completed', 'Dropped'].includes(req.body.status) ? req.body.status : 'Enrolled';
    const pr = Math.min(100, Math.max(0, parseInt(req.body.progress, 10) || 0));
    db.prepare(`UPDATE programme_enrolments SET status = ?, progress = ? WHERE id = ? AND programme_id = ?`).run(st, st === 'Completed' ? 100 : pr, req.params.eid, req.params.id);
    res.redirect('/programmes/' + req.params.id);
  }));
};
