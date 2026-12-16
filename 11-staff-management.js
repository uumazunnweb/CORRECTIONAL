/* ============================================================================
   CUSTODIAL CENTRE MS — SECTION 11: STAFF MANAGEMENT
   ----------------------------------------------------------------------------
   Frontend + Backend combined. Staff share the same `users` table as
   inmates (role_key != 'inm'). Only Controller / Deputy / Head of ICT may manage staff.
   Provides:
     - GET  /staff                list + filters (role, status, search)
     - GET  /staff/new             registration form
     - POST /staff/new
     - GET  /staff/:id             profile
     - GET/POST /staff/:id/edit
     - POST /staff/:id/status      suspend / reactivate
     - POST /staff/:id/reset-password
     - Quick View registration for type 'staff'
============================================================================ */

const bcrypt = require('bcryptjs');
const crypto = require('crypto');

module.exports = function (app, ctx) {
  const { db, renderShell, logAudit, nextNumber } = ctx;

  const upload = ctx.makeUpload('staff', 5);

  function staffRoles() {
    return db.prepare(`SELECT * FROM roles WHERE role_key != 'inm' ORDER BY id`).all();
  }
  const RM = ctx.ROLE_META;
  const xo = (u) => { try { return JSON.parse((u && u.extra_json) || '{}'); } catch (e) { return {}; } };
  // Renders every role's extra fields; a small script shows only the group of the selected role.
  function roleFieldsHtml(selectedRole, values) {
    return Object.entries(RM).filter(([k, m]) => k !== 'ctl' && k !== 'inm' && m.fields.length).map(([k, m]) => `
      <div class="rolefields" data-role="${k}" style="display:${k === selectedRole ? 'block' : 'none'};background:#F4F8FB;border:1px solid var(--border);border-radius:10px;padding:12px;margin-bottom:12px;">
        <div style="font-size:12px;font-weight:700;color:var(--navy);margin-bottom:8px;">${escapeHtml(m.name)} details</div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
          ${m.fields.map(([fk, fl]) => `<div><label class="lbl">${escapeHtml(fl)}</label><input type="text" name="x_${k}__${fk}" value="${escapeHtml((values && values[fk]) || '')}" class="inp" /></div>`).join('')}
        </div>
      </div>`).join('') + `<script>
        (function(){ var sel=document.querySelector('select[name=role_key]'); function sync(){ document.querySelectorAll('.rolefields').forEach(function(d){ d.style.display = d.getAttribute('data-role')===sel.value ? 'block':'none'; }); } if(sel){ sel.addEventListener('change',sync); sync(); } })();
      </script>`;
  }
  function collectExtra(body, roleKey) {
    const out = {};
    ((RM[roleKey] && RM[roleKey].fields) || []).forEach(([fk]) => { const v = body['x_' + roleKey + '__' + fk]; if (v) out[fk] = String(v).trim(); });
    return JSON.stringify(out);
  }
  function genTempPassword() { return 'Cs@' + crypto.randomInt(100000, 999999) + 'x'; }

  // -------------------------------------------------------------------------
  // 11.1 LIST + FILTERS
  // -------------------------------------------------------------------------
  app.get('/staff', ctx.requireAuth, ctx.requireRole('ctl','dct','ict','reg','cco'), ctx.requireOnboardingComplete, (req, res) => {
    const { role = '', status = '', q = '' } = req.query;
    let sql = `SELECT * FROM users WHERE role_key != 'inm'`;
    const params = [];
    if (role) { sql += ` AND role_key = ?`; params.push(role); }
    if (status) { sql += ` AND status = ?`; params.push(status); }
    if (q) { sql += ` AND (full_name LIKE ? OR display_id LIKE ? OR phone LIKE ? OR email LIKE ?)`; params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`); }
    sql += ` ORDER BY id DESC LIMIT 300`;
    const rows = db.prepare(sql).all(...params);
    const roles = staffRoles();

    const filterBar = `
      <form method="GET" action="/staff" style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:16px;">
        <input type="text" name="q" value="${escapeHtml(q)}" placeholder="Search name / ID / phone / email..." style="flex:1;min-width:220px;padding:9px 12px;border:1px solid var(--border);border-radius:8px;" />
        <select name="role" style="padding:9px;border:1px solid var(--border);border-radius:8px;">
          <option value="">All Roles</option>
          ${roles.map(r => `<option value="${r.role_key}" ${role === r.role_key ? 'selected' : ''}>${escapeHtml(r.role_name)}</option>`).join('')}
        </select>
        <select name="status" style="padding:9px;border:1px solid var(--border);border-radius:8px;">
          <option value="">All Status</option>
          <option value="active" ${status === 'active' ? 'selected' : ''}>Active</option>
          <option value="suspended" ${status === 'suspended' ? 'selected' : ''}>Suspended</option>
        </select>
        <button class="btn" type="submit">Filter</button>
      </form>`;

    const tableHtml = rows.length ? `
      <table style="width:100%;border-collapse:collapse;font-size:13px;">
        <thead><tr>
          <th style="text-align:left;padding:9px;border-bottom:2px solid var(--border);">Staff ID</th>
          <th style="text-align:left;padding:9px;border-bottom:2px solid var(--border);">Full Name</th>
          <th style="text-align:left;padding:9px;border-bottom:2px solid var(--border);">Role</th>
          <th style="text-align:left;padding:9px;border-bottom:2px solid var(--border);">Phone</th>
          <th style="text-align:left;padding:9px;border-bottom:2px solid var(--border);">Status</th>
          <th style="text-align:left;padding:9px;border-bottom:2px solid var(--border);">Action</th>
        </tr></thead>
        <tbody>
          ${rows.map(r => `
            <tr>
              <td style="padding:9px;border-bottom:1px solid var(--border);">${ctx.qvTrigger('staff', r.id, r.display_id || ('#' + r.id))}</td>
              <td style="padding:9px;border-bottom:1px solid var(--border);">${escapeHtml(r.full_name || '—')}</td>
              <td style="padding:9px;border-bottom:1px solid var(--border);text-transform:capitalize;">${escapeHtml(((RM[r.role_key] || {}).name || r.role_key || ''))}</td>
              <td style="padding:9px;border-bottom:1px solid var(--border);">${escapeHtml(r.phone || '—')}</td>
              <td style="padding:9px;border-bottom:1px solid var(--border);">${ctx.statusBadge(r.status)}</td>
              <td style="padding:9px;border-bottom:1px solid var(--border);"><a href="/staff/${r.id}" style="color:var(--navy);font-weight:600;">View Profile →</a></td>
            </tr>`).join('')}
        </tbody>
      </table>` : ctx.emptyState({ title: 'Babu Staff', message: 'Fara ta rijistar ma\'aikaci na farko.', actionLabel: '➕ Register Staff', actionHref: '/staff/new' });

    res.send(renderShell({
      title: 'Staff', activeMenu: 'Staff', user: req.session.user,
      bodyHtml: `
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
          <h2>👥 Staff Management</h2>
          ${['ctl', 'dct', 'ict'].includes(req.session.user.role_key) ? `<a href="/staff/new" class="btn orange">➕ Register Staff</a>` : ''}
        </div>
        <div class="card">${filterBar}${tableHtml}</div>`,
    }));
  });

  // -------------------------------------------------------------------------
  // 11.2 REGISTER NEW STAFF (GM / Head of ICT only)
  // -------------------------------------------------------------------------
  app.get('/staff/new', ctx.requireAuth, ctx.requireRole('ctl', 'dct', 'ict'), (req, res) => {
    const roles = staffRoles().filter(r => r.role_key !== 'ctl');
    res.send(renderShell({
      title: 'Register Staff', activeMenu: 'Staff', user: req.session.user,
      bodyHtml: `
        <a href="/staff" style="font-size:12.5px;color:var(--navy);">← Koma Staff</a>
        <div class="card" style="max-width:600px;margin-top:12px;">
          <h3 style="margin-bottom:14px;">➕ Register New Staff</h3>
          <form method="POST" action="/staff/new" enctype="multipart/form-data">
            <div style="display:flex;gap:12px;margin-bottom:12px;">
              <div style="flex:1;"><label class="lbl">Full Name</label><input type="text" name="full_name" required class="inp" /></div>
              <div style="flex:1;"><label class="lbl">Role</label>
                <select name="role_key" required class="inp">${roles.map(r => `<option value="${r.role_key}">${escapeHtml(r.role_name)}</option>`).join('')}</select></div>
            </div>
            <div style="display:flex;gap:12px;margin-bottom:12px;">
              <div style="flex:1;"><label class="lbl">Phone Number (optional)</label><input type="text" name="phone" class="inp" /></div>
              <div style="flex:1;"><label class="lbl">Email (needed to log in unless a phone is given)</label><input type="email" name="email" class="inp" /></div>
            </div>
            ${roleFieldsHtml(roles[0] && roles[0].role_key, {})}
            <div style="margin-bottom:12px;"><label class="lbl">Position / Job Title</label><input type="text" name="position" class="inp" /></div>
            <div style="margin-bottom:16px;"><label class="lbl">Photo (optional)</label><input type="file" name="photo" accept="image/*" /></div>
            <button class="btn orange" type="submit">Ƙirƙiri Staff</button>
          </form>
        </div>
        <style>.lbl{font-size:12.5px;font-weight:600;display:block;margin-bottom:6px;}.inp{width:100%;padding:9px;border:1px solid var(--border);border-radius:8px;}</style>`,
    }));
  });

  app.post('/staff/new', ctx.requireAuth, ctx.requireRole('ctl', 'dct', 'ict'), upload.single('photo'), (req, res) => {
    const { role_key } = req.body;
    const dropFile = () => { if (req.file) require('fs').unlink(req.file.path, () => {}); };
    try {
      const full_name = ctx.nul(req.body.full_name), phone = ctx.nul(req.body.phone), email = ctx.nul(req.body.email), position = ctx.nul(req.body.position);
      const meta = RM[role_key];
      if (!meta || role_key === 'ctl' || role_key === 'inm') { dropFile(); return ctx.ui.fail(req, res, 'Please choose a valid staff role.', '/staff/new'); }
      if (!full_name) { dropFile(); return ctx.ui.fail(req, res, 'Please enter the full name.', '/staff/new'); }
      if (!email && !phone) { dropFile(); return ctx.ui.fail(req, res, 'Give at least an email or a phone number, so the person can log in. (The registration number can also be used to log in.)', '/staff/new'); }
      const displayId = nextNumber(meta.prefix);
      const extra = collectExtra(req.body, role_key);
      const tempPassword = genTempPassword();
      const photoPath = req.file ? `/uploads/${req.file.filename}` : null;
      const result = db.prepare(`
        INSERT INTO users (display_id, full_name, email, phone, password_hash, role_key, status, must_change_pw, profile_complete, position, photo_path, registered_by, extra_json)
        VALUES (?, ?, ?, ?, ?, ?, 'active', 1, 1, ?, ?, ?, ?)
      `).run(displayId, full_name, email ? email.toLowerCase() : null, phone, bcrypt.hashSync(tempPassword, 10), role_key, position, photoPath, req.session.user.full_name, extra);
      logAudit({ user: req.session.user, module: 'Staff Management', action: 'Staff Registered', record_ref: displayId, new_value: { full_name, role_key } });
      res.send(renderShell({
        title: 'Staff Registered', activeMenu: 'Staff', user: req.session.user,
        bodyHtml: `
          <div class="card" style="max-width:460px;margin:40px auto;text-align:center;">
            <div style="font-size:36px;">✅</div>
            <h3 style="color:var(--green);margin:10px 0;">An Ƙirƙiri Staff Cikin Nasara</h3>
            <p style="font-size:13px;color:var(--mute);margin-bottom:16px;">Ga bayanan shiga — ba da wannan ga staff ɗin kai tsaye. Ba za a sake nuna password ba.</p>
            <div style="background:#14233C;color:#E6D9A8;padding:14px;border-radius:8px;font-family:monospace;font-size:13px;text-align:left;margin-bottom:16px;">
              Registration No.: ${escapeHtml(displayId)}<br/>Login: ${escapeHtml(email || phone || displayId)}<br/>Temp Password: ${escapeHtml(tempPassword)}
            </div>
            <a href="/staff/${result.lastInsertRowid}" class="btn orange">Duba Profile</a>
            <a href="/staff/new" class="btn" style="background:var(--border);color:var(--text);margin-left:8px;">➕ Sake Rijista</a>
          </div>`,
      }));
    } catch (e) { dropFile(); console.error('[CUSTODY] staff register:', e.message); return ctx.ui.fail(req, res, ctx.friendlyDbError(e), '/staff/new'); }
  });

  // -------------------------------------------------------------------------
  // 11.3 STAFF PROFILE
  // -------------------------------------------------------------------------
  app.get('/staff/:id', ctx.requireAuth, ctx.requireRole('ctl','dct','ict','reg','cco'), ctx.requireOnboardingComplete, (req, res) => {
    const s = db.prepare(`SELECT * FROM users WHERE id = ? AND role_key != 'inm'`).get(req.params.id);
    if (!s) return res.status(404).send(renderShell({ title: 'Not Found', user: req.session.user, bodyHtml: `<div class="card">Staff ba a samu ba.</div>` }));

    const canManage = ['ctl', 'dct', 'ict'].includes(req.session.user.role_key);
    const recentActivity = db.prepare(`SELECT * FROM audit_logs WHERE user_id = ? ORDER BY id DESC LIMIT 8`).all(s.id);

    const bodyHtml = `
      <a href="/staff" style="font-size:12.5px;color:var(--navy);">← Koma Staff</a>
      <div style="display:grid;grid-template-columns:280px 1fr;gap:18px;margin-top:12px;">
        <div class="card" style="text-align:center;">
          ${s.photo_path ? `<img src="${s.photo_path}" style="width:110px;height:110px;object-fit:cover;border-radius:50%;margin-bottom:10px;" />`
            : `<div style="width:110px;height:110px;border-radius:50%;background:var(--teal);color:#fff;display:flex;align-items:center;justify-content:center;font-size:34px;font-weight:800;margin:0 auto 10px;">${(s.full_name || '?').charAt(0).toUpperCase()}</div>`}
          <h3>${escapeHtml(s.full_name)}</h3>
          <p style="color:var(--mute);font-size:12.5px;text-transform:capitalize;">${escapeHtml(((RM[s.role_key] || {}).name || s.role_key || ''))} — ${escapeHtml(s.display_id || '')}</p>
          <div style="margin:10px 0;">${ctx.statusBadge(s.status)}</div>
          <a href="/tag/user/${s.id}" target="_blank" class="btn" style="background:var(--teal);width:100%;display:block;margin-bottom:8px;">🏷️ Print ID Tag</a>
          ${canManage ? `
            <a href="/staff/${s.id}/edit" class="btn" style="background:var(--navy);width:100%;display:block;margin-bottom:8px;">✏️ Edit</a>
            ${s.role_key === 'stf' ? `<a href="/staff/${s.id}/permissions" class="btn" style="background:var(--teal);width:100%;display:block;margin-bottom:8px;">🔐 Manage Feature Permissions</a>` : ''}
            <form method="POST" action="/staff/${s.id}/reset-password" style="margin-bottom:8px;">
              <button class="btn" style="background:var(--purple);width:100%;" type="submit">🔑 Reset Password</button>
            </form>
            <form method="POST" action="/staff/${s.id}/status">
              <input type="hidden" name="status" value="${s.status === 'suspended' ? 'active' : 'suspended'}" />
              <button class="btn ${s.status === 'suspended' ? 'green' : 'red'}" style="width:100%;" type="submit">
                ${s.status === 'suspended' ? '✅ Reactivate' : '🚫 Suspend'}
              </button>
            </form>` : ''}
        </div>
        <div>
          <div class="card" style="margin-bottom:16px;">
            <h3 style="font-size:14px;margin-bottom:12px;">Staff Details</h3>
            ${ctx.qvKeyValue({ Role: (RM[s.role_key] || {}).name || s.role_key, Phone: s.phone, Email: s.email, Position: s.position, ...Object.fromEntries(((RM[s.role_key] || {}).fields || []).map(([fk, fl]) => [fl, xo(s)[fk]])), 'Registered By': s.registered_by, 'Registered On': new Date(s.created_at).toLocaleDateString() })}
          </div>
          <div class="card">
            <h3 style="font-size:14px;margin-bottom:12px;">Recent Activity</h3>
            ${recentActivity.length ? recentActivity.map(r => `<div style="padding:8px 0;border-bottom:1px solid var(--border);font-size:12.5px;"><b>${escapeHtml(r.action)}</b> <span style="color:var(--mute);">· ${escapeHtml(r.module)} — ${new Date(r.created_at).toLocaleString()}</span></div>`).join('') : ctx.emptyState({ title: 'Babu ayyuka tukuna', message: '' })}
          </div>
        </div>
      </div>`;

    res.send(renderShell({ title: s.full_name, activeMenu: 'Staff', user: req.session.user, bodyHtml }));
  });

  // -------------------------------------------------------------------------
  // 11.4 EDIT STAFF
  // -------------------------------------------------------------------------
  app.get('/staff/:id/edit', ctx.requireAuth, ctx.requireRole('ctl', 'dct', 'ict'), (req, res) => {
    const s = db.prepare(`SELECT * FROM users WHERE id = ? AND role_key != 'inm'`).get(req.params.id);
    if (!s) return res.status(404).send('Not found');
    const roles = staffRoles().filter(r => r.role_key !== 'ctl');
    res.send(renderShell({
      title: 'Edit Staff', activeMenu: 'Staff', user: req.session.user,
      bodyHtml: `
        <a href="/staff/${s.id}" style="font-size:12.5px;color:var(--navy);">← Koma Profile</a>
        <div class="card" style="max-width:600px;margin-top:12px;">
          <h3 style="margin-bottom:14px;">✏️ Edit Staff — ${escapeHtml(s.full_name)}</h3>
          <form method="POST" action="/staff/${s.id}/edit">
            <div style="display:flex;gap:12px;margin-bottom:12px;">
              <div style="flex:1;"><label class="lbl">Full Name</label><input type="text" name="full_name" value="${escapeHtml(s.full_name || '')}" required class="inp" /></div>
              <div style="flex:1;"><label class="lbl">Role</label>
                <select name="role_key" class="inp">${roles.map(r => `<option value="${r.role_key}" ${s.role_key === r.role_key ? 'selected' : ''}>${escapeHtml(r.role_name)}</option>`).join('')}</select></div>
            </div>
            <div style="display:flex;gap:12px;margin-bottom:12px;">
              <div style="flex:1;"><label class="lbl">Phone (optional)</label><input type="text" name="phone" value="${escapeHtml(s.phone || '')}" class="inp" /></div>
              <div style="flex:1;"><label class="lbl">Email (optional)</label><input type="email" name="email" value="${escapeHtml(s.email || '')}" class="inp" /></div>
            </div>
            ${roleFieldsHtml(s.role_key, xo(s))}
            <div style="margin-bottom:16px;"><label class="lbl">Position</label><input type="text" name="position" value="${escapeHtml(s.position || '')}" class="inp" /></div>
            <button class="btn orange" type="submit">Ajiye Canje-canje</button>
          </form>
        </div>
        <style>.lbl{font-size:12.5px;font-weight:600;display:block;margin-bottom:6px;}.inp{width:100%;padding:9px;border:1px solid var(--border);border-radius:8px;}</style>`,
    }));
  });

  app.post('/staff/:id/edit', ctx.requireAuth, ctx.requireRole('ctl', 'dct', 'ict'), (req, res) => {
    try {
      const { role_key } = req.body;
      const cur = db.prepare(`SELECT * FROM users WHERE id = ? AND role_key != 'inm'`).get(req.params.id);
      if (!cur) return res.redirect('/staff');
      const newRole = cur.role_key === 'ctl' ? 'ctl' : role_key;
      if (!RM[newRole] || newRole === 'inm' || (newRole === 'ctl' && cur.role_key !== 'ctl')) return ctx.ui.fail(req, res, 'Please choose a valid staff role.', `/staff/${cur.id}/edit`);
      const full_name = ctx.nul(req.body.full_name);
      if (!full_name) return ctx.ui.fail(req, res, 'Please enter the full name.', `/staff/${cur.id}/edit`);
      const email = ctx.nul(req.body.email), phone = ctx.nul(req.body.phone);
      if (!email && !phone) return ctx.ui.fail(req, res, 'Give at least an email or a phone number.', `/staff/${cur.id}/edit`);
      db.prepare(`UPDATE users SET full_name=?, role_key=?, phone=?, email=?, position=?, extra_json=?, updated_at=CURRENT_TIMESTAMP WHERE id = ?`)
        .run(full_name, newRole, phone, email ? email.toLowerCase() : null, ctx.nul(req.body.position), collectExtra(req.body, newRole), cur.id);
      logAudit({ user: req.session.user, module: 'Staff Management', action: 'Staff Updated', record_ref: cur.display_id });
      res.redirect(`/staff/${cur.id}`);
    } catch (e) { return ctx.ui.fail(req, res, ctx.friendlyDbError(e), `/staff/${req.params.id}/edit`); }
  });

  // -------------------------------------------------------------------------
  // 11.5 SUSPEND / REACTIVATE
  // -------------------------------------------------------------------------
  app.post('/staff/:id/status', ctx.requireAuth, ctx.requireRole('ctl', 'dct', 'ict'), (req, res) => {
    const s = db.prepare(`SELECT * FROM users WHERE id = ? AND role_key != 'inm'`).get(req.params.id);
    if (!s) return res.redirect('/staff');
    if (s.role_key === 'ctl') return res.status(400).send('The Controller account cannot be suspended.');
    db.prepare(`UPDATE users SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(req.body.status, s.id);
    logAudit({ user: req.session.user, module: 'Staff Management', action: `Staff ${req.body.status === 'suspended' ? 'Suspended' : 'Reactivated'}`, record_ref: s.display_id, old_value: s.status, new_value: req.body.status });
    res.redirect(`/staff/${s.id}`);
  });

  // -------------------------------------------------------------------------
  // 11.6 RESET PASSWORD (GM / Head of ICT)
  // -------------------------------------------------------------------------
  app.post('/staff/:id/reset-password', ctx.requireAuth, ctx.requireRole('ctl', 'dct', 'ict'), (req, res) => {
    const s = db.prepare(`SELECT * FROM users WHERE id = ? AND role_key != 'inm'`).get(req.params.id);
    if (!s) return res.redirect('/staff');
    const tempPassword = genTempPassword();
    db.prepare(`UPDATE users SET password_hash = ?, must_change_pw = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(bcrypt.hashSync(tempPassword, 10), s.id);
    logAudit({ user: req.session.user, module: 'Staff Management', action: 'Password Reset', record_ref: s.display_id });

    res.send(renderShell({
      title: 'Password Reset', activeMenu: 'Staff', user: req.session.user,
      bodyHtml: `
        <div class="card" style="max-width:420px;margin:40px auto;text-align:center;">
          <div style="font-size:36px;">🔑</div>
          <h3 style="margin:10px 0;">An Sake Saita Password</h3>
          <p style="font-size:13px;color:var(--mute);margin-bottom:16px;">Ba da wannan ga ${escapeHtml(s.full_name)} — ba za a sake nuna shi ba.</p>
          <div style="background:#111;color:#0f0;padding:14px;border-radius:8px;font-family:monospace;font-size:13px;margin-bottom:16px;">
            New Temp Password: ${tempPassword}
          </div>
          <a href="/staff/${s.id}" class="btn orange">Koma Profile</a>
        </div>`,
    }));
  });

  // -------------------------------------------------------------------------
  // 11.7 QUICK VIEW — 'staff'
  // -------------------------------------------------------------------------
  ctx.registerQuickView('staff', (id) => {
    const s = db.prepare(`SELECT * FROM users WHERE id = ? AND role_key != 'inm'`).get(id);
    if (!s) return `<div class="qv-loading">Ba a sami staff ba.</div>`;
    return `
      <div style="text-align:center;margin-bottom:14px;">
        ${s.photo_path ? `<img src="${s.photo_path}" style="width:70px;height:70px;object-fit:cover;border-radius:50%;margin-bottom:8px;" />`
          : `<div style="width:70px;height:70px;border-radius:50%;background:var(--teal);color:#fff;display:flex;align-items:center;justify-content:center;font-size:24px;font-weight:800;margin:0 auto 8px;">${(s.full_name || '?').charAt(0).toUpperCase()}</div>`}
        <div style="font-weight:700;">${escapeHtml(s.full_name)}</div>
        <div style="font-size:12px;color:var(--mute);text-transform:capitalize;">${escapeHtml(((RM[s.role_key] || {}).name || s.role_key || ''))}</div>
      </div>
      ${ctx.qvKeyValue({ Phone: s.phone, Email: s.email, Position: s.position, Status: s.status })}
      <a href="/staff/${s.id}" class="btn orange" style="display:block;text-align:center;margin-top:14px;">Buɗe Cikakken Profile →</a>`;
  });
};

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, s => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[s]));
}
