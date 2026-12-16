/* ============================================================================
   CUSTODIAL CENTRE MS — SECTION 17: REPORTS & ANALYTICS
   Counts and trends only. No confidential case details (offence, court,
   sentence, release dates) appear in any report or export.
     GET /reports   GET /reports/export.json
============================================================================ */
module.exports = function (app, ctx) {
  const { db, renderShell } = ctx; const { esc } = ctx; const c = ctx.BRAND.colors;
  const rows = (sql) => { try { return db.prepare(sql).all(); } catch (e) { return []; } };
  const one = (sql) => { try { return db.prepare(sql).get(); } catch (e) { return null; } };
  const barRow = (label, value, max, color) => `<div style="margin-bottom:10px;"><div style="display:flex;justify-content:space-between;font-size:12.5px;margin-bottom:4px;"><span>${esc(label)}</span><b>${value}</b></div><div style="height:10px;background:var(--bg);border-radius:6px;"><div style="height:10px;width:${max ? Math.round(value / max * 100) : 0}%;background:${color};border-radius:6px;"></div></div></div>`;
  const section = (title, body) => `<div class="card"><h3 style="font-size:14px;margin-bottom:14px;">${title}</h3>${body}</div>`;
  const bars = (list, color) => { const m = Math.max(1, ...list.map(r => r.n)); return list.length ? list.map(r => barRow(r.label, r.n, m, color)).join('') : '<p style="color:var(--mute);font-size:13px;">No data yet.</p>'; };
  const ROLES = ['ctl', 'dct', 'ict', 'reg', 'cco', 'rec', 'stf'];

  app.get('/reports', ctx.requireAuth, ctx.requireModule('reports'), ctx.requireRole(...ROLES), ctx.requireStaffFeature('reports'), (req, res) => {
    const byCat = rows(`SELECT i.category label, COUNT(*) n FROM inmates i JOIN users u ON u.id=i.user_id WHERE u.status='active' GROUP BY i.category`);
    const admits = rows(`SELECT strftime('%Y-%m', date_admitted) label, COUNT(*) n FROM inmates WHERE date_admitted >= date('now','-6 months') GROUP BY label ORDER BY label`);
    const occ = rows(`SELECT block_type label, SUM(capacity) cap FROM cell_blocks GROUP BY block_type`).map(r => { const used = (one(`SELECT COUNT(*) n FROM inmates i JOIN users u ON u.id=i.user_id JOIN cell_blocks b ON b.id=i.cell_id WHERE u.status='active' AND b.block_type='${String(r.label).replace(/'/g, '')}'`) || { n: 0 }).n; return { label: `${r.label} (${used}/${r.cap})`, n: r.cap ? Math.round(used / r.cap * 100) : 0 }; });
    const inc = rows(`SELECT COALESCE(category,'Other') label, COUNT(*) n FROM inspections WHERE record_kind='incident' GROUP BY category ORDER BY n DESC`);
    const incStat = rows(`SELECT status label, COUNT(*) n FROM inspections WHERE record_kind='incident' GROUP BY status`);
    const visits = rows(`SELECT date(time_in) label, COUNT(*) n FROM visitors WHERE time_in >= date('now','-14 days') GROUP BY label ORDER BY label`);
    const prog = rows(`SELECT p.name label, COUNT(e.id) n FROM programmes p LEFT JOIN programme_enrolments e ON e.programme_id=p.id AND e.status='Enrolled' GROUP BY p.id ORDER BY n DESC LIMIT 8`);
    const assetCond = rows(`SELECT condition_status label, COUNT(*) n FROM assets GROUP BY condition_status`);
    const totals = one(`SELECT (SELECT COUNT(*) FROM users WHERE role_key='inm' AND status='active') inmates, (SELECT COUNT(*) FROM users WHERE role_key!='inm') staff, (SELECT COUNT(*) FROM cell_blocks) cells, (SELECT COALESCE(SUM(capacity),0) FROM cell_blocks) cap`) || {};
    res.send(renderShell({ title: 'Reports & Analytics', activeMenu: ctx.t('reports'), user: req.session.user, bodyHtml: `
      <style>.rg{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:16px;margin-top:16px;}</style>
      <div style="display:flex;justify-content:space-between;align-items:center;"><h2>📊 Reports &amp; Analytics</h2>${['ctl', 'ict'].includes(req.session.user.role_key) ? '<a class="btn" href="/reports/export.json">⬇️ Export summary (JSON)</a>' : ''}</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:14px;margin-top:14px;">
        ${[['Inmates in custody', totals.inmates, 'navy'], ['Staff', totals.staff, 'teal'], ['Cells', totals.cells, 'brown'], ['Total capacity', totals.cap, 'orange']].map(([l, v, k]) => `<div class="card" style="border-left:4px solid var(--${k});"><div style="font-size:22px;font-weight:800;">${v || 0}</div><div style="font-size:12px;color:var(--mute);">${l}</div></div>`).join('')}</div>
      <div class="rg">
        ${section('Inmates by category', bars(byCat, c.navy))}
        ${section('Admissions — last 6 months', bars(admits, c.green))}
        ${section('Occupancy by block type (%)', bars(occ, c.brown))}
        ${section('Incidents by type', bars(inc, c.red))}
        ${section('Incident status', bars(incStat, c.orange))}
        ${section('Visitors — last 14 days', bars(visits, c.teal))}
        ${section('Programme enrolment', bars(prog, c.purple))}
        ${section('Assets by condition', bars(assetCond, c.brown))}
      </div>` }));
  });

  app.get('/reports/export.json', ctx.requireAuth, ctx.requireModule('reports'), ctx.requireRole('ctl', 'ict'), (req, res) => {
    const n = (sql) => (one(sql) || { n: 0 }).n;
    ctx.logAudit({ user: req.session.user, module: 'Reports', action: 'Summary exported', ip: req.ip });
    res.json({ generated_at: new Date().toISOString(), org_code: ctx.getOrgCode(), inmates_in_custody: n(`SELECT COUNT(*) n FROM users WHERE role_key='inm' AND status='active'`), staff: n(`SELECT COUNT(*) n FROM users WHERE role_key!='inm'`), cells: n('SELECT COUNT(*) n FROM cell_blocks'), open_incidents: n(`SELECT COUNT(*) n FROM inspections WHERE record_kind='incident' AND status!='Resolved'`), visitors_today: n(`SELECT COUNT(*) n FROM visitors WHERE date(time_in)=date('now')`) });
  });
};
