/* ============================================================================
   CUSTODIAL CENTRE MS — SECTION 34: CASE & SENTENCE  (CONFIDENTIAL)
   Only ctx.CONFIDENTIAL_MODULES.cases roles. Gate in 01 audits every request.
     GET /cases  /cases/new  /cases/:id  /cases/:id/edit   POST new, edit
   Saving a case also updates the inmate record (offence, court, case no.,
   sentence, expected release date, category).
============================================================================ */
module.exports = function (app, ctx) {
  const { db, renderShell, logAudit, nextNumber } = ctx; const { esc } = ctx; const U = ctx.ui;
  db.exec(`CREATE TABLE IF NOT EXISTS cases (
    id INTEGER PRIMARY KEY AUTOINCREMENT, case_number TEXT UNIQUE, inmate_id INTEGER NOT NULL, offence TEXT NOT NULL, court TEXT, charge_no TEXT,
    sentence TEXT, remand_date TEXT, conviction_date TEXT, sentence_start TEXT, expected_release_date TEXT, status TEXT NOT NULL DEFAULT 'Open', notes TEXT,
    recorded_by TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (inmate_id) REFERENCES users(id));`);
  const ROLES = ctx.CONFIDENTIAL_MODULES.cases;
  const STAT = ['Open', 'Under Review', 'Closed'];
  const base = [ctx.requireAuth, ctx.requireModule('cases'), ctx.requireRole(...ROLES), ctx.requireOnboardingComplete];
  const form = (v, action) => `<form method="POST" action="${action}">
    ${action === '/cases/new' ? `<div style="margin-bottom:12px;">${U.field('Inmate', 'inmate_id', { options: U.inmateOptions(), required: true, value: v.inmate_id })}</div>` : ''}
    ${U.row(U.field('Offence', 'offence', { required: true, value: v.offence }), U.field('Court', 'court', { value: v.court }), U.field('Charge No.', 'charge_no', { value: v.charge_no }))}
    ${U.row(U.field('Sentence', 'sentence', { value: v.sentence }), U.field('Remand Date', 'remand_date', { type: 'date', value: v.remand_date }), U.field('Conviction Date', 'conviction_date', { type: 'date', value: v.conviction_date }))}
    ${U.row(U.field('Sentence Start', 'sentence_start', { type: 'date', value: v.sentence_start }), U.field('Expected Release', 'expected_release_date', { type: 'date', value: v.expected_release_date }), U.field('Status', 'status', { options: STAT, value: v.status }))}
    <div style="margin-bottom:16px;">${U.field('Notes', 'notes', { rows: 2, value: v.notes })}</div><button class="btn orange">Save</button></form>`;
  const sync = (inmateId, b) => db.prepare(`UPDATE inmates SET offence=?, court=?, case_no=?, sentence=?, expected_release_date=?, category=CASE WHEN ? IS NOT NULL THEN 'Convicted' ELSE category END WHERE user_id=?`)
    .run(ctx.nul(b.offence), ctx.nul(b.court), ctx.nul(b.charge_no), ctx.nul(b.sentence), ctx.nul(b.expected_release_date), ctx.nul(b.conviction_date), inmateId);
  const bad = (b) => !ctx.nul(b.offence) ? 'Please enter the offence.' : (b.expected_release_date && b.sentence_start && b.expected_release_date < b.sentence_start ? 'Expected release cannot be before the sentence start.' : null);

  app.get('/cases', ...base, (req, res) => {
    const q = (req.query.q || '').trim();
    const rows = db.prepare(`SELECT c.*, u.full_name, u.display_id FROM cases c JOIN users u ON u.id = c.inmate_id ${q ? 'WHERE u.full_name LIKE ? OR c.case_number LIKE ? OR c.charge_no LIKE ? OR c.offence LIKE ?' : ''} ORDER BY c.id DESC LIMIT 300`).all(...(q ? Array(4).fill(`%${q}%`) : []));
    res.send(renderShell({ title: 'Case & Sentence', activeMenu: ctx.t('cases'), user: req.session.user, bodyHtml: `${U.css}
      <div style="display:flex;justify-content:space-between;margin-bottom:14px;"><h2>⚖️ Case &amp; Sentence <span class="badge red">Confidential</span></h2><a href="/cases/new" class="btn orange">➕ New Case File</a></div>
      <div class="card"><form method="GET" style="display:flex;gap:10px;margin-bottom:14px;"><input class="inp" name="q" value="${esc(q)}" placeholder="Search inmate / case no. / offence..." /><button class="btn">Search</button></form>
      ${rows.length ? U.table(['Case No.', 'Inmate', 'Offence', 'Court', 'Sentence', 'Expected Release', 'Status'], rows.map(r => [`<a href="/cases/${r.id}" style="color:var(--navy);font-weight:600;">${esc(r.case_number)}</a>`, `${esc(r.full_name)} <span style="color:var(--mute);">${esc(r.display_id)}</span>`, esc(r.offence), esc(r.court || '—'), esc(r.sentence || '—'), esc(r.expected_release_date || '—'), ctx.statusBadge(r.status)])) : ctx.emptyState({ title: 'No case files', message: 'Create the first case file.' })}</div>` }));
  });
  app.get('/cases/new', ...base, (req, res) => res.send(renderShell({ title: 'New Case File', activeMenu: ctx.t('cases'), user: req.session.user, bodyHtml: `${U.css}<a href="/cases" style="font-size:12.5px;color:var(--navy);">← Back</a><div class="card" style="max-width:760px;margin-top:12px;"><h3 style="margin-bottom:14px;">New case file</h3>${form({ inmate_id: req.query.inmate || '' }, '/cases/new')}</div>` })));
  app.post('/cases/new', ...base, U.safe((req, res) => {
    const b = req.body; const e = bad(b); if (e) return U.fail(req, res, e, '/cases/new');
    const inm = db.prepare(`SELECT id FROM users WHERE id = ? AND role_key = 'inm'`).get(b.inmate_id);
    if (!inm) return U.fail(req, res, 'Please choose an inmate.', '/cases/new');
    const no = nextNumber('CAS');
    const r = db.transaction(() => { const x = db.prepare(`INSERT INTO cases (case_number, inmate_id, offence, court, charge_no, sentence, remand_date, conviction_date, sentence_start, expected_release_date, status, notes, recorded_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(no, inm.id, ctx.nul(b.offence), ctx.nul(b.court), ctx.nul(b.charge_no), ctx.nul(b.sentence), ctx.nul(b.remand_date), ctx.nul(b.conviction_date), ctx.nul(b.sentence_start), ctx.nul(b.expected_release_date), STAT.includes(b.status) ? b.status : 'Open', ctx.nul(b.notes), req.session.user.full_name); sync(inm.id, b); return x; })();
    logAudit({ user: req.session.user, module: 'Case & Sentence', action: 'Case File Created', record_ref: no });
    res.redirect('/cases/' + r.lastInsertRowid);
  }));
  app.get('/cases/:id', ...base, (req, res) => {
    const c = db.prepare(`SELECT c.*, u.full_name, u.display_id FROM cases c JOIN users u ON u.id = c.inmate_id WHERE c.id = ?`).get(req.params.id);
    if (!c) return res.redirect('/cases');
    res.send(renderShell({ title: c.case_number, activeMenu: ctx.t('cases'), user: req.session.user, bodyHtml: `${U.css}<a href="/cases" style="font-size:12.5px;color:var(--navy);">← Back</a>
      <div class="card" style="max-width:680px;margin-top:12px;"><h3 style="margin-bottom:12px;">${esc(c.case_number)} — ${esc(c.full_name)}</h3>${ctx.qvKeyValue({ Inmate: `${c.full_name} (${c.display_id})`, Offence: c.offence, Court: c.court, 'Charge No.': c.charge_no, Sentence: c.sentence, 'Remand date': c.remand_date, 'Conviction date': c.conviction_date, 'Sentence start': c.sentence_start, 'Expected release': c.expected_release_date, Status: c.status, Notes: c.notes, 'Recorded by': c.recorded_by })}
      <a class="btn orange" style="margin-top:14px;display:inline-block;" href="/cases/${c.id}/edit">✏️ Edit</a></div>` }));
  });
  app.get('/cases/:id/edit', ...base, (req, res) => {
    const c = db.prepare(`SELECT * FROM cases WHERE id = ?`).get(req.params.id); if (!c) return res.redirect('/cases');
    res.send(renderShell({ title: 'Edit Case', activeMenu: ctx.t('cases'), user: req.session.user, bodyHtml: `${U.css}<a href="/cases/${c.id}" style="font-size:12.5px;color:var(--navy);">← Back</a><div class="card" style="max-width:760px;margin-top:12px;"><h3 style="margin-bottom:14px;">Edit ${esc(c.case_number)}</h3>${form(c, `/cases/${c.id}/edit`)}</div>` }));
  });
  app.post('/cases/:id/edit', ...base, U.safe((req, res) => {
    const c = db.prepare(`SELECT * FROM cases WHERE id = ?`).get(req.params.id); if (!c) return res.redirect('/cases');
    const b = req.body; const e = bad(b); if (e) return U.fail(req, res, e, `/cases/${c.id}/edit`);
    db.transaction(() => { db.prepare(`UPDATE cases SET offence=?, court=?, charge_no=?, sentence=?, remand_date=?, conviction_date=?, sentence_start=?, expected_release_date=?, status=?, notes=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`)
      .run(ctx.nul(b.offence), ctx.nul(b.court), ctx.nul(b.charge_no), ctx.nul(b.sentence), ctx.nul(b.remand_date), ctx.nul(b.conviction_date), ctx.nul(b.sentence_start), ctx.nul(b.expected_release_date), STAT.includes(b.status) ? b.status : 'Open', ctx.nul(b.notes), c.id); sync(c.inmate_id, b); })();
    logAudit({ user: req.session.user, module: 'Case & Sentence', action: 'Case File Updated', record_ref: c.case_number });
    res.redirect('/cases/' + c.id);
  }));
};
