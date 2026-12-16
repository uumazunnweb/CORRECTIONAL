/* ============================================================================
   CUSTODIAL CENTRE MS -- SECTION 32: GROUP CHAT
   ----------------------------------------------------------------------------
   WhatsApp-style group messaging. Two modes per group:
     - "open"          everyone in the group can post
     - "announcement"  ONLY the group admin (Controller or an appointed admin) can
                        post; members can read but not reply. This is enforced
                        on the SERVER (POST /groups/:id/message), not just
                        hidden in the UI, so it cannot be bypassed.
   Gated by the 'group_chat' module toggle.
============================================================================ */

module.exports = function (app, ctx) {
  const { db, renderShell, logAudit } = ctx;

  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_groups (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      group_name  TEXT NOT NULL,
      description TEXT,
      chat_mode   TEXT NOT NULL DEFAULT 'open', -- 'open' | 'announcement'
      created_by  TEXT,
      created_at  TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS chat_group_members (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id   INTEGER NOT NULL,
      user_id    INTEGER NOT NULL,
      is_admin   INTEGER NOT NULL DEFAULT 0,
      joined_at  TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(group_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS chat_group_messages (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id   INTEGER NOT NULL,
      sender_id  INTEGER NOT NULL,
      message    TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);

  function isGroupAdmin(groupId, userId, roleKey) {
    if (roleKey === 'ctl') return true;
    const row = db.prepare(`SELECT is_admin FROM chat_group_members WHERE group_id = ? AND user_id = ?`).get(groupId, userId);
    return !!(row && row.is_admin);
  }
  function isGroupMember(groupId, userId, roleKey) {
    if (roleKey === 'ctl') return true;
    return !!db.prepare(`SELECT 1 FROM chat_group_members WHERE group_id = ? AND user_id = ?`).get(groupId, userId);
  }

  app.get('/groups', ctx.requireAuth, ctx.requireModule('group_chat'), (req, res) => {
    const u = req.session.user;
    const groups = u.role_key === 'ctl'
      ? db.prepare(`SELECT * FROM chat_groups ORDER BY id DESC`).all()
      : db.prepare(`SELECT g.* FROM chat_groups g JOIN chat_group_members m ON m.group_id = g.id WHERE m.user_id = ? ORDER BY g.id DESC`).all(u.id);

    const rowsHtml = groups.map(function (g) {
      return '<a href="/groups/' + g.id + '" style="display:block;padding:14px;border-bottom:1px solid var(--border);">' +
        '<b>' + escapeHtml(g.group_name) + '</b> ' + (g.chat_mode === 'announcement' ? '<span class="badge orange">Announcement</span>' : '') +
        '<div style="font-size:11.5px;color:var(--mute);margin-top:3px;">' + escapeHtml(g.description || '') + '</div></a>';
    }).join('') || '<p style="padding:16px;color:var(--mute);font-size:13px;">No groups yet.</p>';

    const bodyHtml = '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">' +
      '<h2>Groups</h2>' + (u.role_key === 'ctl' ? '<a href="/groups/new" class="btn orange">+ New Group</a>' : '') + '</div>' +
      '<div class="card" style="max-width:640px;padding:0;overflow:hidden;">' + rowsHtml + '</div>';
    res.send(renderShell({ title: 'Groups', activeMenu: 'Groups', user: u, bodyHtml }));
  });

  app.get('/groups/new', ctx.requireAuth, ctx.requireRole('ctl'), ctx.requireModule('group_chat'), (req, res) => {
    const allUsers = db.prepare(`SELECT id, full_name, display_id, role_key FROM users WHERE role_key != 'ctl' ORDER BY full_name`).all();
    const checkboxes = allUsers.map(function (usr) {
      return '<label style="display:block;padding:6px 0;font-size:13px;"><input type="checkbox" name="members" value="' + usr.id + '"> ' + escapeHtml(usr.full_name || usr.display_id) + ' <span style="color:var(--mute);font-size:11px;">(' + usr.role_key + ')</span></label>';
    }).join('');
    const bodyHtml = '<h2>Create New Group</h2><div class="card" style="max-width:600px;margin-top:16px;">' +
      '<form method="POST" action="/groups/new">' +
      '<div style="margin-bottom:12px;"><label style="font-size:12px;color:var(--mute);">Group Name</label>' +
      '<input name="group_name" required style="width:100%;padding:9px;border:1px solid var(--border);border-radius:8px;"></div>' +
      '<div style="margin-bottom:12px;"><label style="font-size:12px;color:var(--mute);">Description</label>' +
      '<input name="description" style="width:100%;padding:9px;border:1px solid var(--border);border-radius:8px;"></div>' +
      '<div style="margin-bottom:12px;"><label style="font-size:12px;color:var(--mute);">Chat Mode</label>' +
      '<select name="chat_mode" style="width:100%;padding:9px;border:1px solid var(--border);border-radius:8px;">' +
      '<option value="open">Open (everyone can post)</option>' +
      '<option value="announcement">Announcement Only (Controller/admin only)</option></select></div>' +
      '<label style="font-size:12px;color:var(--mute);">Members</label>' +
      '<div style="max-height:220px;overflow-y:auto;border:1px solid var(--border);border-radius:8px;padding:10px;margin:6px 0 16px;">' + checkboxes + '</div>' +
      '<button class="btn orange">Create Group</button></form></div>';
    res.send(renderShell({ title: 'New Group', activeMenu: 'Groups', user: req.session.user, bodyHtml }));
  });

  app.post('/groups/new', ctx.requireAuth, ctx.requireRole('ctl'), ctx.requireModule('group_chat'), (req, res) => {
    const b = req.body;
    const result = db.prepare(`INSERT INTO chat_groups (group_name, description, chat_mode, created_by) VALUES (?,?,?,?)`)
      .run(b.group_name, b.description || null, b.chat_mode === 'announcement' ? 'announcement' : 'open', req.session.user.full_name);
    const members = Array.isArray(b.members) ? b.members : (b.members ? [b.members] : []);
    const ins = db.prepare(`INSERT OR IGNORE INTO chat_group_members (group_id, user_id, is_admin) VALUES (?,?,0)`);
    members.forEach(m => ins.run(result.lastInsertRowid, m));
    logAudit({ user: req.session.user, module: 'Group Chat', action: 'Group Created', record_ref: b.group_name });
    res.redirect('/groups/' + result.lastInsertRowid);
  });

  app.get('/groups/:id', ctx.requireAuth, ctx.requireModule('group_chat'), (req, res) => {
    const u = req.session.user;
    const group = db.prepare(`SELECT * FROM chat_groups WHERE id = ?`).get(req.params.id);
    if (!group) return res.redirect('/groups');
    if (!isGroupMember(group.id, u.id, u.role_key)) return res.status(403).send(renderShell({ title: 'Access Denied', activeMenu: 'Groups', user: u, bodyHtml: '<p>You are not a member of this group.</p>' }));

    const canPost = group.chat_mode !== 'announcement' || isGroupAdmin(group.id, u.id, u.role_key);
    const messages = db.prepare(`SELECT gm.*, us.full_name, us.role_key FROM chat_group_messages gm LEFT JOIN users us ON us.id = gm.sender_id WHERE gm.group_id = ? ORDER BY gm.id ASC LIMIT 300`).all(group.id);
    const msgsHtml = messages.map(function (m) {
      const mine = m.sender_id === u.id;
      return '<div style="margin-bottom:10px;">' +
        '<div style="font-size:10.5px;color:var(--mute);margin-bottom:2px;">' + escapeHtml(m.full_name || 'Unknown') + (m.role_key === 'ctl' ? ' 👑' : '') + '</div>' +
        '<div style="display:flex;justify-content:' + (mine ? 'flex-end' : 'flex-start') + ';">' +
        '<div style="max-width:75%;background:' + (mine ? 'var(--navy)' : '#EEF0F2') + ';color:' + (mine ? '#fff' : 'var(--text)') + ';padding:9px 13px;border-radius:12px;font-size:13px;">' +
        escapeHtml(m.message) + '</div></div></div>';
    }).join('');

    const bodyHtml = '<a href="/groups" style="font-size:12.5px;color:var(--mute);">&larr; All Groups</a>' +
      '<h2 style="margin-top:8px;">' + escapeHtml(group.group_name) + ' ' + (group.chat_mode === 'announcement' ? '<span class="badge orange">Announcement</span>' : '') + '</h2>' +
      '<div class="card" style="max-width:680px;height:420px;overflow-y:auto;margin-top:12px;" id="grpBox">' +
      (msgsHtml || '<p style="color:var(--mute);font-size:12.5px;">No messages yet.</p>') + '</div>' +
      (canPost
        ? '<form method="POST" action="/groups/' + group.id + '/message" style="max-width:680px;display:flex;gap:8px;margin-top:10px;">' +
          '<input name="message" required placeholder="Type a message..." style="flex:1;padding:11px;border:1px solid var(--border);border-radius:8px;"><button class="btn orange">Send</button></form>'
        : '<p style="max-width:680px;margin-top:10px;padding:12px;background:#FFF7E8;border-radius:8px;font-size:12.5px;color:var(--mute);">This is an announcement-only group. Only the Controller/admin can post here.</p>') +
      '<script>var gb=document.getElementById("grpBox"); if(gb) gb.scrollTop = gb.scrollHeight;</script>';
    res.send(renderShell({ title: group.group_name, activeMenu: 'Groups', user: u, bodyHtml }));
  });

  app.post('/groups/:id/message', ctx.requireAuth, ctx.requireModule('group_chat'), (req, res) => {
    const u = req.session.user;
    const group = db.prepare(`SELECT * FROM chat_groups WHERE id = ?`).get(req.params.id);
    if (!group) return res.redirect('/groups');
    if (!isGroupMember(group.id, u.id, u.role_key)) return res.status(403).send('Not a member of this group.');
    // Server-side enforcement of Announcement Mode -- cannot be bypassed from the client.
    if (group.chat_mode === 'announcement' && !isGroupAdmin(group.id, u.id, u.role_key)) {
      return res.status(403).send(renderShell({ title: 'Blocked', activeMenu: 'Groups', user: u, bodyHtml: '<p>Only the Controller/admin can post in this announcement-only group.</p><a href="/groups/' + group.id + '" class="btn">Back</a>' }));
    }
    if (!req.body.message || !req.body.message.trim()) return res.redirect('/groups/' + group.id);
    db.prepare(`INSERT INTO chat_group_messages (group_id, sender_id, message) VALUES (?,?,?)`).run(group.id, u.id, req.body.message.trim());
    res.redirect('/groups/' + group.id);
  });
};

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/[&<>"']/g, function (c) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
  });
}
