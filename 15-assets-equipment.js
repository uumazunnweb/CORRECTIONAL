/* ============================================================================
   CUSTODIAL CENTRE MS — SECTION 15: ASSETS & EQUIPMENT
   Categories: Furniture, Vehicle, Communication, IT, Infrastructure.
     GET /assets  /assets/new  /assets/:id   POST new, status, maintenance
============================================================================ */

module.exports = function (app, ctx) {
  const { db, renderShell, logAudit, nextNumber } = ctx;
  const { esc } = ctx;
  const U = ctx.ui;

  db.exec(`
    CREATE TABLE IF NOT EXISTS assets (
      id INTEGER PRIMARY KEY AUTOINCREMENT, asset_id TEXT UNIQUE, name TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'Furniture',
      location TEXT, assigned_to TEXT, condition_status TEXT NOT NULL DEFAULT 'Good', value REAL DEFAULT 0, acquisition_date TEXT, notes TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS maintenance_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, asset_id INTEGER NOT NULL, description TEXT NOT NULL, cost REAL DEFAULT 0, performed_by TEXT, logged_by TEXT,
      log_date TEXT DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (asset_id) REFERENCES assets(id)
    );
  `);
  const CATS = ['Furniture', 'Vehicle', 'Communication', 'IT', 'Infrastructure'];
  const CONDS = ['Good', 'Fair', 'Poor', 'Under Repair', 'Disposed'];
  const ROLES = ['ctl', 'dct', 'cus', 'stf'];
  const base = [ctx.requireAuth, ctx.requireRole(...ROLES), ctx.requireStaffFeature('assets'), ctx.requireOnboardingComplete];

  app.get('/assets', ...base, (req, res) => {
    const { category = '', condition = '', q = '' } = req.query;
    let sql = `SELECT * FROM assets WHERE 1=1`; const p = [];
    if (category) { sql += ` AND category = ?`; p.push(category); }
    if (condition) { sql += ` AND condition_status = ?`; p.push(condition); }
    if (q) { sql += ` AND (name LIKE ? OR asset_id LIKE ? OR location LIKE ?)`; p.push(`%${q}%`, `%${q}%`, `%${q}%`); }
    const rows = db.prepare(sql + ` ORDER BY id DESC LIMIT 300`).all(...p);
    res.send(renderShell({ title: 'Assets & Equipment', activeMenu: ctx.t('assets'), user: req.session.user, bodyHtml: `${U.css}
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;"><h2>🧰 Assets &amp; Equipment</h2><a href="/assets/new" class="btn orange">➕ Register Asset</a></div>
      <div class="card"><form method="GET" style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:16px;"><input class="inp" style="flex:1;min-width:200px;" name="q" value="${esc(q)}" placeholder="Search name / number / location..." />
        <select name="category" class="inp" style="width:auto;"><option value="">All Categories</option>${CATS.map(c => `<option ${category === c ? 'selected' : ''}>${c}</option>`).join('')}</select>
        <select name="condition" class="inp" style="width:auto;"><option value="">All Conditions</option>${CONDS.map(c => `<option ${condition === c ? 'selected' : ''}>${c}</option>`).join('')}</select><button class="btn">Filter</button></form>
      ${rows.length ? U.table(['Asset No.', 'Name', 'Category', 'Location', 'Assigned To', 'Condition'], rows.map(r => [`<a href="/assets/${r.id}" style="color:var(--navy);font-weight:600;">${esc(r.asset_id)}</a>`, esc(r.name), esc(r.category), esc(r.location || '—'), esc(r.assigned_to || '—'), ctx.statusBadge(r.condition_status)])) : ctx.emptyState({ title: 'No assets', message: 'Register the first asset.', actionLabel: '➕ Register Asset', actionHref: '/assets/new' })}</div>` }));
  });

  app.get('/assets/new', ...base, (req, res) => {
    res.send(renderShell({ title: 'Register Asset', activeMenu: ctx.t('assets'), user: req.session.user, bodyHtml: `${U.css}
      <a href="/assets" style="font-size:12.5px;color:var(--navy);">← Back to Assets</a>
      <div class="card" style="max-width:600px;margin-top:12px;"><h3 style="margin-bottom:14px;">➕ Register Asset</h3><form method="POST" action="/assets/new">
        ${U.row(U.field('Name', 'name', { required: true }), U.field('Category', 'category', { options: CATS }))}
        ${U.row(U.field('Location', 'location'), U.field('Assigned To', 'assigned_to'))}
        ${U.row(U.field('Condition', 'condition_status', { options: CONDS }), U.field('Value (₦)', 'value', { type: 'number', step: '0.01' }), U.field('Acquisition Date', 'acquisition_date', { type: 'date' }))}
        <div style="margin-bottom:16px;">${U.field('Notes', 'notes', { rows: 2 })}</div><button class="btn orange">Register</button></form></div>` }));
  });

  app.post('/assets/new', ...base, U.safe((req, res) => {
    const b = req.body; const name = ctx.nul(b.name);
    if (!name || !CATS.includes(b.category)) return U.fail(req, res, 'Enter the asset name and choose a category.', '/assets/new');
    const no = nextNumber('AST');
    const r = db.prepare(`INSERT INTO assets (asset_id, name, category, location, assigned_to, condition_status, value, acquisition_date, notes) VALUES (?,?,?,?,?,?,?,?,?)`)
      .run(no, name, b.category, ctx.nul(b.location), ctx.nul(b.assigned_to), CONDS.includes(b.condition_status) ? b.condition_status : 'Good', Number(b.value) || 0, ctx.nul(b.acquisition_date), ctx.nul(b.notes));
    logAudit({ user: req.session.user, module: 'Assets', action: 'Asset Registered', record_ref: no });
    res.redirect('/assets/' + r.lastInsertRowid);
  }));

  app.get('/assets/:id', ...base, (req, res) => {
    const a = db.prepare(`SELECT * FROM assets WHERE id = ?`).get(req.params.id);
    if (!a) return res.redirect('/assets');
    const logs = db.prepare(`SELECT * FROM maintenance_logs WHERE asset_id = ? ORDER BY id DESC`).all(a.id);
    res.send(renderShell({ title: a.asset_id, activeMenu: ctx.t('assets'), user: req.session.user, bodyHtml: `${U.css}
      <a href="/assets" style="font-size:12.5px;color:var(--navy);">← Back to Assets</a>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:18px;margin-top:12px;">
        <div class="card"><h3 style="font-size:14px;margin-bottom:12px;">${esc(a.name)}</h3>${ctx.qvKeyValue({ 'Asset No.': a.asset_id, Category: a.category, Location: a.location, 'Assigned To': a.assigned_to, Condition: a.condition_status, 'Value (₦)': Number(a.value || 0).toLocaleString(), Acquired: a.acquisition_date, Notes: a.notes })}
          <form method="POST" action="/assets/${a.id}/status" style="display:flex;gap:8px;margin-top:14px;"><select name="condition_status" class="inp">${CONDS.map(c => `<option ${a.condition_status === c ? 'selected' : ''}>${c}</option>`).join('')}</select><button class="btn">Update</button></form></div>
        <div class="card"><h3 style="font-size:14px;margin-bottom:12px;">Maintenance Log</h3>
          <form method="POST" action="/assets/${a.id}/maintenance" style="margin-bottom:14px;">${U.row(U.field('What was done', 'description', { required: true }), U.field('Cost (₦)', 'cost', { type: 'number', step: '0.01' }))}<button class="btn orange">Add entry</button></form>
          ${logs.length ? logs.map(l => `<div style="padding:8px 0;border-bottom:1px solid var(--border);font-size:12.5px;"><b>${esc(l.description)}</b> — ₦${Number(l.cost || 0).toLocaleString()}<div style="color:var(--mute);">${new Date(l.log_date).toLocaleDateString()} · ${esc(l.logged_by || '')}</div></div>`).join('') : '<p style="color:var(--mute);font-size:13px;">No entries.</p>'}</div></div>` }));
  });

  app.post('/assets/:id/status', ...base, U.safe((req, res) => {
    const a = db.prepare(`SELECT * FROM assets WHERE id = ?`).get(req.params.id);
    if (!a || !CONDS.includes(req.body.condition_status)) return res.redirect('/assets');
    db.prepare(`UPDATE assets SET condition_status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(req.body.condition_status, a.id);
    logAudit({ user: req.session.user, module: 'Assets', action: 'Condition Changed', record_ref: a.asset_id, old_value: a.condition_status, new_value: req.body.condition_status });
    res.redirect('/assets/' + a.id);
  }));
  app.post('/assets/:id/maintenance', ...base, U.safe((req, res) => {
    const a = db.prepare(`SELECT * FROM assets WHERE id = ?`).get(req.params.id);
    const d = ctx.nul(req.body.description);
    if (!a || !d) return res.redirect('/assets');
    db.prepare(`INSERT INTO maintenance_logs (asset_id, description, cost, logged_by) VALUES (?,?,?,?)`).run(a.id, d, Number(req.body.cost) || 0, req.session.user.full_name);
    logAudit({ user: req.session.user, module: 'Assets', action: 'Maintenance Logged', record_ref: a.asset_id });
    res.redirect('/assets/' + a.id);
  }));
};
