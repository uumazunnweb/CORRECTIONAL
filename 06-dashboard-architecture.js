/* ============================================================================
   CUSTODIAL CENTRE MS — SECTION 6: ROLE-BASED DASHBOARDS
   ----------------------------------------------------------------------------
   Every role has its OWN dashboard (stats, quick actions, profile card,
   notifications for that role). ctl -> Executive Command Center (Section 4);
   dct, ict, reg, cco, cus, wro, med, rec, lcl, stf, inm -> defined below.
============================================================================ */

module.exports = function (app, ctx) {
  const { db, renderShell } = ctx;
  const RM = ctx.ROLE_META;

  function tableExists(name) {
    return !!db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name = ?`).get(name);
  }
  function safeCount(sql, params = []) {
    try { return db.prepare(sql).get(...params).n || 0; } catch (e) { return 0; }
  }
  const esc = escapeHtml;
  function statCard({ label, value, color = 'navy', href = '#' }) {
    return `<a href="${href}" style="display:block;background:#fff;border:1px solid var(--border);border-left:4px solid var(--${color});border-radius:12px;padding:16px;">
      <div style="font-size:24px;font-weight:800;">${value}</div>
      <div style="font-size:12px;color:var(--mute);margin-top:2px;">${label}</div>
    </a>`;
  }
  function quickAction(label, href, color = 'navy') {
    return `<a href="${href}" style="padding:10px 16px;border-radius:8px;color:#fff;font-size:12.5px;font-weight:600;background:var(--${color});display:inline-block;">${label}</a>`;
  }
  function recentActivityFor(userId, limit = 8) {
    const rows = db.prepare(`SELECT * FROM audit_logs WHERE user_id = ? ORDER BY id DESC LIMIT ?`).all(userId, limit);
    return rows.length
      ? rows.map(r => `<div style="padding:8px 0;border-bottom:1px solid var(--border);font-size:12.5px;">
          <b>${esc(r.action)}</b> <span style="color:var(--mute);">· ${esc(r.module)} — ${new Date(r.created_at).toLocaleString()}</span>
        </div>`).join('')
      : ctx.emptyState({ title: 'Babu ayyuka tukuna', message: 'Ayyukan da ka yi kwanan nan za su bayyana anan.' });
  }
  function myNotifications(groups, limit = 6) {
    if (!tableExists('notifications')) return ctx.emptyState({ title: 'Babu sanarwa', message: '' });
    const rows = db.prepare(`SELECT * FROM notifications ORDER BY id DESC LIMIT 40`).all()
      .filter(n => n.target_group === 'Everyone' || groups.includes(n.target_group)).slice(0, limit);
    return rows.length
      ? rows.map(n => `<div style="display:flex;gap:10px;padding:9px 0;border-bottom:1px solid var(--border);">
          <span class="badge ${n.priority === 'Urgent' || n.priority === 'Emergency' ? 'red' : n.priority === 'High' ? 'orange' : 'gray'}">${esc(n.priority)}</span>
          <div><div style="font-weight:600;font-size:13px;">${esc(n.subject)}</div><div style="font-size:11.5px;color:var(--mute);">${new Date(n.created_at).toLocaleDateString()}</div></div>
        </div>`).join('')
      : ctx.emptyState({ title: 'Babu sanarwa a gareka', message: 'Sanarwa da aka aiko maka za su bayyana anan.' });
  }

  const layoutStyle = `
    <style>
      .role-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:14px;margin-bottom:22px;}
      .role-qa{display:flex;flex-wrap:wrap;gap:10px;margin-bottom:22px;}
      .role-two-col{display:grid;grid-template-columns:1.3fr 1fr;gap:18px;}
      @media(max-width:900px){.role-two-col{grid-template-columns:1fr;}}
      .profile-strip{display:flex;flex-wrap:wrap;gap:8px 18px;background:#fff;border:1px solid var(--border);border-radius:12px;padding:14px 16px;margin-bottom:18px;font-size:12.5px;}
      .profile-strip b{color:var(--navy);}
    </style>`;

  // Role profile strip (registration number + the role-specific fields entered at registration)
  function profileStrip(u) {
    const meta = RM[u.role_key] || { name: u.role_key, fields: [] };
    const ex = ctx.parseExtra(u);
    const parts = [`<span>Reg. No.: <b>${esc(u.display_id || '—')}</b></span>`, `<span>Role: <b>${esc(meta.name)}</b></span>`];
    (meta.fields || []).forEach(([k, label]) => { if (ex[k]) parts.push(`<span>${esc(label.replace(/\s*\(.*\)/, ''))}: <b>${esc(ex[k])}</b></span>`); });
    return `<div class="profile-strip">${parts.join('')}</div>`;
  }

  const GROUPS = {
    dct: ['Management', 'Staff'], ict: ['Head of ICT', 'Staff'], reg: ['Registry', 'Staff'], cco: ['Custody & Security', 'Staff'], cus: ['Custody & Security', 'Staff'],
    wro: ['Welfare & Rehabilitation', 'Staff'], med: ['Medical', 'Staff'], rec: ['Records', 'Staff'], lcl: ['Legal', 'Staff'], stf: ['Staff'], inm: ['Inmates'],
  };

  // Shared renderer for the staff-type dashboards
  function renderRoleDash(req, res, { heading, stats, actions }) {
    const u = db.prepare(`SELECT * FROM users WHERE id = ?`).get(req.session.user.id) || req.session.user;
    const bodyHtml = `${layoutStyle}
      <h2>${esc(heading)}</h2>
      <p style="color:var(--mute);font-size:13px;margin-bottom:14px;">Barka da dawowa, ${esc(u.full_name || '')}.</p>
      ${profileStrip(u)}
      ${stats.length ? `<div class="role-stats">${stats.map(statCard).join('')}</div>` : ''}
      <div class="role-qa">${actions.map(a => quickAction(...a)).join('')}</div>
      <div class="role-two-col">
        <div class="card"><h3 style="font-size:14px;margin-bottom:10px;">Ayyukanka na Kwanan Nan</h3>${recentActivityFor(u.id)}</div>
        <div class="card"><h3 style="font-size:14px;margin-bottom:10px;">Sanarwa</h3>${myNotifications(GROUPS[u.role_key] || [])}</div>
      </div>`;
    res.send(renderShell({ title: 'Dashboard', activeMenu: 'Dashboard', user: req.session.user, bodyHtml }));
  }

  const C = {
    inCustody: () => safeCount(`SELECT COUNT(*) n FROM users WHERE role_key='inm' AND status='active'`),
    admitToday: () => safeCount(`SELECT COUNT(*) n FROM inmates WHERE date_admitted = date('now')`),
    awaiting: () => safeCount(`SELECT COUNT(*) n FROM inmates i JOIN users u ON u.id=i.user_id WHERE u.status='active' AND i.category='Awaiting Trial'`),
    convicted: () => safeCount(`SELECT COUNT(*) n FROM inmates i JOIN users u ON u.id=i.user_id WHERE u.status='active' AND i.category='Convicted'`),
    releasesDue: () => safeCount(`SELECT COUNT(*) n FROM inmates i JOIN users u ON u.id=i.user_id WHERE u.status='active' AND i.expected_release_date BETWEEN date('now') AND date('now','+30 days')`),
    staff: () => safeCount(`SELECT COUNT(*) n FROM users WHERE role_key!='inm'`),
    staffActive: () => safeCount(`SELECT COUNT(*) n FROM users WHERE role_key!='inm' AND status='active'`),
    cells: () => safeCount(`SELECT COUNT(*) n FROM cell_blocks`),
    vacant: () => safeCount(`SELECT COUNT(*) n FROM cell_blocks WHERE occupancy_status='Vacant'`),
    openInc: () => safeCount(`SELECT COUNT(*) n FROM inspections WHERE record_kind='incident' AND status!='Resolved'`),
    inspToday: () => safeCount(`SELECT COUNT(*) n FROM inspections WHERE record_kind='inspection' AND date(occurred_at)=date('now')`),
    insideNow: () => safeCount(`SELECT COUNT(*) n FROM visitors WHERE time_out IS NULL`),
    visitsToday: () => safeCount(`SELECT COUNT(*) n FROM visitors WHERE date(time_in)=date('now')`),
    docs: () => safeCount(`SELECT COUNT(*) n FROM documents`),
    caseFiles: () => safeCount(`SELECT COUNT(*) n FROM cases`),
    openCases: () => safeCount(`SELECT COUNT(*) n FROM cases WHERE status!='Closed'`),
    pendingTransfers: () => safeCount(`SELECT COUNT(*) n FROM transfers WHERE status IN ('Pending','Approved')`),
    ongoingProg: () => safeCount(`SELECT COUNT(*) n FROM programmes WHERE status IN ('Planned','Ongoing')`),
    enrolled: () => safeCount(`SELECT COUNT(*) n FROM programme_enrolments WHERE status='Enrolled'`),
    welfareHeld: () => safeCount(`SELECT COALESCE(SUM(CASE WHEN txn_type='Deposit' THEN amount ELSE -amount END),0) n FROM welfare_transactions`),
    assets: () => safeCount(`SELECT COUNT(*) n FROM assets`),
    assetsBad: () => safeCount(`SELECT COUNT(*) n FROM assets WHERE condition_status IN ('Poor','Under Repair')`),
  };
  const v = (k) => C[k]();
  const dash = (heading, stats, actions) => (req, res) => renderRoleDash(req, res, { heading, stats: stats.map(([label, key, color, href]) => ({ label, value: typeof key === 'function' ? key() : v(key), color, href })), actions });

  const DASHBOARDS = {
    dct: dash('Deputy Controller Dashboard', [['Inmates in Custody', 'inCustody', 'navy', '/inmates'], ['Admissions Today', 'admitToday', 'green', '/inmates'], ['Releases Due (30 days)', 'releasesDue', 'orange', '/releases'], ['Open Incidents', 'openInc', 'red', '/inspections'], ['Pending Transfers', 'pendingTransfers', 'purple', '/transfers'], ['Staff', 'staff', 'teal', '/staff']],
      [['➕ Register Inmate', '/inmates/new', 'navy'], ['🔁 Transfers', '/transfers', 'purple'], ['🔓 Release', '/releases', 'green'], ['⚖️ Case & Sentence', '/cases', 'brown'], ['📊 Reports', '/reports', 'orange']]),
    ict: dash('Head of ICT Dashboard', [['Staff Accounts', 'staff', 'navy', '/staff'], ['Active Staff', 'staffActive', 'green', '/staff'], ['Documents', 'docs', 'teal', '/documents']],
      [['👥 Staff', '/staff', 'navy'], ['🧾 Audit Logs', '/audit-logs', 'purple'], ['💾 Backup', '/backup', 'brown'], ['🔐 Access Control', '/access-control', 'teal'], ['⚙️ Settings', '/settings', 'orange'], ['📊 Reports', '/reports', 'green']]),
    reg: dash('Registry / Admin Dashboard', [['Inmates in Custody', 'inCustody', 'navy', '/inmates'], ['Admissions Today', 'admitToday', 'green', '/inmates'], ['Cells', 'cells', 'brown', '/blocks'], ['Case Documents', 'docs', 'teal', '/documents']],
      [['➕ Register Inmate', '/inmates/new', 'navy'], ['🏢 Cell Blocks', '/blocks', 'brown'], ['📄 Upload Document', '/documents/new', 'orange'], ['👥 Staff List', '/staff', 'teal'], ['📊 Reports', '/reports', 'purple']]),
    cco: dash('Chief Custodial Officer Dashboard', [['Inmates in Custody', 'inCustody', 'navy', '/inmates'], ['Open Incidents', 'openInc', 'red', '/inspections'], ['Inspections Today', 'inspToday', 'green', '/inspections'], ['Visitors Inside', 'insideNow', 'orange', '/visitors'], ['Pending Transfers', 'pendingTransfers', 'purple', '/transfers'], ['Vacant Cells', 'vacant', 'brown', '/blocks']],
      [['⚠️ Report Incident', '/inspections/new?kind=incident', 'red'], ['🔍 New Inspection', '/inspections/new?kind=inspection', 'navy'], ['🔁 New Transfer', '/transfers/new', 'purple'], ['🚪 Visitors', '/visitors', 'orange'], ['🏢 Cell Blocks', '/blocks', 'brown'], ['📊 Reports', '/reports', 'teal']]),
    cus: dash('Custodial Officer Dashboard', [['Inmates in Custody', 'inCustody', 'navy', '/inmates'], ['Open Incidents', 'openInc', 'red', '/inspections'], ['Inspections Today', 'inspToday', 'green', '/inspections'], ['Visitors Inside', 'insideNow', 'orange', '/visitors'], ['Assets Needing Repair', 'assetsBad', 'brown', '/assets']],
      [['⚠️ Report Incident', '/inspections/new?kind=incident', 'red'], ['🔍 New Inspection', '/inspections/new?kind=inspection', 'navy'], ['🚪 Sign In Visitor', '/visitors/new', 'orange'], ['🧰 Assets', '/assets', 'brown'], ['🏢 Cell Blocks', '/blocks', 'teal']]),
    wro: dash('Welfare & Rehabilitation Dashboard', [['Inmates in Custody', 'inCustody', 'navy', '/inmates'], ['Programmes Active / Planned', 'ongoingProg', 'green', '/programmes'], ['Inmates Enrolled', 'enrolled', 'purple', '/programmes'], ['Visits Today', 'visitsToday', 'orange', '/visitors'], ['Held in Trust (₦)', () => Number(C.welfareHeld()).toLocaleString(), 'teal', '/welfare']],
      [['🎓 New Programme', '/programmes/new', 'green'], ['💰 Deposit / Spending', '/welfare/new', 'orange'], ['🚪 Visitors', '/visitors', 'navy'], ['🧑‍💼 Inmates', '/inmates', 'teal']]),
    med: dash('Medical Officer Dashboard', [['Inmates in Custody', 'inCustody', 'navy', '/inmates'], ['Cells', 'cells', 'brown', '/blocks'], ['Case Documents', 'docs', 'teal', '/documents']],
      [['🧑‍💼 Inmates (basic view)', '/inmates', 'navy'], ['🏢 Cell Blocks', '/blocks', 'brown'], ['📄 Documents', '/documents', 'orange']]),
    rec: dash('Records Officer Dashboard', [['Inmates in Custody', 'inCustody', 'navy', '/inmates'], ['Case Files', 'caseFiles', 'purple', '/cases'], ['Open Cases', 'openCases', 'orange', '/cases'], ['Case Documents', 'docs', 'teal', '/documents']],
      [['⚖️ New Case File', '/cases/new', 'purple'], ['➕ Register Inmate', '/inmates/new', 'navy'], ['📄 Upload Document', '/documents/new', 'orange'], ['📊 Reports', '/reports', 'green']]),
    lcl: dash('Legal & Court Liaison Dashboard', [['Awaiting Trial', 'awaiting', 'orange', '/inmates?category=Awaiting+Trial'], ['Convicted', 'convicted', 'navy', '/inmates?category=Convicted'], ['Open Cases', 'openCases', 'purple', '/cases'], ['Pending Transfers', 'pendingTransfers', 'brown', '/transfers']],
      [['⚖️ Case & Sentence', '/cases', 'purple'], ['🔁 Transfers (court trips)', '/transfers', 'brown'], ['📄 Documents', '/documents', 'orange'], ['🧑‍💼 Inmates', '/inmates', 'navy']]),
    stf: (req, res) => {
      const feats = db.prepare(`SELECT feature_key FROM staff_permissions WHERE user_id = ? AND granted = 1`).all(req.session.user.id).map(f => f.feature_key);
      const LINKS = { inmates: ['🧑‍💼 Inmates', '/inmates'], blocks: ['🏢 Cell Blocks', '/blocks'], welfare: ['💰 Welfare', '/welfare'], inspections: ['🔍 Inspections', '/inspections'], assets: ['🧰 Assets', '/assets'], visitors: ['🚪 Visitors', '/visitors'], programmes: ['🎓 Programmes', '/programmes'], documents: ['📄 Documents', '/documents'], reports: ['📊 Reports', '/reports'] };
      renderRoleDash(req, res, { heading: 'Staff Dashboard', stats: [], actions: feats.filter(f => LINKS[f]).map(f => [LINKS[f][0], LINKS[f][1], 'navy']) });
    },
  };

  // INMATE — no login by default; if an account is ever enabled it sees only its own basic record
  function renderInmateDashboard(req, res) {
    const u = db.prepare(`SELECT * FROM users WHERE id = ?`).get(req.session.user.id) || req.session.user;
    const bodyHtml = `${layoutStyle}<h2>My Record</h2><p style="color:var(--mute);font-size:13px;margin-bottom:14px;">${esc(u.full_name || '')} — <b>${esc(u.display_id)}</b></p>
      <div class="card"><h3 style="font-size:14px;margin-bottom:10px;">Notifications</h3>${myNotifications(['Inmates'])}</div>`;
    res.send(renderShell({ title: 'My Dashboard', activeMenu: 'Dashboard', user: req.session.user, bodyHtml }));
  }

  ctx.renderDashboard = function (req, res) {
    const role = req.session.user.role_key;
    if (role === 'ctl') return ctx.renderControllerDashboard(req, res);
    if (role === 'inm') return renderInmateDashboard(req, res);
    const d = DASHBOARDS[role];
    if (d) return d(req, res);
    return DASHBOARDS.stf(req, res);
  };
};

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, s => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[s]));
}
