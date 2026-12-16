/* ============================================================================
   CUSTODIAL CENTRE MS — SECTION 8: CELL BLOCKS & CELLS
   ----------------------------------------------------------------------------
   Block types: Male, Female, Juvenile, Remand, Convicted, Segregation, Infirmary.
   Each record is one cell (registration number prefix CEL) with a capacity.
   Occupancy is counted from the inmates assigned to the cell.
     GET  /blocks            list + filters
     GET  /blocks/new  POST /blocks/new
     GET  /blocks/:id        cell detail (inmates in the cell)
     POST /blocks/:id/status quick status change
     GET  /blocks/types      list of block names in use
   Quick View + QR tag registered for type 'block'.
============================================================================ */

module.exports = function (app, ctx) {
  const { db, renderShell, logAudit, nextNumber } = ctx;
  const { esc } = ctx;
  const U = ctx.ui;

  db.exec(`
    CREATE TABLE IF NOT EXISTS cell_blocks (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      smart_number     TEXT UNIQUE,
      block_name       TEXT NOT NULL,
      block_type       TEXT NOT NULL,
      cell_number      TEXT,
      capacity         INTEGER NOT NULL DEFAULT 1,
      occupancy_status TEXT NOT NULL DEFAULT 'Vacant',
      notes            TEXT,
      created_at       TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at       TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const BLOCK_TYPES = ['Male', 'Female', 'Juvenile', 'Remand', 'Convicted', 'Segregation', 'Infirmary'];
  const STATUSES = ['Vacant', 'Occupied', 'Reserved', 'Under Maintenance'];
  const READ = ['ctl', 'dct', 'reg', 'cco', 'cus', 'med', 'stf'];
  const WRITE = ['ctl', 'dct', 'reg', 'cco', 'cus', 'stf'];
  const base = (roles) => [ctx.requireAuth, ctx.requireRole(...roles), ctx.requireStaffFeature('blocks'), ctx.requireOnboardingComplete];

  // Number of inmates currently in a cell
  ctx.cellOccupants = (cellId) => db.prepare(`SELECT COUNT(*) n FROM inmates i JOIN users u ON u.id = i.user_id WHERE i.cell_id = ? AND u.status = 'active'`).get(cellId).n;
  // Keep Vacant / Occupied in step with real occupancy (Reserved and Under Maintenance are left alone)
  ctx.refreshCell = (cellId) => {
    if (!cellId) return;
    const c = db.prepare(`SELECT * FROM cell_blocks WHERE id = ?`).get(cellId);
    if (!c || ['Reserved', 'Under Maintenance'].includes(c.occupancy_status)) return;
    const n = ctx.cellOccupants(cellId);
    const st = n > 0 ? 'Occupied' : 'Vacant';
    if (st !== c.occupancy_status) db.prepare(`UPDATE cell_blocks SET occupancy_status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(st, cellId);
  };

  app.get('/blocks', ...base(READ), (req, res) => {
    const { type = '', status = '', q = '' } = req.query;
    let sql = `SELECT * FROM cell_blocks WHERE 1=1`; const p = [];
    if (type) { sql += ` AND block_type = ?`; p.push(type); }
    if (status) { sql += ` AND occupancy_status = ?`; p.push(status); }
    if (q) { sql += ` AND (smart_number LIKE ? OR block_name LIKE ? OR cell_number LIKE ?)`; p.push(`%${q}%`, `%${q}%`, `%${q}%`); }
    const rows = db.prepare(sql + ` ORDER BY block_name, cell_number LIMIT 300`).all(...p);
    const canWrite = WRITE.includes(req.session.user.role_key);
    const filter = `<form method="GET" action="/blocks" style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:16px;">
      <input type="text" name="q" value="${esc(q)}" placeholder="Search number / block / cell..." class="inp" style="flex:1;min-width:200px;" />
      <select name="type" class="inp" style="width:auto;"><option value="">All Types</option>${BLOCK_TYPES.map(t => `<option ${type === t ? 'selected' : ''}>${t}</option>`).join('')}</select>
      <select name="status" class="inp" style="width:auto;"><option value="">All Status</option>${STATUSES.map(t => `<option ${status === t ? 'selected' : ''}>${t}</option>`).join('')}</select>
      <button class="btn" type="submit">Filter</button></form>`;
    const table = rows.length ? U.table(['Cell No.', 'Block', 'Cell', 'Type', 'Occupancy', 'Status', ...(canWrite ? ['Quick Status'] : [])],
      rows.map(r => {
        const n = ctx.cellOccupants(r.id);
        return [ctx.qvTrigger('block', r.id, r.smart_number), `<a href="/blocks/${r.id}" style="color:var(--navy);font-weight:600;">${esc(r.block_name)}</a>`, esc(r.cell_number || '—'), esc(r.block_type),
          `${n} / ${r.capacity}`, ctx.statusBadge(r.occupancy_status),
          ...(canWrite ? [`<form method="POST" action="/blocks/${r.id}/status" style="display:flex;gap:6px;"><select name="occupancy_status" class="inp" style="padding:5px;font-size:12px;">${STATUSES.map(s => `<option ${r.occupancy_status === s ? 'selected' : ''}>${s}</option>`).join('')}</select><button class="btn" style="padding:5px 10px;font-size:11.5px;" type="submit">Update</button></form>`] : [])];
      }))
      : ctx.emptyState({ title: 'No cells yet', message: 'Register the first cell block / cell.', actionLabel: canWrite ? '➕ Register Cell' : null, actionHref: canWrite ? '/blocks/new' : null });
    res.send(renderShell({ title: 'Cell Blocks', activeMenu: ctx.t('blocks'), user: req.session.user, bodyHtml: `${U.css}
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;"><h2>🏢 Cell Blocks &amp; Cells</h2>${canWrite ? '<a href="/blocks/new" class="btn orange">➕ Register Cell</a>' : ''}</div>
      <div class="card">${filter}${table}</div>` }));
  });

  app.get('/blocks/new', ...base(WRITE), (req, res) => {
    res.send(renderShell({ title: 'Register Cell', activeMenu: ctx.t('blocks'), user: req.session.user, bodyHtml: `${U.css}
      <a href="/blocks" style="font-size:12.5px;color:var(--navy);">← Back to Cell Blocks</a>
      <div class="card" style="max-width:600px;margin-top:12px;"><h3 style="margin-bottom:14px;">➕ Register Cell</h3>
      <form method="POST" action="/blocks/new">
        ${U.row(U.field('Block Name', 'block_name', { required: true, placeholder: 'e.g. Block A' }), U.field('Block Type', 'block_type', { options: BLOCK_TYPES, required: true }))}
        ${U.row(U.field('Cell Number', 'cell_number', { placeholder: 'e.g. Cell 12' }), U.field('Capacity (inmates)', 'capacity', { type: 'number', value: 4, required: true }))}
        ${U.row(U.field('Status', 'occupancy_status', { options: ['Vacant', 'Reserved', 'Under Maintenance'] }))}
        <div style="margin-bottom:16px;">${U.field('Notes', 'notes', { rows: 2 })}</div>
        <button class="btn orange" type="submit">Create Cell</button></form></div>` }));
  });

  app.post('/blocks/new', ...base(WRITE), U.safe((req, res) => {
    const b = req.body;
    const name = ctx.nul(b.block_name);
    if (!name || !BLOCK_TYPES.includes(b.block_type)) return U.fail(req, res, 'Please enter the block name and choose a block type.', '/blocks/new');
    const cap = Math.max(1, parseInt(b.capacity, 10) || 1);
    const status = STATUSES.includes(b.occupancy_status) ? b.occupancy_status : 'Vacant';
    const smart = nextNumber('CEL');
    const r = db.prepare(`INSERT INTO cell_blocks (smart_number, block_name, block_type, cell_number, capacity, occupancy_status, notes) VALUES (?,?,?,?,?,?,?)`)
      .run(smart, name, b.block_type, ctx.nul(b.cell_number), cap, status, ctx.nul(b.notes));
    logAudit({ user: req.session.user, module: 'Cell Blocks', action: 'Cell Registered', record_ref: smart, new_value: { name, type: b.block_type, cap } });
    res.redirect('/blocks/' + r.lastInsertRowid);
  }));

  app.get('/blocks/:id', ...base(READ), (req, res) => {
    const c = db.prepare(`SELECT * FROM cell_blocks WHERE id = ?`).get(req.params.id);
    if (!c) return res.status(404).send(renderShell({ title: 'Not Found', user: req.session.user, bodyHtml: '<div class="card">Cell not found.</div>' }));
    const inm = db.prepare(`SELECT u.id, u.display_id, u.full_name, i.category FROM inmates i JOIN users u ON u.id = i.user_id WHERE i.cell_id = ? AND u.status = 'active' ORDER BY u.full_name`).all(c.id);
    const canSeeInmates = ctx.canAccessModule(req.session.user, 'inmates');
    res.send(renderShell({ title: c.smart_number, activeMenu: ctx.t('blocks'), user: req.session.user, bodyHtml: `${U.css}
      <a href="/blocks" style="font-size:12.5px;color:var(--navy);">← Back to Cell Blocks</a>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:18px;margin-top:12px;">
        <div class="card"><h3 style="font-size:14px;margin-bottom:12px;">${esc(c.block_name)} ${esc(c.cell_number || '')}</h3>
          ${ctx.qvKeyValue({ 'Cell No.': c.smart_number, Type: c.block_type, Capacity: c.capacity, Occupancy: `${inm.length} / ${c.capacity}`, Status: c.occupancy_status, Notes: c.notes })}
          <a href="/tag/block/${c.id}" target="_blank" class="btn" style="display:block;text-align:center;margin-top:14px;background:var(--teal);">🏷️ Print Cell Tag / QR</a></div>
        <div class="card"><h3 style="font-size:14px;margin-bottom:12px;">Inmates in this cell</h3>
          ${inm.length ? inm.map(i => `<div style="padding:8px 0;border-bottom:1px solid var(--border);font-size:13px;display:flex;justify-content:space-between;"><span>${canSeeInmates ? `<a href="/inmates/${i.id}" style="color:var(--navy);font-weight:600;">${esc(i.full_name)}</a>` : esc(i.full_name)} <span style="color:var(--mute);">${esc(i.display_id)}</span></span>${ctx.statusBadge(i.category)}</div>`).join('') : '<p style="color:var(--mute);font-size:13px;">No inmates assigned.</p>'}</div>
      </div>` }));
  });

  app.post('/blocks/:id/status', ...base(WRITE), U.safe((req, res) => {
    const c = db.prepare(`SELECT * FROM cell_blocks WHERE id = ?`).get(req.params.id);
    if (!c) return res.redirect('/blocks');
    if (!STATUSES.includes(req.body.occupancy_status)) return U.fail(req, res, 'Unknown status.', '/blocks');
    db.prepare(`UPDATE cell_blocks SET occupancy_status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(req.body.occupancy_status, c.id);
    logAudit({ user: req.session.user, module: 'Cell Blocks', action: 'Cell Status Changed', record_ref: c.smart_number, old_value: c.occupancy_status, new_value: req.body.occupancy_status });
    res.redirect('/blocks');
  }));

  ctx.registerQuickView('block', (id) => {
    const s = db.prepare(`SELECT * FROM cell_blocks WHERE id = ?`).get(id);
    if (!s) return `<div class="qv-loading">Cell not found.</div>`;
    return `<div style="text-align:center;margin-bottom:14px;"><div style="font-size:28px;">🏢</div><div style="font-weight:700;">${esc(s.smart_number)}</div><div style="margin-top:6px;">${ctx.statusBadge(s.occupancy_status)}</div></div>
      ${ctx.qvKeyValue({ Block: s.block_name, Cell: s.cell_number, Type: s.block_type, Capacity: s.capacity, Occupancy: `${ctx.cellOccupants(s.id)} / ${s.capacity}`, Notes: s.notes })}
      <a href="/blocks/${s.id}" class="btn orange" style="display:block;text-align:center;margin-top:14px;">Open details →</a>`;
  });
};
