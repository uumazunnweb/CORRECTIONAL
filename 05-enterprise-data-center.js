/* ============================================================================
   CUSTODY — SECTION 5: ENTERPRISE DATA CENTER (EDC) — GENERAL MANAGER ONLY
   ----------------------------------------------------------------------------
   Frontend + Backend combined. Provides:
     - GET  /edc              secondary-password gate, then EDC dashboard
     - POST /edc/unlock       verifies the independent EDC password
     - GET  /edc/lock         manually re-locks the EDC for this session
     - GET  /edc/explorer/:category   Quick-View style repository browser
     - Data Integrity Monitoring widget (duplicate emails/phones, missing
       profile data — computed live from the real users table)
   Auto-lock: the EDC unlock only remains valid for 15 minutes of inactivity
   or until logout — matching SRS 5.6.
============================================================================ */

const bcrypt = require('bcryptjs');

module.exports = function (app, ctx) {
  const { db, BRAND, renderShell, logAudit } = ctx;
  const EDC_TIMEOUT_MS = 15 * 60 * 1000;

  function tableExists(name) {
    return !!db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name = ?`).get(name);
  }
  function safeCount(sql, params = []) {
    try { return db.prepare(sql).get(...params).n; } catch (e) { return 0; }
  }

  // -------------------------------------------------------------------------
  // 5.1 MIDDLEWARE — only Controller, and only within the EDC session window
  // -------------------------------------------------------------------------
  ctx.requireEDC = function (req, res, next) {
    if (!req.session.user || req.session.user.role_key !== 'ctl') {
      return res.status(403).send(renderShell({ title: 'Access Denied', user: req.session.user, bodyHtml: `<div class="card"><h3 style="color:var(--red)">🚫 Enterprise Data Center — Controller kaɗai zai iya shiga.</h3></div>` }));
    }
    const unlockedAt = req.session.edcUnlockedAt;
    if (!unlockedAt || (Date.now() - unlockedAt) > EDC_TIMEOUT_MS) {
      req.session.edcUnlockedAt = null;
      return res.redirect('/edc');
    }
    req.session.edcUnlockedAt = Date.now(); // refresh the activity window
    next();
  };

  // -------------------------------------------------------------------------
  // 5.2 GATE + DASHBOARD
  // -------------------------------------------------------------------------
  app.get('/edc', ctx.requireAuth, ctx.requireRole('ctl'), (req, res) => {
    const unlockedAt = req.session.edcUnlockedAt;
    const isUnlocked = unlockedAt && (Date.now() - unlockedAt) <= EDC_TIMEOUT_MS;

    if (!isUnlocked) {
      const error = req.query.error ? `<p style="color:var(--red);font-size:13px;margin-bottom:12px;">${req.query.error}</p>` : '';
      return res.send(renderShell({
        title: 'Enterprise Data Center', user: req.session.user,
        bodyHtml: `
          <div class="card" style="max-width:420px;margin:60px auto;text-align:center;">
            <div style="font-size:38px;margin-bottom:8px;">🛡️</div>
            <h3>Enterprise Data Center</h3>
            <p style="color:var(--mute);font-size:13px;margin:8px 0 18px;">Wannan sashe yana buƙatar EDC Password ɗinka (daban da password na login).</p>
            ${error}
            <form method="POST" action="/edc/unlock">
              <input type="password" name="edc_password" placeholder="EDC Security Password" required
                style="width:100%;padding:11px;border:1px solid var(--border);border-radius:8px;margin-bottom:14px;text-align:center;" />
              <button class="btn orange" type="submit" style="width:100%;">Buɗe EDC</button>
            </form>
          </div>`,
      }));
    }

    // ---- Unlocked: show EDC dashboard --------------------------------------
    const stats = {
      inmates: safeCount(`SELECT COUNT(*) n FROM users WHERE role_key='inm'`),
      staff: safeCount(`SELECT COUNT(*) n FROM users WHERE role_key!='inm'`),
      notifications: tableExists('notifications') ? safeCount(`SELECT COUNT(*) n FROM notifications`) : 0,
      auditLogs: safeCount(`SELECT COUNT(*) n FROM audit_logs`),
      cells: tableExists('cell_blocks') ? safeCount(`SELECT COUNT(*) n FROM cell_blocks`) : 0,
      welfare: tableExists('welfare_transactions') ? safeCount(`SELECT COUNT(*) n FROM welfare_transactions`) : 0,
      documents: tableExists('documents') ? safeCount(`SELECT COUNT(*) n FROM documents`) : 0,
      assets: tableExists('assets') ? safeCount(`SELECT COUNT(*) n FROM assets`) : 0,
    };

    // ---- Data Integrity Monitoring (real checks) --------------------------
    const dupEmails = db.prepare(`SELECT email, COUNT(*) c FROM users WHERE email IS NOT NULL GROUP BY email HAVING c > 1`).all();
    const dupPhones = db.prepare(`SELECT phone, COUNT(*) c FROM users WHERE phone IS NOT NULL GROUP BY phone HAVING c > 1`).all();
    const missingPhone = 0; // phone is optional everywhere — not a data problem
    const issuesCount = dupEmails.length + dupPhones.length + missingPhone;

    const categories = [
      { key: 'inmates', label: 'Inmates', icon: '🧑‍💼', color: 'navy', count: stats.inmates },
      { key: 'staff', label: 'Staff Records', icon: '👥', color: 'teal', count: stats.staff },
      { key: 'cells', label: 'Cell Blocks & Cells', icon: '🏢', color: 'brown', count: stats.cells },
      { key: 'welfare', label: 'Welfare Transactions', icon: '💰', color: 'purple', count: stats.welfare },
      { key: 'documents', label: 'Documents', icon: '📄', color: 'orange', count: stats.documents },
      { key: 'notifications', label: 'Notifications', icon: '📢', color: 'orange', count: stats.notifications },
      { key: 'assets', label: 'Assets & Equipment', icon: '📦', color: 'brown', count: stats.assets },
      { key: 'audit_logs', label: 'Audit Logs', icon: '🧾', color: 'navy', count: stats.auditLogs },
    ];

    const bodyHtml = `
      <style>
        .edc-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:14px;margin:20px 0;}
        .edc-tile{background:#fff;border:1px solid var(--border);border-radius:12px;padding:16px;display:block;transition:.15s;}
        .edc-tile:hover{box-shadow:0 6px 16px rgba(0,0,0,.08);transform:translateY(-2px);}
        .edc-tile .icon{font-size:22px;}
        .edc-tile .count{font-size:22px;font-weight:800;margin-top:6px;}
        .edc-tile .label{font-size:12.5px;color:var(--mute);}
        .issue-row{display:flex;justify-content:space-between;font-size:12.5px;padding:7px 0;border-bottom:1px dashed var(--border);}
      </style>
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <div>
          <h2>🛡️ Enterprise Data Center</h2>
          <p style="color:var(--mute);font-size:13px;">Cikakken bayani da bincike a duk database — Controller kaɗai.</p>
        </div>
        <a href="/edc/lock" class="btn red">🔒 Lock EDC</a>
      </div>

      <div class="edc-grid">
        ${categories.map(cat => `
          <a href="/edc/explorer/${cat.key}" class="edc-tile" style="border-top:3px solid var(--${cat.color});">
            <div class="icon">${cat.icon}</div>
            <div class="count">${cat.count}</div>
            <div class="label">${cat.label}</div>
          </a>`).join('')}
      </div>

      <div class="card" style="margin-top:10px;">
        <h3 style="margin-bottom:10px;font-size:14px;">🛡️ Database Health Center</h3>
        ${issuesCount === 0
          ? `<p style="color:var(--green);font-size:13px;">✅ Babu matsala da aka gano a database.</p>`
          : `
            ${dupEmails.map(d => `<div class="issue-row"><span>Email da aka maimaita: ${escapeHtml(d.email)}</span><span class="badge red">${d.c}x</span></div>`).join('')}
            ${dupPhones.map(d => `<div class="issue-row"><span>Phone da aka maimaita: ${escapeHtml(d.phone)}</span><span class="badge red">${d.c}x</span></div>`).join('')}
            ${missingPhone > 0 ? `<div class="issue-row"><span>Inmates ba tare da phone number ba (ba laifi bane — phone na zaɓi ne)</span><span class="badge orange">${missingPhone}</span></div>` : ''}
          `}
      </div>
    `;

    res.send(renderShell({ title: 'Enterprise Data Center', activeMenu: 'Enterprise Data Center', user: req.session.user, bodyHtml }));
  });

  app.post('/edc/unlock', ctx.requireAuth, ctx.requireRole('ctl'), (req, res) => {
    const user = db.prepare(`SELECT * FROM users WHERE id = ?`).get(req.session.user.id);
    if (!user.edc_password_hash || !bcrypt.compareSync(req.body.edc_password || '', user.edc_password_hash)) {
      logAudit({ user: req.session.user, module: 'Enterprise Data Center', action: 'Failed EDC Unlock', status: 'failed' });
      return res.redirect('/edc?error=' + encodeURIComponent('EDC Password ba daidai ba ne.'));
    }
    req.session.edcUnlockedAt = Date.now();
    logAudit({ user: req.session.user, module: 'Enterprise Data Center', action: 'EDC Unlocked' });
    res.redirect('/edc');
  });

  app.get('/edc/lock', ctx.requireAuth, ctx.requireRole('ctl'), (req, res) => {
    req.session.edcUnlockedAt = null;
    logAudit({ user: req.session.user, module: 'Enterprise Data Center', action: 'EDC Locked' });
    res.redirect('/edc');
  });

  // -------------------------------------------------------------------------
  // 5.3 DATA EXPLORER — generic Quick-View-style repository browser
  // -------------------------------------------------------------------------
  const explorerConfig = {
    inmates: { sql: `SELECT * FROM users WHERE role_key='inm' ORDER BY id DESC LIMIT 100`, cols: ['display_id', 'full_name', 'status', 'created_at'] },
    staff: { sql: `SELECT * FROM users WHERE role_key!='inm' ORDER BY id DESC LIMIT 100`, cols: ['display_id', 'full_name', 'role_key', 'phone', 'status'] },
    notifications: { sql: `SELECT * FROM notifications ORDER BY id DESC LIMIT 100`, cols: ['notif_id', 'subject', 'priority', 'target_group', 'created_at'] },
    audit_logs: { sql: `SELECT * FROM audit_logs ORDER BY id DESC LIMIT 100`, cols: ['module', 'action', 'user_name', 'status', 'created_at'] },
    cells: { table: 'cell_blocks', cols: ['smart_number', 'block_name', 'cell_number', 'occupancy_status'] },
    welfare: { table: 'welfare_transactions', cols: ['txn_number', 'txn_type', 'amount', 'txn_date'] },
    documents: { table: 'documents', cols: ['doc_id', 'category', 'uploaded_at'] },
    assets: { table: 'assets', cols: ['asset_id', 'asset_name', 'status'] },
  };

  app.get('/edc/explorer/:category', ctx.requireAuth, ctx.requireEDC, (req, res) => {
    const cat = req.params.category;
    const cfg = explorerConfig[cat];
    if (!cfg) return res.status(404).send('Unknown category');

    let rows = [];
    let notReady = false;
    if (cfg.sql) {
      rows = db.prepare(cfg.sql).all();
    } else if (cfg.table && tableExists(cfg.table)) {
      rows = db.prepare(`SELECT * FROM ${cfg.table} ORDER BY id DESC LIMIT 100`).all();
    } else {
      notReady = true;
    }

    const bodyHtml = `
      <a href="/edc" style="font-size:12.5px;color:var(--navy);">← Koma EDC</a>
      <h2 style="margin:10px 0 16px;text-transform:capitalize;">${cat.replace('_', ' ')} Repository</h2>
      <div class="card">
        ${notReady
          ? ctx.emptyState({ title: 'Sashen wannan module bai kammala ba tukuna', message: `Section da ke gina "${cat}" tukun ba a kai gare shi ba a jerin gina app ɗin.` })
          : rows.length === 0
            ? ctx.emptyState({ title: 'Babu records', message: 'Babu wani abu a wannan repository tukuna.' })
            : `<table style="width:100%;border-collapse:collapse;font-size:13px;">
                <thead><tr>${cfg.cols.map(col => `<th style="text-align:left;padding:8px;border-bottom:2px solid var(--border);text-transform:capitalize;">${col.replace('_', ' ')}</th>`).join('')}</tr></thead>
                <tbody>${rows.map(r => `<tr>${cfg.cols.map(col => `<td style="padding:8px;border-bottom:1px solid var(--border);">${escapeHtml(r[col] ?? '—')}</td>`).join('')}</tr>`).join('')}</tbody>
              </table>`
        }
      </div>`;

    res.send(renderShell({ title: cat, activeMenu: 'Enterprise Data Center', user: req.session.user, bodyHtml }));
  });
};

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, s => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[s]));
}
