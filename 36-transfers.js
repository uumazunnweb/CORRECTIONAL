/* ============================================================================
   CUSTODIAL CENTRE MS — SECTION 36: TRANSFERS  (CONFIDENTIAL)
   Between blocks, to court, or to another command (prefix TRF).
   Roles: ctx.CONFIDENTIAL_MODULES.transfers. Approve / reject: Controller and
   Deputy only. Completing a block transfer moves the inmate to the new cell;
   completing a transfer to another command marks the inmate as transferred out.
     GET /transfers  /transfers/new  /transfers/:id   POST new, :id/approve, :id/reject, :id/complete
============================================================================ */
module.exports = function (app, ctx) {
  const { db, renderShell, logAudit, nextNumber } = ctx; const { esc } = ctx; const U = ctx.ui;
  db.exec(`CREATE TABLE IF NOT EXISTS transfers (
    id INTEGER PRIMARY KEY AUTOINCREMENT, transfer_number TEXT UNIQUE, inmate_id INTEGER NOT NULL, transfer_type TEXT NOT NULL, from_cell_id INTEGER, to_cell_id INTEGER, to_text TEXT,
    reason TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'Pending', requested_by TEXT, approved_by TEXT, transfer_date TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (inmate_id) REFERENCES users(id));`);
  const ROLES = ctx.CONFIDENTIAL_MODULES.transfers; const APPROVERS = ['ctl', 'dct']; const COMPLETERS = ['ctl', 'dct', 'cco'];
  const TYPES = [['block', 'Between blocks'], ['court', 'To court'], ['command', 'To another command']];
  const base = [ctx.requireAuth, ctx.requireModule('transfers'), ctx.requireRole(...ROLES), ctx.requireOnboardingComplete];
  const cellName = (id) => { const c = db.prepare(`SELECT block_name, cell_number FROM cell_blocks WHERE id = ?`).get(id); return c ? `${c.block_name} ${c.cell_number || ''}`.trim() : '—'; };
  const typeLabel = (t) => (TYPES.find(x => x[0] === t) || [t, t])[1];

  app.get('/transfers', ...base, (req, res) => {
    const st = req.query.status || '';
    const rows = db.prepare(`SELECT t.*, u.full_name, u.display_id FROM transfers t JOIN users u ON u.id = t.inmate_id ${st ? 'WHERE t.status = ?' : ''} ORDER BY t.id DESC LIMIT 300`).all(...(st ? [st] : []));
    res.send(renderShell({ title: 'Transfers', activeMenu: ctx.t('transfers'), user: req.session.user, bodyHtml: `${U.css}
      <div style="display:flex;justify-content:space-between;margin-bottom:14px;"><h2>🔁 Transfers <span class="badge red">Confidential</span></h2><a href="/transfers/new" class="btn orange">➕ New Transfer</a></div>
      <div class="card"><form method="GET" style="display:flex;gap:10px;margin-bottom:14px;"><select name="status" class="inp" style="width:auto;"><option value="">All status</option>${['Pending', 'Approved', 'Completed', 'Rejected'].map(s => `<option ${st === s ? 'selected' : ''}>${s}</option>`).join('')}</select><button class="btn">Filter</button></form>
      ${rows.length ? U.table(['No.', 'Inmate', 'Type', 'From → To', 'Status', ''], rows.map(r => [esc(r.transfer_number), `${esc(r.full_name)} <span style="color:var(--mute);">${esc(r.display_id)}</span>`, typeLabel(r.transfer_type), `${esc(cellName(r.from_cell_id))} → ${esc(r.to_cell_id ? cellName(r.to_cell_id) : r.to_text || '—')}`, ctx.statusBadge(r.status), `<a href="/transfers/${r.id}" style="color:var(--navy);">Open →</a>`])) : ctx.emptyState({ title: 'No transfers', message: 'Nothing recorded.' })}</div>` }));
  });
  app.get('/transfers/new', ...base, (req, res) => res.send(renderShell({ title: 'New Transfer', activeMenu: ctx.t('transfers'), user: req.session.user, bodyHtml: `${U.css}<a href="/transfers" style="font-size:12.5px;color:var(--navy);">← Back</a>
    <div class="card" style="max-width:620px;margin-top:12px;"><h3 style="margin-bottom:14px;">New transfer request</h3><form method="POST" action="/transfers/new">
    <div style="margin-bottom:12px;">${U.field('Inmate', 'inmate_id', { options: U.inmateOptions(), required: true })}</div>
    ${U.row(U.field('Transfer type', 'transfer_type', { options: TYPES, required: true }), U.field('To cell / block (for block transfers)', 'to_cell_id', { options: U.blockOptions(), blank: '— not applicable —' }))}
    <div style="margin-bottom:12px;">${U.field('Destination (court or command name)', 'to_text')}</div>
    <div style="margin-bottom:16px;">${U.field('Reason', 'reason', { rows: 2, required: true })}</div><button class="btn orange">Submit for approval</button></form></div>` })));
  app.post('/transfers/new', ...base, U.safe((req, res) => {
    const b = req.body; const type = TYPES.some(t => t[0] === b.transfer_type) ? b.transfer_type : null;
    const inm = db.prepare(`SELECT u.id, i.cell_id FROM users u JOIN inmates i ON i.user_id = u.id WHERE u.id = ? AND u.role_key = 'inm' AND u.status = 'active'`).get(b.inmate_id);
    if (!inm || !type || !ctx.nul(b.reason)) return U.fail(req, res, 'Choose an inmate in custody, a transfer type and give a reason.', '/transfers/new');
    const toCell = type === 'block' ? Number(b.to_cell_id) || null : null;
    if (type === 'block' && (!toCell || toCell === inm.cell_id)) return U.fail(req, res, 'Choose a different destination cell for a transfer between blocks.', '/transfers/new');
    if (type !== 'block' && !ctx.nul(b.to_text)) return U.fail(req, res, 'Enter the destination (court or command).', '/transfers/new');
    const no = nextNumber('TRF');
    const r = db.prepare(`INSERT INTO transfers (transfer_number, inmate_id, transfer_type, from_cell_id, to_cell_id, to_text, reason, requested_by) VALUES (?,?,?,?,?,?,?,?)`).run(no, inm.id, type, inm.cell_id, toCell, ctx.nul(b.to_text), ctx.nul(b.reason), req.session.user.full_name);
    logAudit({ user: req.session.user, module: 'Transfers', action: 'Transfer Requested', record_ref: no });
    res.redirect('/transfers/' + r.lastInsertRowid);
  }));
  app.get('/transfers/:id', ...base, (req, res) => {
    const t = db.prepare(`SELECT t.*, u.full_name, u.display_id FROM transfers t JOIN users u ON u.id = t.inmate_id WHERE t.id = ?`).get(req.params.id); if (!t) return res.redirect('/transfers');
    const role = req.session.user.role_key;
    const btn = (a, label, cls) => `<form method="POST" action="/transfers/${t.id}/${a}" style="display:inline;"><button class="btn ${cls}">${label}</button></form>`;
    res.send(renderShell({ title: t.transfer_number, activeMenu: ctx.t('transfers'), user: req.session.user, bodyHtml: `${U.css}<a href="/transfers" style="font-size:12.5px;color:var(--navy);">← Back</a>
      <div class="card" style="max-width:640px;margin-top:12px;"><h3 style="margin-bottom:12px;">${esc(t.transfer_number)}</h3>${ctx.qvKeyValue({ Inmate: `${t.full_name} (${t.display_id})`, Type: typeLabel(t.transfer_type), From: cellName(t.from_cell_id), To: t.to_cell_id ? cellName(t.to_cell_id) : t.to_text, Reason: t.reason, Status: t.status, 'Requested by': t.requested_by, 'Approved by': t.approved_by, 'Completed on': t.transfer_date })}
      <div style="margin-top:14px;display:flex;gap:8px;">${t.status === 'Pending' && APPROVERS.includes(role) ? btn('approve', '✅ Approve', 'green') + btn('reject', '✖ Reject', 'red') : ''}${t.status === 'Approved' && COMPLETERS.includes(role) ? btn('complete', '🏁 Mark Completed', 'orange') : ''}</div></div>` }));
  });
  const load = (req) => db.prepare(`SELECT * FROM transfers WHERE id = ?`).get(req.params.id);
  app.post('/transfers/:id/approve', ...base, U.safe((req, res) => { const t = load(req); if (t && t.status === 'Pending' && APPROVERS.includes(req.session.user.role_key)) { db.prepare(`UPDATE transfers SET status='Approved', approved_by=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`).run(req.session.user.full_name, t.id); logAudit({ user: req.session.user, module: 'Transfers', action: 'Transfer Approved', record_ref: t.transfer_number }); } res.redirect('/transfers/' + req.params.id); }));
  app.post('/transfers/:id/reject', ...base, U.safe((req, res) => { const t = load(req); if (t && t.status === 'Pending' && APPROVERS.includes(req.session.user.role_key)) { db.prepare(`UPDATE transfers SET status='Rejected', approved_by=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`).run(req.session.user.full_name, t.id); logAudit({ user: req.session.user, module: 'Transfers', action: 'Transfer Rejected', record_ref: t.transfer_number }); } res.redirect('/transfers/' + req.params.id); }));
  app.post('/transfers/:id/complete', ...base, U.safe((req, res) => {
    const t = load(req); if (!t || t.status !== 'Approved' || !COMPLETERS.includes(req.session.user.role_key)) return res.redirect('/transfers');
    const inm = db.prepare(`SELECT cell_id FROM inmates WHERE user_id = ?`).get(t.inmate_id);
    if (t.transfer_type === 'block') {
      const c = db.prepare(`SELECT * FROM cell_blocks WHERE id = ?`).get(t.to_cell_id);
      if (!c || ctx.cellOccupants(c.id) >= c.capacity) return U.fail(req, res, 'The destination cell is full or no longer exists.', '/transfers/' + t.id);
    }
    db.transaction(() => {
      if (t.transfer_type === 'block') db.prepare(`UPDATE inmates SET cell_id = ? WHERE user_id = ?`).run(t.to_cell_id, t.inmate_id);
      if (t.transfer_type === 'command') { db.prepare(`UPDATE inmates SET cell_id = NULL, custody_status = 'Transferred' WHERE user_id = ?`).run(t.inmate_id); db.prepare(`UPDATE users SET status = 'transferred' WHERE id = ?`).run(t.inmate_id); }
      db.prepare(`UPDATE transfers SET status='Completed', transfer_date=date('now'), updated_at=CURRENT_TIMESTAMP WHERE id=?`).run(t.id);
    })();
    ctx.refreshCell(inm && inm.cell_id); ctx.refreshCell(t.to_cell_id);
    logAudit({ user: req.session.user, module: 'Transfers', action: 'Transfer Completed', record_ref: t.transfer_number });
    res.redirect('/transfers/' + t.id);
  }));
};
