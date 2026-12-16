/* ============================================================================
   CUSTODIAL CENTRE MS -- SECTION 31: DIRECT CHAT
   ----------------------------------------------------------------------------
   One-to-one persistent messaging. Controller can message any staff member; a
   staff member can message the Controller. Gated by the 'chat' module toggle.
============================================================================ */

module.exports = function (app, ctx) {
  const { db, renderShell, logAudit } = ctx;

  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_messages (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      sender_id    INTEGER NOT NULL,
      recipient_id INTEGER NOT NULL,
      message      TEXT NOT NULL,
      is_read      INTEGER NOT NULL DEFAULT 0,
      created_at   TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);

  function conversationPartners(userId, roleKey) {
    if (roleKey === 'ctl') {
      return db.prepare(`SELECT id, full_name, display_id, role_key FROM users WHERE role_key IN ('inm','stf','reg','dct','cco','med','ict') AND id != ? ORDER BY full_name`).all(userId);
    }
    // Everyone else talks to the Controller
    return db.prepare(`SELECT id, full_name, display_id, role_key FROM users WHERE role_key = 'ctl' LIMIT 1`).all();
  }

  app.get('/chat', ctx.requireAuth, ctx.requireModule('chat'), (req, res) => {
    const u = req.session.user;
    const partners = conversationPartners(u.id, u.role_key);
    const rowsHtml = partners.map(function (p) {
      const unread = db.prepare(`SELECT COUNT(*) n FROM chat_messages WHERE sender_id = ? AND recipient_id = ? AND is_read = 0`).get(p.id, u.id).n;
      return '<a href="/chat/' + p.id + '" style="display:flex;justify-content:space-between;align-items:center;padding:14px;border-bottom:1px solid var(--border);">' +
        '<div><b>' + escapeHtml(p.full_name || p.display_id) + '</b><div style="font-size:11px;color:var(--mute);">' + (p.role_key || '') + '</div></div>' +
        (unread > 0 ? '<span class="badge orange">' + unread + '</span>' : '') + '</a>';
    }).join('') || '<p style="padding:16px;color:var(--mute);font-size:13px;">No conversations available yet.</p>';
    const bodyHtml = '<h2>Chat</h2><div class="card" style="max-width:640px;padding:0;overflow:hidden;">' + rowsHtml + '</div>';
    res.send(renderShell({ title: 'Chat', activeMenu: 'Chat', user: u, bodyHtml }));
  });

  app.get('/chat/:userId', ctx.requireAuth, ctx.requireModule('chat'), (req, res) => {
    const u = req.session.user;
    const partner = db.prepare(`SELECT id, full_name, display_id, role_key FROM users WHERE id = ?`).get(req.params.userId);
    if (!partner) return res.redirect('/chat');
    // Non-Controller users may only chat with the Controller
    if (u.role_key !== 'ctl' && partner.role_key !== 'ctl') return res.redirect('/chat');

    db.prepare(`UPDATE chat_messages SET is_read = 1 WHERE sender_id = ? AND recipient_id = ?`).run(partner.id, u.id);
    const messages = db.prepare(`SELECT * FROM chat_messages WHERE (sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?) ORDER BY id ASC LIMIT 300`)
      .all(u.id, partner.id, partner.id, u.id);
    const msgsHtml = messages.map(function (m) {
      const mine = m.sender_id === u.id;
      return '<div style="display:flex;justify-content:' + (mine ? 'flex-end' : 'flex-start') + ';margin-bottom:8px;">' +
        '<div style="max-width:70%;background:' + (mine ? 'var(--navy)' : '#EEF0F2') + ';color:' + (mine ? '#fff' : 'var(--text)') + ';padding:9px 13px;border-radius:12px;font-size:13px;">' +
        escapeHtml(m.message) + '<div style="font-size:9.5px;opacity:.65;margin-top:3px;">' + new Date(m.created_at).toLocaleString() + '</div></div></div>';
    }).join('');

    const bodyHtml = '<a href="/chat" style="font-size:12.5px;color:var(--mute);">&larr; All Conversations</a>' +
      '<h2 style="margin-top:8px;">' + escapeHtml(partner.full_name || partner.display_id) + '</h2>' +
      '<div class="card" style="max-width:640px;height:420px;overflow-y:auto;display:flex;flex-direction:column;margin-top:12px;" id="chatBox">' +
      (msgsHtml || '<p style="color:var(--mute);font-size:12.5px;">No messages yet. Say hello!</p>') + '</div>' +
      '<form method="POST" action="/chat/' + partner.id + '" style="max-width:640px;display:flex;gap:8px;margin-top:10px;">' +
      '<input name="message" required placeholder="Type a message..." style="flex:1;padding:11px;border:1px solid var(--border);border-radius:8px;">' +
      '<button class="btn orange">Send</button></form>' +
      '<script>var cb=document.getElementById("chatBox"); if(cb) cb.scrollTop = cb.scrollHeight;</script>';
    res.send(renderShell({ title: 'Chat', activeMenu: 'Chat', user: u, bodyHtml }));
  });

  app.post('/chat/:userId', ctx.requireAuth, ctx.requireModule('chat'), (req, res) => {
    const u = req.session.user;
    const partner = db.prepare(`SELECT id, role_key FROM users WHERE id = ?`).get(req.params.userId);
    if (!partner) return res.redirect('/chat');
    if (u.role_key !== 'ctl' && partner.role_key !== 'ctl') return res.redirect('/chat');
    if (!req.body.message || !req.body.message.trim()) return res.redirect('/chat/' + partner.id);
    db.prepare(`INSERT INTO chat_messages (sender_id, recipient_id, message) VALUES (?,?,?)`).run(u.id, partner.id, req.body.message.trim());
    res.redirect('/chat/' + partner.id);
  });
};

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/[&<>"']/g, function (c) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
  });
}
