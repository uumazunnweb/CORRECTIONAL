/* ============================================================================
   CUSTODY — SECTION 4: GENERAL MANAGER (Controller) OFFICE & EXECUTIVE ADMINISTRATION
   ----------------------------------------------------------------------------
   Frontend + Backend combined. Supplies ctx.renderDashboard(req,res) which
   Section 3's /dashboard route delegates to — this is where the real
   Executive Command Center is built.

   Provides:
     - Executive Dashboard (stats, quick actions, timeline, notifications,
       system monitoring, EDC shortcut) — for the Controller role
     - A simple dashboard fallback for every other role until Section 6
       builds full per-role dashboards
     - GET/POST /controller/notifications/compose  (quick official notification tool)
     - GET  /search   (Global Search — searches inmates/staff by name, ID,
       phone, email; opens results in a right-side Quick View style panel)
============================================================================ */

module.exports = function (app, ctx) {
  const { db, BRAND, renderShell, logAudit } = ctx;
  const c = BRAND.colors;

  // -------------------------------------------------------------------------
  // 4.1 SCHEMA — minimal notifications table (Section 16 will extend this)
  // -------------------------------------------------------------------------
  db.exec(`
    CREATE TABLE IF NOT EXISTS notifications (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      notif_id     TEXT UNIQUE,
      subject      TEXT NOT NULL,
      message      TEXT NOT NULL,
      priority     TEXT DEFAULT 'Normal',
      target_group TEXT DEFAULT 'Everyone',
      sent_by      TEXT,
      status       TEXT DEFAULT 'Sent',
      created_at   TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // -------------------------------------------------------------------------
  // 4.2 HELPERS — safe counters (return 0 gracefully if a table from a later
  // section does not exist yet, so the dashboard never crashes mid-build)
  // -------------------------------------------------------------------------
  function tableExists(name) {
    return !!db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name = ?`).get(name);
  }
  function safeCount(sql, params = []) {
    try { return db.prepare(sql).get(...params).n; } catch (e) { return 0; }
  }

  function statCard({ label, value, color = 'navy', href = '#' }) {
    return `
      <a href="${href}" class="stat-card" style="border-left:4px solid var(--${color});">
        <div class="stat-value">${value}</div>
        <div class="stat-label">${label}</div>
      </a>`;
  }

  function quickAction(label, href, color = 'navy') {
    return `<a href="${href}" class="qa-btn" style="background:var(--${color});">${label}</a>`;
  }

  // -------------------------------------------------------------------------
  // 4.3 EXECUTIVE DASHBOARD (Controller) — registered into ctx so Section 3's
  // /dashboard route renders this automatically.
  // -------------------------------------------------------------------------
  ctx.renderControllerDashboard = function (req, res) {
    const user = req.session.user;
    // ---- Stats (real where tables exist, 0 placeholder otherwise) --------
    const inCustody     = safeCount(`SELECT COUNT(*) n FROM users WHERE role_key = 'inm' AND status = 'active'`);
    const admitToday    = tableExists('inmates') ? safeCount(`SELECT COUNT(*) n FROM inmates WHERE date_admitted = date('now')`) : 0;
    const releasesDue   = tableExists('inmates') ? safeCount(`SELECT COUNT(*) n FROM inmates i JOIN users u ON u.id = i.user_id WHERE u.status = 'active' AND i.expected_release_date IS NOT NULL AND i.expected_release_date BETWEEN date('now') AND date('now','+30 days')`) : 0;
    const openIncidents = tableExists('inspections') ? safeCount(`SELECT COUNT(*) n FROM inspections WHERE record_kind = 'incident' AND status != 'Resolved'`) : 0;
    const cellCap       = tableExists('cell_blocks') ? safeCount(`SELECT COALESCE(SUM(capacity),0) n FROM cell_blocks WHERE occupancy_status != 'Under Maintenance'`) : 0;
    const totalStaff    = safeCount(`SELECT COUNT(*) n FROM users WHERE role_key != 'inm'`);
    const totalDocs     = tableExists('documents') ? safeCount(`SELECT COUNT(*) n FROM documents`) : 0;
    const unreadNotifs  = safeCount(`SELECT COUNT(*) n FROM notifications`);

    // ---- Executive Timeline (real — pulled straight from audit_logs) -----
    const timelineRows = db.prepare(`SELECT * FROM audit_logs ORDER BY id DESC LIMIT 12`).all();
    const timelineHtml = timelineRows.length
      ? timelineRows.map(r => `
        <div class="tl-row">
          <div class="tl-dot"></div>
          <div>
            <div class="tl-title">${ctx.qvTrigger ? ctx.qvTrigger('audit', r.id, r.action) : escapeHtml(r.action)} <span class="tl-mod">· ${escapeHtml(r.module)}</span></div>
            <div class="tl-meta">${escapeHtml(r.user_name || 'system')} — ${new Date(r.created_at).toLocaleString()}</div>
          </div>
        </div>`).join('')
      : ctx.emptyState({ title: 'Babu ayyuka tukuna', message: 'Ayyukan da suka faru za su bayyana anan.' });

    // ---- Notifications widget (real, minimal) -----------------------------
    const notifRows = db.prepare(`SELECT * FROM notifications ORDER BY id DESC LIMIT 6`).all();
    const notifHtml = notifRows.length
      ? notifRows.map(n => `
        <div class="notif-row">
          <span class="badge ${n.priority === 'Urgent' || n.priority === 'Emergency' ? 'red' : n.priority === 'High' ? 'orange' : 'gray'}">${escapeHtml(n.priority)}</span>
          <div style="flex:1;">
            <div style="font-weight:600;font-size:13px;">${escapeHtml(n.subject)}</div>
            <div style="font-size:12px;color:var(--mute);">${escapeHtml(n.target_group)} — ${new Date(n.created_at).toLocaleDateString()}</div>
          </div>
        </div>`).join('')
      : ctx.emptyState({ title: 'Babu sanarwa tukuna', message: 'Tura sanarwa ta farko ta amfani da button ɗin sama.', actionLabel: 'Compose Notification', actionHref: '/controller/notifications/compose' });

    // ---- System monitoring (real process/db stats) ------------------------
    let dbHealthy = true;
    try { db.prepare('SELECT 1').get(); } catch (e) { dbHealthy = false; }
    const mem = process.memoryUsage();
    const uptimeMins = Math.floor(process.uptime() / 60);

    const bodyHtml = `
      <style>
        .stats-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:14px;margin-bottom:22px;}
        .stat-card{background:#fff;border:1px solid var(--border);border-radius:12px;padding:16px;display:block;}
        .stat-value{font-size:24px;font-weight:800;color:var(--text);}
        .stat-label{font-size:12px;color:var(--mute);margin-top:2px;}
        .qa-grid{display:flex;flex-wrap:wrap;gap:10px;margin-bottom:22px;}
        .qa-btn{padding:10px 16px;border-radius:8px;color:#fff;font-size:12.5px;font-weight:600;}
        .two-col{display:grid;grid-template-columns:1.4fr 1fr;gap:18px;}
        @media(max-width:900px){.two-col{grid-template-columns:1fr;}}
        .tl-row{display:flex;gap:10px;padding:10px 0;border-bottom:1px solid var(--border);}
        .tl-row:last-child{border-bottom:none;}
        .tl-dot{width:8px;height:8px;border-radius:50%;background:var(--orange);margin-top:6px;flex-shrink:0;}
        .tl-title{font-size:13px;font-weight:600;}
        .tl-mod{font-weight:400;color:var(--mute);}
        .tl-meta{font-size:11.5px;color:var(--mute);}
        .notif-row{display:flex;gap:10px;align-items:flex-start;padding:9px 0;border-bottom:1px solid var(--border);}
        .notif-row:last-child{border-bottom:none;}
        .section-title{font-size:14px;font-weight:700;margin-bottom:12px;}
        .mon-row{display:flex;justify-content:space-between;font-size:12.5px;padding:6px 0;border-bottom:1px dashed var(--border);}
        .edc-card{background:linear-gradient(135deg, var(--navy), var(--navy-dark));color:#fff;border-radius:12px;padding:18px;margin-top:16px;}
        .edc-card a{color:#fff;font-weight:700;font-size:13px;display:inline-block;margin-top:10px;background:var(--orange);padding:8px 16px;border-radius:8px;}
      </style>

      <h2 style="margin-bottom:4px;">Executive Command Center</h2>
      <p style="color:var(--mute);font-size:13px;margin-bottom:20px;">Barka da dawowa, ${user.full_name}. Ga taƙaitaccen bayanin cibiyar yau.</p>

      <div class="stats-grid">
        ${statCard({ label: 'Inmates in Custody', value: inCustody, color: 'navy', href: '/inmates' })}
        ${statCard({ label: 'Admissions Today', value: admitToday, color: 'green', href: '/inmates' })}
        ${statCard({ label: 'Releases Due (30 days)', value: releasesDue, color: 'orange', href: '/inmates' })}
        ${statCard({ label: 'Open Incidents', value: openIncidents, color: 'red', href: '/inspections' })}
        ${statCard({ label: 'Block Occupancy', value: `${inCustody} / ${cellCap}`, color: 'brown', href: '/blocks' })}
        ${statCard({ label: 'Staff', value: totalStaff, color: 'teal', href: '/staff' })}
        ${statCard({ label: 'Case Documents', value: totalDocs, color: 'purple', href: '/documents' })}
        ${statCard({ label: 'Notifications', value: unreadNotifs, color: 'orange', href: '/notifications' })}
      </div>

      <div class="section-title">Quick Actions</div>
      <div class="qa-grid">
        ${quickAction('➕ Register Inmate', '/inmates/new', 'navy')}
        ${quickAction('➕ Register Staff', '/staff/new', 'teal')}
        ${quickAction('🏢 Register Cell', '/blocks/new', 'brown')}
        ${quickAction('🔁 New Transfer', '/transfers/new', 'purple')}
        ${quickAction('📄 Upload Case Document', '/documents/new', 'orange')}
        ${quickAction('📊 Reports', '/reports', 'purple')}
        ${quickAction('📢 Send Notification', '/controller/notifications/compose', 'orange')}
        ${quickAction('🛡️ Enterprise Data Center', '/edc', 'navy')}
        ${quickAction('💾 Backup System', '/backup', 'brown')}
      </div>

      <div class="two-col">
        <div class="card">
          <div class="section-title">Executive Timeline</div>
          ${timelineHtml}
        </div>

        <div>
          <div class="card" style="margin-bottom:16px;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
              <div class="section-title" style="margin:0;">Notifications</div>
              <a href="/controller/notifications/compose" class="btn orange" style="font-size:11.5px;padding:6px 10px;">+ New</a>
            </div>
            ${notifHtml}
          </div>

          <div class="card">
            <div class="section-title">System Monitoring</div>
            <div class="mon-row"><span>Database</span><span class="badge ${dbHealthy ? 'green' : 'red'}">${dbHealthy ? 'Connected' : 'Error'}</span></div>
            <div class="mon-row"><span>Server Uptime</span><span>${uptimeMins} min</span></div>
            <div class="mon-row"><span>Memory Usage</span><span>${(mem.rss / 1024 / 1024).toFixed(1)} MB</span></div>
            <div class="mon-row"><span>Organisation Code</span><span>${ctx.getOrgCode()}</span></div>
          </div>

          <div class="edc-card">
            <div style="font-weight:700;font-size:14px;">🛡️ Enterprise Data Center</div>
            <div style="font-size:12px;opacity:.85;margin-top:4px;">Kariya ta biyu (secondary password) ana bukata.</div>
            <a href="/edc">Buɗe EDC →</a>
          </div>
        </div>
      </div>
    `;

    res.send(renderShell({ title: 'Executive Dashboard', activeMenu: 'Dashboard', user, bodyHtml }));
  };

  // Default dispatcher (used until Section 6 registers the full role-based
  // dispatcher). Section 6 will overwrite ctx.renderDashboard, calling back
  // into ctx.renderControllerDashboard for the 'ctl' role.
  ctx.renderDashboard = function (req, res) {
    if (req.session.user.role_key === 'ctl') return ctx.renderControllerDashboard(req, res);
    res.send(renderShell({
      title: 'Dashboard', activeMenu: 'Dashboard', user: req.session.user,
      bodyHtml: `<div class="card"><h3>Barka da zuwa, ${req.session.user.full_name || req.session.user.email}!</h3>
        <p style="color:var(--mute);margin-top:8px;font-size:13px;">Dashboard na musamman don rawarka (<b>${req.session.user.role_key}</b>) za a gina shi a Section 6.</p></div>`,
    }));
  };

  // -------------------------------------------------------------------------
  // 4.4 COMPOSE NOTIFICATION (quick executive tool — full targeting engine
  // with individual-recipient search arrives in Section 16)
  // -------------------------------------------------------------------------
  app.get('/controller/notifications/compose', ctx.requireAuth, ctx.requireRole('ctl'), (req, res) => {
    res.send(renderShell({
      title: 'Compose Notification', activeMenu: 'Dashboard', user: req.session.user,
      bodyHtml: `
        <div class="card" style="max-width:560px;">
          <h3 style="margin-bottom:14px;">📢 Compose Official Notification</h3>
          <form method="POST" action="/controller/notifications/compose">
            <div style="margin-bottom:12px;"><label style="font-size:12.5px;font-weight:600;display:block;margin-bottom:6px;">Subject</label>
              <input type="text" name="subject" required style="width:100%;padding:9px;border:1px solid var(--border);border-radius:8px;" /></div>
            <div style="margin-bottom:12px;"><label style="font-size:12.5px;font-weight:600;display:block;margin-bottom:6px;">Message</label>
              <textarea name="message" rows="4" required style="width:100%;padding:9px;border:1px solid var(--border);border-radius:8px;"></textarea></div>
            <div style="display:flex;gap:12px;margin-bottom:16px;">
              <div style="flex:1;"><label style="font-size:12.5px;font-weight:600;display:block;margin-bottom:6px;">Priority</label>
                <select name="priority" style="width:100%;padding:9px;border:1px solid var(--border);border-radius:8px;">
                  <option>Low</option><option selected>Normal</option><option>High</option><option>Urgent</option><option>Emergency</option>
                </select></div>
              <div style="flex:1;"><label style="font-size:12.5px;font-weight:600;display:block;margin-bottom:6px;">Target Group</label>
                <select name="target_group" style="width:100%;padding:9px;border:1px solid var(--border);border-radius:8px;">
                  ${['Everyone','Inmates','Management','Registry','Custody & Security','Welfare & Rehabilitation','Medical','Records','Legal','Head of ICT','Staff'].map(g => `<option>${g}</option>`).join('')}
                </select></div>
            </div>
            <button class="btn orange" type="submit">Aika Sanarwa</button>
            <a href="/dashboard" class="btn" style="background:var(--border);color:var(--text);margin-left:8px;">Soke</a>
          </form>
        </div>`,
    }));
  });

  app.post('/controller/notifications/compose', ctx.requireAuth, ctx.requireRole('ctl'), (req, res) => {
    const { subject, message, priority, target_group } = req.body;
    const notifId = 'NOT-' + Date.now();
    db.prepare(`
      INSERT INTO notifications (notif_id, subject, message, priority, target_group, sent_by, status)
      VALUES (?, ?, ?, ?, ?, ?, 'Sent')
    `).run(notifId, subject, message, priority, target_group, req.session.user.full_name);
    logAudit({ user: req.session.user, module: 'Notifications', action: 'Notification Broadcast', record_ref: notifId, new_value: { subject, target_group, priority } });
    res.redirect('/dashboard');
  });

  // -------------------------------------------------------------------------
  // 4.5 GLOBAL SEARCH — searches inmates & staff; will
  // automatically extend to other records once those sections add
  // their tables (pattern: check tableExists before querying).
  // -------------------------------------------------------------------------
  app.get('/search', ctx.requireAuth, (req, res) => {
    const q = (req.query.q || '').trim();
    let results = [];
    if (q) {
      const u0 = req.session.user;
      const canInm = ctx.canAccessModule(u0, 'inmates');
      const canStaff = ctx.canAccessModule(u0, 'staff');
      results = db.prepare(`
        SELECT id, display_id, full_name, email, phone, role_key, status
        FROM users
        WHERE (display_id LIKE ? OR full_name LIKE ? OR email LIKE ? OR phone LIKE ?)
          AND ((role_key = 'inm' AND ?) OR (role_key != 'inm' AND ?))
        LIMIT 25
      `).all(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, canInm ? 1 : 0, canStaff ? 1 : 0);
    }

    const rowsHtml = results.length
      ? results.map(r => `
        <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 0;border-bottom:1px solid var(--border);">
          <div>
            <div style="font-weight:600;font-size:13.5px;">${escapeHtml(r.full_name || r.email)}</div>
            <div style="font-size:12px;color:var(--mute);">${escapeHtml(r.display_id || '—')} · ${escapeHtml(r.role_key)} · ${escapeHtml(r.phone || r.email || '')}</div>
          </div>
          ${ctx.statusBadge(r.status)}
        </div>`).join('')
      : (q ? ctx.emptyState({ title: 'Babu sakamako', message: `Ba a sami wani abu da ya dace da "${q}" ba.` }) : ctx.emptyState({ title: 'Bincike na Duniya (Global Search)', message: 'Shigar da suna, ID, phone, ko email a sama.' }));

    res.send(renderShell({
      title: 'Search', activeMenu: '', user: req.session.user,
      bodyHtml: `
        <div class="card" style="max-width:640px;">
          <form method="GET" action="/search" style="margin-bottom:16px;">
            <input type="text" name="q" value="${escapeHtml(q)}" placeholder="Search by name, ID, phone, email..." autofocus
              style="width:100%;padding:11px 14px;border:1px solid var(--border);border-radius:8px;font-size:14px;" />
          </form>
          ${rowsHtml}
        </div>`,
    }));
  });
};

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, s => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[s]));
}
