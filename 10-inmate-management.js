/* ============================================================================
   CUSTODIAL CENTRE MS — SECTION 10: INMATE REGISTRATION & MANAGEMENT
   ----------------------------------------------------------------------------
   An inmate is a row in `users` (role_key = 'inm', prefix INM, no password, no
   login) plus a row in `inmates` holding the custody record.
     GET  /inmates               list + filters (category, block, status, search)
     GET  /inmates/new  POST     registration (photo upload, phone/email optional)
     GET  /inmates/:id           profile (case details only for authorised roles)
     GET  /inmates/:id/edit  POST
   Case details (offence, court, case no., sentence, release date) are shown
   only to ctx.CASE_VIEW_ROLES. Photos are served only through /uploads (login +
   inmate access required).
============================================================================ */

const fs = require('fs');
const path = require('path');

module.exports = function (app, ctx) {
  const { db, renderShell, logAudit, nextNumber } = ctx;
  const { esc } = ctx;
  const U = ctx.ui;

  db.exec(`
    CREATE TABLE IF NOT EXISTS inmates (
      id                    INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id               INTEGER UNIQUE NOT NULL,
      date_of_birth         TEXT,
      gender                TEXT,
      state_of_origin       TEXT,
      lga                   TEXT,
      nin_number            TEXT,
      address               TEXT,
      offence               TEXT,
      court                 TEXT,
      case_no               TEXT,
      category              TEXT NOT NULL DEFAULT 'Awaiting Trial',
      sentence              TEXT,
      date_admitted         TEXT,
      expected_release_date TEXT,
      cell_id               INTEGER,
      custody_status        TEXT NOT NULL DEFAULT 'In Custody',
      notes                 TEXT,
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (cell_id) REFERENCES cell_blocks(id)
    );
  `);

  try { db.exec(`ALTER TABLE users ADD COLUMN registered_by TEXT`); } catch (e) { /* already exists */ }

  const CATEGORIES = ['Awaiting Trial', 'Convicted'];
  const GENDERS = ['Male', 'Female'];
  const READ = ['ctl', 'dct', 'reg', 'cco', 'cus', 'wro', 'med', 'rec', 'lcl', 'stf'];
  const WRITE = ctx.INMATE_WRITE_ROLES;
  const upload = ctx.makeUpload('inmate', 5);
  const base = (roles) => [ctx.requireAuth, ctx.requireRole(...roles), ctx.requireStaffFeature('inmates'), ctx.requireOnboardingComplete];
  const caseView = (u) => ctx.CASE_VIEW_ROLES.includes(u.role_key);
  const dropFile = (f) => { if (f) fs.unlink(f.path, () => {}); };

  function cellOptions(excludeFullFor) {
    return db.prepare(`SELECT * FROM cell_blocks WHERE occupancy_status != 'Under Maintenance' ORDER BY block_name, cell_number`).all()
      .map(c => [c.id, `${c.block_name} ${c.cell_number || ''} — ${c.block_type} (${ctx.cellOccupants(c.id)}/${c.capacity})`]);
  }
  function form(v, action, withPhoto, caseFields) {
    return `<form method="POST" action="${action}" ${withPhoto ? 'enctype="multipart/form-data"' : ''}>
      ${U.row(U.field('Full Name', 'full_name', { required: true, value: v.full_name }), U.field('Gender', 'gender', { options: GENDERS, value: v.gender }), U.field('Date of Birth', 'date_of_birth', { type: 'date', value: v.date_of_birth }))}
      ${U.row(U.field('State of Origin', 'state_of_origin', { value: v.state_of_origin }), U.field('LGA', 'lga', { value: v.lga }), U.field('NIN (optional)', 'nin_number', { value: v.nin_number }))}
      ${U.row(U.field('Phone (optional)', 'phone', { value: v.phone }), U.field('Email (optional)', 'email', { type: 'email', value: v.email }))}
      <div style="margin-bottom:12px;">${U.field('Home Address', 'address', { value: v.address })}</div>
      ${caseFields ? `
      <div style="background:#F6F3E8;border:1px solid var(--border);border-radius:10px;padding:12px;margin-bottom:12px;">
        <div style="font-size:12px;font-weight:700;color:var(--navy);margin-bottom:8px;">Case details</div>
        ${U.row(U.field('Offence', 'offence', { value: v.offence, required: true }), U.field('Court', 'court', { value: v.court }))}
        ${U.row(U.field('Case / Charge No.', 'case_no', { value: v.case_no }), U.field('Category', 'category', { options: CATEGORIES, value: v.category || 'Awaiting Trial', required: true }))}
        ${U.row(U.field('Sentence', 'sentence', { value: v.sentence, placeholder: 'e.g. 5 years, or "Awaiting trial"' }), U.field('Date Admitted', 'date_admitted', { type: 'date', value: v.date_admitted || U.today(), required: true }), U.field('Expected Release Date', 'expected_release_date', { type: 'date', value: v.expected_release_date }))}
      </div>` : ''}
      <div style="margin-bottom:12px;">${U.field('Block / Cell', 'cell_id', { options: cellOptions(), blank: '— Not assigned yet —', value: v.cell_id })}</div>
      ${withPhoto ? `<div style="margin-bottom:16px;"><label class="lbl">Photo (optional)</label><input type="file" name="photo" accept="image/*" /></div>` : ''}
      <button class="btn orange" type="submit">Save</button></form>`;
  }
  const getInmate = (id) => db.prepare(`SELECT u.*, i.id AS inmate_row, i.date_of_birth, i.gender, i.state_of_origin, i.lga, i.nin_number, i.address, i.offence, i.court, i.case_no, i.category, i.sentence, i.date_admitted, i.expected_release_date, i.cell_id, i.custody_status, c.block_name, c.cell_number, c.smart_number AS cell_ref
      FROM users u JOIN inmates i ON i.user_id = u.id LEFT JOIN cell_blocks c ON c.id = i.cell_id WHERE u.id = ? AND u.role_key = 'inm'`).get(id);

  // ---------------- list ----------------
  app.get('/inmates', ...base(READ), (req, res) => {
    const u = req.session.user;
    const { category = '', block = '', status = '', q = '' } = req.query;
    let sql = `SELECT u.id, u.display_id, u.full_name, u.status, i.category, i.date_admitted, i.expected_release_date, c.block_name, c.cell_number FROM users u JOIN inmates i ON i.user_id = u.id LEFT JOIN cell_blocks c ON c.id = i.cell_id WHERE u.role_key = 'inm'`;
    const p = [];
    if (category) { sql += ` AND i.category = ?`; p.push(category); }
    if (block) { sql += ` AND i.cell_id = ?`; p.push(block); }
    sql += status ? ` AND u.status = ?` : ` AND u.status = 'active'`; p.push(...(status ? [status] : []));
    if (q) { sql += ` AND (u.full_name LIKE ? OR u.display_id LIKE ?${caseView(u) ? ' OR i.case_no LIKE ?' : ''})`; p.push(`%${q}%`, `%${q}%`); if (caseView(u)) p.push(`%${q}%`); }
    const rows = db.prepare(sql + ` ORDER BY u.id DESC LIMIT 300`).all(...p);
    const showCase = caseView(u);
    const canWrite = WRITE.includes(u.role_key);
    const filter = `<form method="GET" action="/inmates" style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:16px;">
      <input type="text" name="q" value="${esc(q)}" placeholder="Search name / number${showCase ? ' / case no.' : ''}..." class="inp" style="flex:1;min-width:200px;" />
      <select name="category" class="inp" style="width:auto;"><option value="">All Categories</option>${CATEGORIES.map(c => `<option ${category === c ? 'selected' : ''}>${c}</option>`).join('')}</select>
      <select name="block" class="inp" style="width:auto;"><option value="">All Blocks</option>${U.blockOptions().map(([v, l]) => `<option value="${v}" ${String(block) === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
      <select name="status" class="inp" style="width:auto;"><option value="">In custody</option><option value="released" ${status === 'released' ? 'selected' : ''}>Released</option><option value="transferred" ${status === 'transferred' ? 'selected' : ''}>Transferred out</option></select>
      <button class="btn" type="submit">Filter</button></form>`;
    const table = rows.length ? U.table(['Inmate No.', 'Full Name', 'Category', 'Block / Cell', 'Admitted', ...(showCase ? ['Expected Release'] : []), 'Status', ''],
      rows.map(r => [ctx.qvTrigger('inmate', r.id, r.display_id), esc(r.full_name), ctx.statusBadge(r.category), esc(r.block_name ? `${r.block_name} ${r.cell_number || ''}` : '—'), esc(r.date_admitted || '—'),
        ...(showCase ? [esc(r.expected_release_date || '—')] : []), ctx.statusBadge(r.status === 'active' ? 'In Custody' : r.status), `<a href="/inmates/${r.id}" style="color:var(--navy);font-weight:600;">View →</a>`]))
      : ctx.emptyState({ title: 'No inmates', message: 'Register the first inmate.', actionLabel: canWrite ? '➕ Register Inmate' : null, actionHref: canWrite ? '/inmates/new' : null });
    res.send(renderShell({ title: 'Inmates', activeMenu: ctx.t('inmates'), user: u, bodyHtml: `${U.css}
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;"><h2>🧑‍💼 Inmate Management</h2>${canWrite ? '<a href="/inmates/new" class="btn orange">➕ Register Inmate</a>' : ''}</div>
      <div class="card">${filter}${table}</div>` }));
  });

  // ---------------- register ----------------
  app.get('/inmates/new', ...base(WRITE), (req, res) => {
    res.send(renderShell({ title: 'Register Inmate', activeMenu: ctx.t('inmates'), user: req.session.user, bodyHtml: `${U.css}
      <a href="/inmates" style="font-size:12.5px;color:var(--navy);">← Back to Inmates</a>
      <div class="card" style="max-width:760px;margin-top:12px;"><h3 style="margin-bottom:14px;">➕ Register New Inmate</h3>${form({}, '/inmates/new', true, true)}</div>` }));
  });

  app.post('/inmates/new', ...base(WRITE), upload.single('photo'), (req, res) => {
    const b = req.body;
    try {
      const name = ctx.nul(b.full_name);
      if (!name) { dropFile(req.file); return U.fail(req, res, 'Please enter the inmate\'s full name.', '/inmates/new'); }
      if (!CATEGORIES.includes(b.category)) { dropFile(req.file); return U.fail(req, res, 'Please choose a category (Awaiting Trial or Convicted).', '/inmates/new'); }
      if (req.file && !/^image\//.test(req.file.mimetype)) { dropFile(req.file); return U.fail(req, res, 'The photo must be an image file (JPG or PNG).', '/inmates/new'); }
      const admitted = ctx.nul(b.date_admitted) || U.today();
      const rel = ctx.nul(b.expected_release_date);
      if (rel && rel < admitted) { dropFile(req.file); return U.fail(req, res, 'The expected release date cannot be earlier than the date admitted.', '/inmates/new'); }
      const cellId = b.cell_id ? Number(b.cell_id) : null;
      if (cellId) {
        const c = db.prepare(`SELECT * FROM cell_blocks WHERE id = ?`).get(cellId);
        if (!c) { dropFile(req.file); return U.fail(req, res, 'The selected cell no longer exists.', '/inmates/new'); }
        if (ctx.cellOccupants(cellId) >= c.capacity) { dropFile(req.file); return U.fail(req, res, `${c.block_name} ${c.cell_number || ''} is already full. Choose another cell.`, '/inmates/new'); }
      }
      const displayId = nextNumber('INM');
      const photo = req.file ? `/uploads/${req.file.filename}` : null;
      const tx = db.transaction(() => {
        const r = db.prepare(`INSERT INTO users (display_id, full_name, email, phone, password_hash, role_key, status, must_change_pw, profile_complete, photo_path, registered_by)
          VALUES (?, ?, ?, ?, NULL, 'inm', 'active', 0, 1, ?, ?)`).run(displayId, name, ctx.nul(b.email), ctx.nul(b.phone), photo, req.session.user.full_name);
        db.prepare(`INSERT INTO inmates (user_id, date_of_birth, gender, state_of_origin, lga, nin_number, address, offence, court, case_no, category, sentence, date_admitted, expected_release_date, cell_id)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(r.lastInsertRowid, ctx.nul(b.date_of_birth), ctx.nul(b.gender), ctx.nul(b.state_of_origin), ctx.nul(b.lga), ctx.nul(b.nin_number), ctx.nul(b.address),
          ctx.nul(b.offence), ctx.nul(b.court), ctx.nul(b.case_no), b.category, ctx.nul(b.sentence), admitted, rel, cellId);
        return r.lastInsertRowid;
      });
      const newId = tx();
      ctx.refreshCell(cellId);
      logAudit({ user: req.session.user, module: 'Inmate Management', action: 'Inmate Registered', record_ref: displayId, new_value: { full_name: name, category: b.category } });
      res.send(renderShell({ title: 'Inmate Registered', activeMenu: ctx.t('inmates'), user: req.session.user, bodyHtml: `
        <div class="card" style="max-width:480px;margin:40px auto;text-align:center;"><div style="font-size:36px;">✅</div>
          <h3 style="color:var(--green);margin:10px 0;">Inmate registered</h3>
          <p style="font-size:13px;color:var(--mute);margin-bottom:12px;">Inmates do not log in to this system.</p>
          <div style="background:#14233C;color:#E6D9A8;padding:14px;border-radius:8px;font-family:monospace;font-size:14px;margin-bottom:16px;">Inmate No.: ${esc(displayId)}</div>
          <a href="/inmates/${newId}" class="btn orange">Open Profile</a>
          <a href="/inmates/${newId}/next_of_kin" class="btn green" style="margin-left:6px;">➕ Next of Kin</a>
          <a href="/inmates/new" class="btn" style="background:var(--border);color:var(--text);margin-left:6px;">Register Another</a></div>` }));
    } catch (e) {
      dropFile(req.file);
      console.error('[CUSTODY] inmate register:', e.message);
      return U.fail(req, res, ctx.friendlyDbError(e), '/inmates/new');
    }
  });

  // ---------------- profile ----------------
  app.get('/inmates/:id', ...base(READ), (req, res) => {
    const u = req.session.user;
    const t = getInmate(req.params.id);
    if (!t) return res.status(404).send(renderShell({ title: 'Not Found', user: u, bodyHtml: '<div class="card">Inmate not found.</div>' }));
    const showCase = caseView(u);
    const canWrite = WRITE.includes(u.role_key);
    const nok = db.prepare(`SELECT * FROM next_of_kin WHERE inmate_id = ? ORDER BY id DESC LIMIT 5`).all(t.id);
    const photo = t.photo_path ? `<img src="${esc(t.photo_path)}" style="width:110px;height:110px;object-fit:cover;border-radius:50%;margin-bottom:10px;" />`
      : `<div style="width:110px;height:110px;border-radius:50%;background:var(--navy);color:#fff;display:flex;align-items:center;justify-content:center;font-size:34px;font-weight:800;margin:0 auto 10px;">${esc((t.full_name || '?').charAt(0).toUpperCase())}</div>`;
    const details = { 'Gender': t.gender, 'Date of Birth': t.date_of_birth, 'State / LGA': [t.state_of_origin, t.lga].filter(Boolean).join(' / '), 'NIN': t.nin_number, Phone: t.phone, Email: t.email, Address: t.address, 'Date Admitted': t.date_admitted, 'Block / Cell': t.block_name ? `${t.block_name} ${t.cell_number || ''}` : 'Not assigned', Category: t.category };
    if (showCase) Object.assign(details, { Offence: t.offence, Court: t.court, 'Case / Charge No.': t.case_no, Sentence: t.sentence, 'Expected Release': t.expected_release_date });
    else details['Case details'] = 'Restricted for your role';
    res.send(renderShell({ title: t.full_name, activeMenu: ctx.t('inmates'), user: u, bodyHtml: `${U.css}
      <a href="/inmates" style="font-size:12.5px;color:var(--navy);">← Back to Inmates</a>
      <div style="display:grid;grid-template-columns:280px 1fr;gap:18px;margin-top:12px;">
        <div class="card" style="text-align:center;">${photo}<h3>${esc(t.full_name)}</h3>
          <p style="color:var(--mute);font-size:12.5px;">${esc(t.display_id)}</p>
          <div style="margin:10px 0;">${ctx.statusBadge(t.status === 'active' ? 'In Custody' : t.status)}</div>
          <a href="/tag/user/${t.id}" target="_blank" class="btn" style="background:var(--teal);width:100%;display:block;margin-bottom:8px;">🏷️ Print Inmate ID Tag</a>
          ${canWrite ? `<a href="/inmates/${t.id}/edit" class="btn" style="width:100%;display:block;margin-bottom:8px;">✏️ Edit Record</a>` : ''}
          <a href="/inmates/${t.id}/next_of_kin" class="btn green" style="width:100%;display:block;margin-bottom:8px;">👪 Next of Kin &amp; Sureties</a>
          ${ctx.canAccessModule(u, 'documents') ? `<a href="/documents/new?owner_type=inmate&owner_id=${t.id}" class="btn orange" style="width:100%;display:block;">📄 Add Case Document</a>` : ''}
        </div>
        <div>
          <div class="card" style="margin-bottom:16px;"><h3 style="font-size:14px;margin-bottom:12px;">Inmate Details</h3>${ctx.qvKeyValue(details)}</div>
          <div class="card"><h3 style="font-size:14px;margin-bottom:12px;">Next of Kin &amp; Sureties</h3>
            ${nok.length ? nok.map(k => `<div style="padding:8px 0;border-bottom:1px solid var(--border);font-size:13px;">${esc(k.full_name)} <span style="color:var(--mute);">(${esc(k.relationship || '—')})</span> ${k.is_surety ? '<span class="badge orange">Surety</span>' : ''} <span style="color:var(--mute);float:right;">${esc(k.phone || '')}</span></div>`).join('') : '<p style="color:var(--mute);font-size:13px;">None recorded.</p>'}</div>
        </div></div>` }));
  });

  // ---------------- edit ----------------
  app.get('/inmates/:id/edit', ...base(WRITE), (req, res) => {
    const t = getInmate(req.params.id);
    if (!t) return res.status(404).send('Inmate not found.');
    res.send(renderShell({ title: 'Edit Inmate', activeMenu: ctx.t('inmates'), user: req.session.user, bodyHtml: `${U.css}
      <a href="/inmates/${t.id}" style="font-size:12.5px;color:var(--navy);">← Back to profile</a>
      <div class="card" style="max-width:760px;margin-top:12px;"><h3 style="margin-bottom:14px;">✏️ Edit — ${esc(t.full_name)} (${esc(t.display_id)})</h3>${form(t, `/inmates/${t.id}/edit`, false, true)}</div>` }));
  });

  app.post('/inmates/:id/edit', ...base(WRITE), (req, res) => {
    const t = getInmate(req.params.id);
    if (!t) return res.status(404).send('Inmate not found.');
    const b = req.body;
    try {
      const name = ctx.nul(b.full_name);
      if (!name) return U.fail(req, res, 'Please enter the inmate\'s full name.', `/inmates/${t.id}/edit`);
      if (!CATEGORIES.includes(b.category)) return U.fail(req, res, 'Please choose a category.', `/inmates/${t.id}/edit`);
      const admitted = ctx.nul(b.date_admitted) || t.date_admitted;
      const rel = ctx.nul(b.expected_release_date);
      if (rel && admitted && rel < admitted) return U.fail(req, res, 'The expected release date cannot be earlier than the date admitted.', `/inmates/${t.id}/edit`);
      const cellId = b.cell_id ? Number(b.cell_id) : null;
      if (cellId && cellId !== t.cell_id) {
        const c = db.prepare(`SELECT * FROM cell_blocks WHERE id = ?`).get(cellId);
        if (!c) return U.fail(req, res, 'The selected cell no longer exists.', `/inmates/${t.id}/edit`);
        if (ctx.cellOccupants(cellId) >= c.capacity) return U.fail(req, res, `${c.block_name} ${c.cell_number || ''} is already full.`, `/inmates/${t.id}/edit`);
      }
      db.transaction(() => {
        db.prepare(`UPDATE users SET full_name = ?, email = ?, phone = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(name, ctx.nul(b.email), ctx.nul(b.phone), t.id);
        db.prepare(`UPDATE inmates SET date_of_birth=?, gender=?, state_of_origin=?, lga=?, nin_number=?, address=?, offence=?, court=?, case_no=?, category=?, sentence=?, date_admitted=?, expected_release_date=?, cell_id=? WHERE user_id = ?`)
          .run(ctx.nul(b.date_of_birth), ctx.nul(b.gender), ctx.nul(b.state_of_origin), ctx.nul(b.lga), ctx.nul(b.nin_number), ctx.nul(b.address), ctx.nul(b.offence), ctx.nul(b.court), ctx.nul(b.case_no), b.category, ctx.nul(b.sentence), admitted, rel, cellId, t.id);
      })();
      ctx.refreshCell(t.cell_id); ctx.refreshCell(cellId);
      logAudit({ user: req.session.user, module: 'Inmate Management', action: 'Inmate Record Updated', record_ref: t.display_id });
      res.redirect(`/inmates/${t.id}`);
    } catch (e) { console.error('[CUSTODY] inmate edit:', e.message); return U.fail(req, res, ctx.friendlyDbError(e), `/inmates/${t.id}/edit`); }
  });

  // ---------------- quick view ----------------
  ctx.registerQuickView('inmate', (id, req) => {
    const u = req.session.user;
    if (!ctx.canAccessModule(u, 'inmates')) return `<div class="qv-loading">You are not allowed to view this record.</div>`;
    const t = getInmate(id);
    if (!t) return `<div class="qv-loading">Inmate not found.</div>`;
    const shown = { Category: t.category, 'Block / Cell': t.block_name ? `${t.block_name} ${t.cell_number || ''}` : 'Not assigned', Admitted: t.date_admitted };
    if (caseView(u)) Object.assign(shown, { Offence: t.offence, 'Expected Release': t.expected_release_date });
    return `<div style="text-align:center;margin-bottom:14px;">${t.photo_path ? `<img src="${esc(t.photo_path)}" style="width:70px;height:70px;object-fit:cover;border-radius:50%;margin-bottom:8px;" />` : `<div style="width:70px;height:70px;border-radius:50%;background:var(--navy);color:#fff;display:flex;align-items:center;justify-content:center;font-size:24px;font-weight:800;margin:0 auto 8px;">${esc((t.full_name || '?').charAt(0).toUpperCase())}</div>`}
      <div style="font-weight:700;">${esc(t.full_name)}</div><div style="font-size:12px;color:var(--mute);">${esc(t.display_id)}</div></div>
      ${ctx.qvKeyValue(shown)}<a href="/inmates/${t.id}" class="btn orange" style="display:block;text-align:center;margin-top:14px;">Open full profile →</a>`;
  });
};
