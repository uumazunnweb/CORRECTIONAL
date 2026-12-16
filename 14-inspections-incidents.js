/* ============================================================================
   CUSTODIAL CENTRE MS — SECTION 14: CELL INSPECTIONS & INCIDENT REPORTS
   Target of an inspection is an inmate or a block. Incidents have a type,
   persons involved, location, action taken and status.
   Numbers: INS (inspection) and INC (incident).
     GET /inspections  /inspections/new  /inspections/:id   POST new, status
============================================================================ */

module.exports = function (app, ctx) {
  const { db, renderShell, logAudit, nextNumber } = ctx;
  const { esc } = ctx;
  const U = ctx.ui;

  db.exec(`
    CREATE TABLE IF NOT EXISTS inspections (
      id INTEGER PRIMARY KEY AUTOINCREMENT, inspection_id TEXT UNIQUE, record_kind TEXT NOT NULL DEFAULT 'inspection',
      target_type TEXT NOT NULL DEFAULT 'block', target_id INTEGER,
      category TEXT, severity TEXT DEFAULT 'Low', findings TEXT, persons_involved TEXT, location TEXT, action_taken TEXT,
      follow_up_date TEXT, status TEXT NOT NULL DEFAULT 'Open', recorded_by TEXT,
      occurred_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);
  const INSPECTION_TYPES = ['Routine', 'Surprise', 'Complaint-Based', 'Follow-Up'];
  const INCIDENT_TYPES = ['Escape attempt', 'Assault / fight', 'Contraband found', 'Medical emergency', 'Property damage', 'Disorder / protest', 'Other'];
  const SEVERITIES = ['Low', 'Medium', 'High'];
  const STATUSES = ['Open', 'Under Review', 'Resolved'];
  const ROLES = ['ctl', 'dct', 'cco', 'cus', 'stf'];
  const base = [ctx.requireAuth, ctx.requireRole(...ROLES), ctx.requireStaffFeature('inspections'), ctx.requireOnboardingComplete];

  function targetLabel(t, id) {
    if (!id) return '—';
    if (t === 'inmate') { const u = db.prepare(`SELECT full_name, display_id FROM users WHERE id = ?`).get(id); return u ? `${u.full_name} (${u.display_id})` : '—'; }
    const c = db.prepare(`SELECT block_name, cell_number, smart_number FROM cell_blocks WHERE id = ?`).get(id);
    return c ? `${c.block_name} ${c.cell_number || ''} (${c.smart_number})` : '—';
  }

  app.get('/inspections', ...base, (req, res) => {
    const { kind = '', status = '', severity = '' } = req.query;
    let sql = `SELECT * FROM inspections WHERE 1=1`; const p = [];
    if (kind) { sql += ` AND record_kind = ?`; p.push(kind); }
    if (status) { sql += ` AND status = ?`; p.push(status); }
    if (severity) { sql += ` AND severity = ?`; p.push(severity); }
    const rows = db.prepare(sql + ` ORDER BY id DESC LIMIT 300`).all(...p);
    res.send(renderShell({ title: 'Inspections & Incidents', activeMenu: ctx.t('inspections'), user: req.session.user, bodyHtml: `${U.css}
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;flex-wrap:wrap;gap:8px;"><h2>🔍 Cell Inspections &amp; Incident Reports</h2>
        <div style="display:flex;gap:8px;"><a href="/inspections/new?kind=inspection" class="btn orange">➕ New Inspection</a><a href="/inspections/new?kind=incident" class="btn red">⚠️ Report Incident</a></div></div>
      <div class="card"><form method="GET" style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:16px;">
        <select name="kind" class="inp" style="width:auto;"><option value="">All records</option><option value="inspection" ${kind === 'inspection' ? 'selected' : ''}>Inspections</option><option value="incident" ${kind === 'incident' ? 'selected' : ''}>Incidents</option></select>
        <select name="status" class="inp" style="width:auto;"><option value="">All status</option>${STATUSES.map(s => `<option ${status === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
        <select name="severity" class="inp" style="width:auto;"><option value="">All severity</option>${SEVERITIES.map(s => `<option ${severity === s ? 'selected' : ''}>${s}</option>`).join('')}</select><button class="btn">Filter</button></form>
      ${rows.length ? U.table(['No.', 'Kind', 'Type', 'Target', 'Severity', 'Status', 'Date'], rows.map(r => [`<a href="/inspections/${r.id}" style="color:var(--navy);font-weight:600;">${esc(r.inspection_id)}</a>`, r.record_kind, esc(r.category || '—'), esc(r.record_kind === 'incident' ? (r.location || targetLabel(r.target_type, r.target_id)) : targetLabel(r.target_type, r.target_id)), `<span class="badge ${r.severity === 'High' ? 'red' : r.severity === 'Medium' ? 'orange' : 'gray'}">${r.severity}</span>`, ctx.statusBadge(r.status), new Date(r.occurred_at).toLocaleDateString()])) : ctx.emptyState({ title: 'No records', message: 'Nothing logged yet.' })}</div>` }));
  });

  app.get('/inspections/new', ...base, (req, res) => {
    const kind = req.query.kind === 'incident' ? 'incident' : 'inspection';
    const canInm = ctx.canAccessModule(req.session.user, 'inmates');
    res.send(renderShell({ title: kind === 'incident' ? 'Report Incident' : 'New Inspection', activeMenu: ctx.t('inspections'), user: req.session.user, bodyHtml: `${U.css}
      <a href="/inspections" style="font-size:12.5px;color:var(--navy);">← Back</a>
      <div class="card" style="max-width:640px;margin-top:12px;"><h3 style="margin-bottom:14px;">${kind === 'incident' ? '⚠️ Report Incident' : '➕ New Cell Inspection'}</h3>
      <form method="POST" action="/inspections/new"><input type="hidden" name="record_kind" value="${kind}" />
        ${U.row(U.field(kind === 'incident' ? 'Incident Type' : 'Inspection Type', 'category', { options: kind === 'incident' ? INCIDENT_TYPES : INSPECTION_TYPES }), U.field('Severity', 'severity', { options: SEVERITIES }))}
        ${U.row(U.field('Target', 'target_type', { options: [['block', 'Cell / Block'], ['inmate', 'Inmate']].filter(o => o[0] === 'block' || canInm) }), U.field('Cell / Block', 'target_block', { options: U.blockOptions(), blank: '— none —' }), canInm ? U.field('Inmate', 'target_inmate', { options: U.inmateOptions(), blank: '— none —' }) : '')}
        ${kind === 'incident' ? U.row(U.field('Location', 'location'), U.field('Persons involved', 'persons_involved')) : ''}
        <div style="margin-bottom:12px;">${U.field(kind === 'incident' ? 'What happened' : 'Findings', 'findings', { rows: 3, required: true })}</div>
        <div style="margin-bottom:12px;">${U.field('Action taken', 'action_taken', { rows: 2 })}</div>
        ${U.row(U.field('Follow-up date', 'follow_up_date', { type: 'date' }), U.field('Status', 'status', { options: STATUSES }))}
        <button class="btn orange" type="submit">Save</button></form></div>` }));
  });

  app.post('/inspections/new', ...base, U.safe((req, res) => {
    const b = req.body, u = req.session.user;
    const kind = b.record_kind === 'incident' ? 'incident' : 'inspection';
    const tt = b.target_type === 'inmate' && ctx.canAccessModule(u, 'inmates') ? 'inmate' : 'block';
    const tid = Number(tt === 'inmate' ? b.target_inmate : b.target_block) || null;
    if (!ctx.nul(b.findings)) return U.fail(req, res, 'Please describe the findings / what happened.', '/inspections/new?kind=' + kind);
    if (kind === 'inspection' && !tid) return U.fail(req, res, 'Please choose the cell, block or inmate that was inspected.', '/inspections/new?kind=inspection');
    const no = nextNumber(kind === 'incident' ? 'INC' : 'INS');
    const r = db.prepare(`INSERT INTO inspections (inspection_id, record_kind, target_type, target_id, category, severity, findings, persons_involved, location, action_taken, follow_up_date, status, recorded_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(no, kind, tt, tid, ctx.nul(b.category), SEVERITIES.includes(b.severity) ? b.severity : 'Low', ctx.nul(b.findings), ctx.nul(b.persons_involved), ctx.nul(b.location), ctx.nul(b.action_taken), ctx.nul(b.follow_up_date), STATUSES.includes(b.status) ? b.status : 'Open', u.full_name);
    logAudit({ user: u, module: 'Inspections & Incidents', action: kind === 'incident' ? 'Incident Reported' : 'Inspection Logged', record_ref: no });
    res.redirect('/inspections/' + r.lastInsertRowid);
  }));

  app.get('/inspections/:id', ...base, (req, res) => {
    const r = db.prepare(`SELECT * FROM inspections WHERE id = ?`).get(req.params.id);
    if (!r) return res.redirect('/inspections');
    const label = r.target_type === 'inmate' && !ctx.canAccessModule(req.session.user, 'inmates') ? 'Restricted' : targetLabel(r.target_type, r.target_id);
    res.send(renderShell({ title: r.inspection_id, activeMenu: ctx.t('inspections'), user: req.session.user, bodyHtml: `${U.css}
      <a href="/inspections" style="font-size:12.5px;color:var(--navy);">← Back</a>
      <div class="card" style="max-width:680px;margin-top:12px;"><h3 style="margin-bottom:12px;">${esc(r.inspection_id)} — ${r.record_kind === 'incident' ? 'Incident' : 'Inspection'}</h3>
        ${ctx.qvKeyValue({ Type: r.category, Target: label, Severity: r.severity, Location: r.location, 'Persons involved': r.persons_involved, Findings: r.findings, 'Action taken': r.action_taken, 'Follow-up': r.follow_up_date, Status: r.status, 'Recorded by': r.recorded_by, Date: new Date(r.occurred_at).toLocaleString() })}
        <form method="POST" action="/inspections/${r.id}/status" style="display:flex;gap:8px;margin-top:14px;"><select name="status" class="inp">${STATUSES.map(s => `<option ${r.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select><input name="action_taken" class="inp" placeholder="Add / update action taken" value="${esc(r.action_taken || '')}" /><button class="btn">Update</button></form></div>` }));
  });

  app.post('/inspections/:id/status', ...base, U.safe((req, res) => {
    const r = db.prepare(`SELECT * FROM inspections WHERE id = ?`).get(req.params.id);
    if (!r || !STATUSES.includes(req.body.status)) return res.redirect('/inspections');
    db.prepare(`UPDATE inspections SET status = ?, action_taken = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(req.body.status, ctx.nul(req.body.action_taken), r.id);
    logAudit({ user: req.session.user, module: 'Inspections & Incidents', action: 'Status Updated', record_ref: r.inspection_id, old_value: r.status, new_value: req.body.status });
    res.redirect('/inspections/' + r.id);
  }));
};
