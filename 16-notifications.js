/* ============================================================================
   CUSTODY — SECTION 16: NOTIFICATIONS & ANNOUNCEMENTS
   ----------------------------------------------------------------------------
   Frontend + Backend combined. Broadcast-style notifications targeted at a
   role group or 'Everyone'. Section 6's dashboards already read this table
   (notifications: subject, priority, target_group, created_at) — this file
   owns creation, the full list page, and read-tracking.
============================================================================ */

module.exports = function (app, ctx) {
  const { db, renderShell, logAudit, nextNumber } = ctx;

  // NOTE: the base `notifications` table (notif_id, sent_by, status, ...) is
  // already created by Section 4 (Controller Executive quick-compose). This section
  // only adds the read-tracking table and reuses the existing schema so the
  // two modules stay compatible with one shared table.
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
    CREATE TABLE IF NOT EXISTS notification_reads (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      notification_id INTEGER NOT NULL,
      user_id         INTEGER NOT NULL,
      read_at         TEXT,
      UNIQUE(notification_id, user_id)
    );
  `);

  const GROUPS = ['Everyone', 'Inmates', 'Management', 'Registry', 'Custody & Security', 'Welfare & Rehabilitation', 'Medical', 'Records', 'Legal', 'Head of ICT', 'Staff'];
  const PRIORITIES = ['Normal', 'High', 'Urgent', 'Emergency'];
  const badgeClass = p => ({ Normal: 'gray', High: 'orange', Urgent: 'red', Emergency: 'red' }[p] || 'gray');

  app.get('/notifications', ctx.requireAuth, ctx.requireModule('notifications'), ctx.requireOnboardingComplete, (req, res) => {
    const rows = db.prepare(`SELECT * FROM notifications ORDER BY id DESC LIMIT 200`).all();
    const canSend = ['ctl', 'dct', 'reg', 'ict'].includes(req.session.user.role_key);

    // mark all visible ones as read for this user
    const mark = db.prepare(`INSERT OR IGNORE INTO notification_reads (notification_id, user_id, read_at) VALUES (?,?,CURRENT_TIMESTAMP)`);
    rows.forEach(n => mark.run(n.id, req.session.user.id));

    const bodyHtml = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;flex-wrap:wrap;gap:10px;">
        <h2>Sanarwa &amp; Bayanai (Notifications)</h2>
        ${canSend ? `<a href="/notifications/new" class="btn orange">📢 Aika Sabuwar Sanarwa</a>` : ''}
      </div>
      <div class="card">
        ${rows.length ? rows.map(n => `
          <div style="padding:14px 0;border-bottom:1px solid var(--border);">
            <div style="display:flex;justify-content:space-between;gap:10px;align-items:start;">
              <div>
                <span class="badge ${badgeClass(n.priority)}">${n.priority}</span>
                <b style="margin-left:6px;">${escapeHtml(n.subject)}</b>
              </div>
              <span style="font-size:11.5px;color:var(--mute);white-space:nowrap;">${new Date(n.created_at).toLocaleString()}</span>
            </div>
            <p style="margin-top:8px;font-size:13px;color:var(--text);">${escapeHtml(n.message)}</p>
            <p style="margin-top:6px;font-size:11.5px;color:var(--mute);">Zuwa: ${n.target_group} · Daga: ${escapeHtml(n.sent_by || 'System')}</p>
          </div>`).join('') : ctx.emptyState({ title: 'Babu sanarwa', message: 'Sanarwar da aka aika za su bayyana anan.' })}
      </div>`;
    res.send(renderShell({ title: 'Notifications', activeMenu: 'Notifications', user: req.session.user, bodyHtml }));
  });

  app.get('/notifications/new', ctx.requireAuth, ctx.requireModule('notifications'), ctx.requireRole('ctl', 'dct', 'reg', 'ict'), (req, res) => {
    const bodyHtml = `
      <h2>Aika Sabuwar Sanarwa</h2>
      <div class="card" style="max-width:640px;margin-top:16px;">
        <form method="POST" action="/notifications/new">
          <div style="margin-bottom:12px;"><label style="font-size:12px;color:var(--mute);">Take (Subject)</label>
            <input name="subject" required style="width:100%;padding:9px;border:1px solid var(--border);border-radius:8px;"></div>
          <div style="margin-bottom:12px;"><label style="font-size:12px;color:var(--mute);">Sako (Message)</label>
            <textarea name="message" rows="4" required style="width:100%;padding:9px;border:1px solid var(--border);border-radius:8px;"></textarea></div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:16px;">
            <div><label style="font-size:12px;color:var(--mute);">Zuwa Wanene</label>
              <select name="target_group" style="width:100%;padding:9px;border:1px solid var(--border);border-radius:8px;">
                ${GROUPS.map(g => `<option value="${g}">${g}</option>`).join('')}</select></div>
            <div><label style="font-size:12px;color:var(--mute);">Muhimmanci (Priority)</label>
              <select name="priority" style="width:100%;padding:9px;border:1px solid var(--border);border-radius:8px;">
                ${PRIORITIES.map(p => `<option value="${p}">${p}</option>`).join('')}</select></div>
          </div>
          <button class="btn orange">📢 Aika Sanarwa</button>
        </form>
      </div>`;
    res.send(renderShell({ title: 'New Notification', activeMenu: 'Notifications', user: req.session.user, bodyHtml }));
  });

  app.post('/notifications/new', ctx.requireAuth, ctx.requireModule('notifications'), ctx.requireRole('ctl', 'dct', 'reg', 'ict'), (req, res) => {
    const b = req.body;
    const notif_id = 'NOT-' + Date.now() + '-' + Math.floor(Math.random() * 1000);
    db.prepare(`INSERT INTO notifications (notif_id, subject, message, target_group, priority, sent_by)
      VALUES (?,?,?,?,?,?)`).run(notif_id, b.subject, b.message, b.target_group || 'Everyone', b.priority || 'Normal', req.session.user.full_name);
    logAudit({ user: req.session.user, module: 'Notifications', action: 'Notification Sent', record_ref: notif_id, new_value: b });
    res.redirect('/notifications');
  });

  ctx.unreadCountFor = function (userId) {
    return db.prepare(`SELECT COUNT(*) n FROM notifications n2 WHERE n2.id NOT IN
      (SELECT notification_id FROM notification_reads WHERE user_id = ?)`).get(userId).n;
  };
};

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
