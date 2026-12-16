/* ============================================================================
   CUSTODY — SECTION 3: AUTHENTICATION, IDENTITY MANAGEMENT & SYSTEM SECURITY
   ----------------------------------------------------------------------------
   Frontend (forms/pages) + Backend (routes/logic) combined in this one file,
   per project convention. Provides:
     - POST /login                  (single unified login for every role)
     - GET/POST /change-password    (mandatory first-login password change)
     - GET/POST /controller/complete-profile (mandatory Controller profile completion)
     - GET/POST /controller/edc-password/setup (mandatory EDC password + recovery key)
     - GET  /logout
     - GET/POST /forgot-password
     - GET  /dashboard  (delegator — shows a placeholder until Section 6
                          registers ctx.renderDashboard; avoids route clashes)
     - Bootstrap Controller of Corrections account, auto-seeded on first run
     - Failed-login lockout, login history, immutable audit logging
     - ctx.requireAuth / ctx.requireRole   — reusable middleware for every
       other section to protect its own routes
============================================================================ */

const bcrypt = require('bcryptjs');
const crypto = require('crypto');

module.exports = function (app, ctx) {
  const { db, BRAND, renderShell, logAudit, nextNumber } = ctx;

  // -------------------------------------------------------------------------
  // 3.1 SCHEMA EXTENSIONS (safe to run every boot — ignores "duplicate column")
  // -------------------------------------------------------------------------
  const addColumn = (table, def) => { try { db.exec(`ALTER TABLE ${table} ADD COLUMN ${def}`); } catch (e) { /* already exists */ } };
  addColumn('users', `position TEXT`);
  addColumn('users', `alt_email TEXT`);
  addColumn('users', `failed_login_count INTEGER NOT NULL DEFAULT 0`);
  addColumn('users', `locked_until TEXT`);
  addColumn('users', `edc_recovery_key_hash TEXT`);

  db.exec(`
    CREATE TABLE IF NOT EXISTS login_history (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     INTEGER,
      identifier  TEXT,
      ip_address  TEXT,
      user_agent  TEXT,
      login_time  TEXT DEFAULT CURRENT_TIMESTAMP,
      logout_time TEXT,
      status      TEXT
    );
  `);

  // -------------------------------------------------------------------------
  // 3.2 BOOTSTRAP GENERAL MANAGER ACCOUNT (SRS 3.5) — seeded once
  // -------------------------------------------------------------------------
  // Top admin (Controller of Corrections) comes from environment variables: GM_EMAIL and GM_PASSWORD.
  // No password is stored in the code. If GM_PASSWORD is missing, a random one is generated and printed ONCE.
  const topAdminExists = db.prepare(`SELECT id FROM users WHERE role_key = 'ctl' LIMIT 1`).get();
  if (!topAdminExists) {
    const email = ctx.nul(process.env.GM_EMAIL) || 'controller@example.com';
    let password = process.env.GM_PASSWORD;
    let generated = false;
    if (!password) { password = 'Ctl@' + crypto.randomBytes(6).toString('hex'); generated = true; }
    const displayId = nextNumber('CTL');
    db.prepare(`
      INSERT INTO users (display_id, full_name, email, password_hash, role_key, status, must_change_pw, profile_complete)
      VALUES (?, NULL, ?, ?, 'ctl', 'active', 1, 0)
    `).run(displayId, email.toLowerCase(), bcrypt.hashSync(password, 10));
    console.log(`[CUSTODY] Top admin (Controller of Corrections) created: ${email} — registration no. ${displayId}`);
    if (!process.env.GM_EMAIL) console.log('[CUSTODY] GM_EMAIL is not set: using controller@example.com. Set GM_EMAIL in the environment.');
    if (generated) {
      console.log('[CUSTODY] ================================================================');
      console.log(`[CUSTODY] GM_PASSWORD was not set. One-time generated password: ${password}`);
      console.log('[CUSTODY] Copy it now. It is shown only once and must be changed at first login.');
      console.log('[CUSTODY] ================================================================');
    }
  }

  // -------------------------------------------------------------------------
  // 3.3 SHARED MIDDLEWARE — exported so every other section can protect routes
  // -------------------------------------------------------------------------
  ctx.requireAuth = function (req, res, next) {
    if (!req.session || !req.session.user) return res.redirect('/login?error=' + encodeURIComponent('Da fatan za a shiga (login) tukuna.'));
    next();
  };
  ctx.requireRole = function (...roles) {
    return (req, res, next) => {
      if (!req.session || !req.session.user) return res.redirect('/login');
      if (!roles.includes(req.session.user.role_key)) {
        return res.status(403).send(renderShell({
          title: 'Access Denied', user: req.session.user,
          bodyHtml: `<div class="card"><h3 style="color:var(--red)">🚫 Ba ka da izinin shiga wannan sashe.</h3></div>`,
        }));
      }
      next();
    };
  };
  // Force mandatory onboarding steps before any other page is reachable
  ctx.requireOnboardingComplete = function (req, res, next) {
    const u = req.session.user;
    if (!u) return res.redirect('/login');
    const fresh = db.prepare(`SELECT * FROM users WHERE id = ?`).get(u.id);
    if (!fresh || fresh.status !== 'active') return res.redirect('/login?error=' + encodeURIComponent('Account ɗinka ba mai aiki bane a yanzu.'));
    if (fresh.must_change_pw) return res.redirect('/change-password');
    if (fresh.role_key === 'ctl' && !fresh.profile_complete) return res.redirect('/controller/complete-profile');
    if (fresh.role_key === 'ctl' && !fresh.edc_password_hash) return res.redirect('/controller/edc-password/setup');
    next();
  };

  function passwordPolicyErrors(pw) {
    const errs = [];
    if (!pw || pw.length < 8) errs.push('Aƙalla haruffa 8');
    if (!/[A-Z]/.test(pw)) errs.push('Aƙalla babban harafi guda (A-Z)');
    if (!/[a-z]/.test(pw)) errs.push('Aƙalla ƙaramin harafi guda (a-z)');
    if (!/[0-9]/.test(pw)) errs.push('Aƙalla lamba guda (0-9)');
    if (!/[^A-Za-z0-9]/.test(pw)) errs.push('Aƙalla alama guda (misali ! @ # $)');
    return errs;
  }

  function simplePage({ title, user, bodyHtml }) {
    return renderShell({ title, user, bodyHtml: `<div class="card" style="max-width:480px;margin:40px auto;">${bodyHtml}</div>` });
  }

  // -------------------------------------------------------------------------
  // 3.4 LOGIN (POST) — single unified portal for every role (SRS 3.2 / 3.3)
  // -------------------------------------------------------------------------
  app.post('/login', (req, res) => {
    const identifier = String((req.body && req.body.identifier) || '').trim();
    const password = req.body && req.body.password;
    const ip = req.ip;
    const ua = req.get('user-agent') || '';

    if (!identifier || !password) {
      return res.redirect('/login?error=' + encodeURIComponent('Da fatan za a cika dukkan filayen.'));
    }

    const user = db.prepare(`
      SELECT * FROM users WHERE LOWER(email) = LOWER(?) OR phone = ? OR UPPER(display_id) = UPPER(?) LIMIT 1
    `).get(identifier, identifier, identifier);

    const fail = (msg, uid = null) => {
      db.prepare(`INSERT INTO login_history (user_id, identifier, ip_address, user_agent, status) VALUES (?, ?, ?, ?, 'failed')`).run(uid, identifier, ip, ua);
      logAudit({ module: 'Authentication', action: 'Failed Login', record_ref: identifier, ip, status: 'failed' });
      return res.redirect('/login?error=' + encodeURIComponent(msg));
    };

    if (!user) return fail('Login ID ko password ba daidai ba ne.');
    if (user.role_key === 'inm' && !user.password_hash) return fail('Inmates do not log in to this system.', user.id);

    if (user.locked_until && new Date(user.locked_until) > new Date()) {
      return fail('An kulle account ɗinka na ɗan lokaci saboda yawan gwaji. Sake gwadawa daga baya.', user.id);
    }
    if (user.status !== 'active') {
      return fail(`Account ɗinka yana da matsayi: ${user.status}. Tuntuɓi Controller/ICT.`, user.id);
    }

    const ok = user.password_hash && bcrypt.compareSync(password, user.password_hash);
    if (!ok) {
      const attempts = (user.failed_login_count || 0) + 1;
      let lockedUntil = null;
      if (attempts >= 5) lockedUntil = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      db.prepare(`UPDATE users SET failed_login_count = ?, locked_until = ? WHERE id = ?`).run(attempts, lockedUntil, user.id);
      return fail(lockedUntil ? 'An kulle account ɗinka bayan gwaji 5 da suka kasa. Sake gwadawa bayan minti 15.' : 'Login ID ko password ba daidai ba ne.', user.id);
    }

    // Success — reset counters, create session, record history
    db.prepare(`UPDATE users SET failed_login_count = 0, locked_until = NULL WHERE id = ?`).run(user.id);
    req.session.user = {
      id: user.id, display_id: user.display_id, full_name: user.full_name,
      email: user.email, role_key: user.role_key,
    };
    const histResult = db.prepare(`INSERT INTO login_history (user_id, identifier, ip_address, user_agent, status) VALUES (?, ?, ?, ?, 'success')`).run(user.id, identifier, ip, ua);
    req.session.loginHistoryId = histResult.lastInsertRowid;
    logAudit({ user: req.session.user, module: 'Authentication', action: 'Login', record_ref: user.display_id, ip });

    // Determine mandatory next step (SRS 3.6 / 3.7 / 3.8)
    let next = '/dashboard';
    if (user.must_change_pw) next = '/change-password';
    else if (user.role_key === 'ctl' && !user.profile_complete) next = '/controller/complete-profile';
    else if (user.role_key === 'ctl' && !user.edc_password_hash) next = '/controller/edc-password/setup';

    res.redirect('/loading?next=' + encodeURIComponent(next));
  });

  // -------------------------------------------------------------------------
  // 3.5 MANDATORY PASSWORD CHANGE (SRS 3.6)
  // -------------------------------------------------------------------------
  app.get('/change-password', ctx.requireAuth, (req, res) => {
    const error = req.query.error ? `<p style="color:var(--red);font-size:13px;margin-bottom:12px;">${req.query.error}</p>` : '';
    res.send(simplePage({
      title: 'Change Password', user: req.session.user,
      bodyHtml: `
        <h3>🔒 Dole ne a canza password</h3>
        <p style="color:var(--mute);font-size:13px;margin:8px 0 16px;">Wannan shine loginka na farko, ko Controller ya sake password ɗinka. Da fatan a saita sabon password.</p>
        ${error}
        <form method="POST" action="/change-password">
          <div class="field"><label>Current / Temporary Password</label><input type="password" name="current_password" required style="width:100%;padding:9px;border:1px solid var(--border);border-radius:8px;margin-bottom:12px;" /></div>
          <div class="field"><label>New Password</label><input type="password" name="new_password" required style="width:100%;padding:9px;border:1px solid var(--border);border-radius:8px;margin-bottom:12px;" /></div>
          <div class="field"><label>Confirm New Password</label><input type="password" name="confirm_password" required style="width:100%;padding:9px;border:1px solid var(--border);border-radius:8px;margin-bottom:16px;" /></div>
          <p style="font-size:11.5px;color:var(--mute);margin-bottom:14px;">Password dole ya kunshi: aƙalla haruffa 8, babban harafi, ƙaramin harafi, lamba, da alama (misali !@#$).</p>
          <button class="btn orange" type="submit">Canza Password</button>
        </form>`,
    }));
  });

  app.post('/change-password', ctx.requireAuth, (req, res) => {
    const { current_password, new_password, confirm_password } = req.body;
    const user = db.prepare(`SELECT * FROM users WHERE id = ?`).get(req.session.user.id);

    if (!bcrypt.compareSync(current_password || '', user.password_hash)) {
      return res.redirect('/change-password?error=' + encodeURIComponent('Current password ba daidai ba ne.'));
    }
    if (new_password !== confirm_password) {
      return res.redirect('/change-password?error=' + encodeURIComponent('Sabon password da confirmation din basu daidaita ba.'));
    }
    const errs = passwordPolicyErrors(new_password);
    if (errs.length) {
      return res.redirect('/change-password?error=' + encodeURIComponent('Password bai cika ka\'idoji ba: ' + errs.join(', ')));
    }

    db.prepare(`UPDATE users SET password_hash = ?, must_change_pw = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
      .run(bcrypt.hashSync(new_password, 10), user.id);
    logAudit({ user: req.session.user, module: 'Authentication', action: 'Password Change', record_ref: user.display_id });

    let next = '/dashboard';
    if (user.role_key === 'ctl' && !user.profile_complete) next = '/controller/complete-profile';
    else if (user.role_key === 'ctl' && !user.edc_password_hash) next = '/controller/edc-password/setup';
    res.redirect(next);
  });

  // -------------------------------------------------------------------------
  // 3.6 MANDATORY Controller PROFILE COMPLETION (SRS 3.7)
  // -------------------------------------------------------------------------
  app.get('/controller/complete-profile', ctx.requireAuth, ctx.requireRole('ctl'), (req, res) => {
    res.send(simplePage({
      title: 'Complete Profile', user: req.session.user,
      bodyHtml: `
        <h3>👤 Kammala Profile ɗinka (Controller of Corrections)</h3>
        <p style="color:var(--mute);font-size:13px;margin:8px 0 16px;">Kafin ka shiga dashboard, dole ne ka cika bayanan ka.</p>
        <form method="POST" action="/controller/complete-profile">
          <div class="field"><label>Full Name</label><input type="text" name="full_name" required style="width:100%;padding:9px;border:1px solid var(--border);border-radius:8px;margin-bottom:12px;" /></div>
          <div class="field"><label>Official Position</label><input type="text" name="position" required placeholder="Controller of Corrections" style="width:100%;padding:9px;border:1px solid var(--border);border-radius:8px;margin-bottom:12px;" /></div>
          <div class="field"><label>Phone Number (optional)</label><input type="text" name="phone" style="width:100%;padding:9px;border:1px solid var(--border);border-radius:8px;margin-bottom:12px;" /></div>
          <div class="field"><label>Alternate Email (Optional)</label><input type="email" name="alt_email" style="width:100%;padding:9px;border:1px solid var(--border);border-radius:8px;margin-bottom:16px;" /></div>
          <button class="btn orange" type="submit">Kammala Profile</button>
        </form>`,
    }));
  });

  app.post('/controller/complete-profile', ctx.requireAuth, ctx.requireRole('ctl'), (req, res) => {
    const { full_name, position, phone, alt_email } = req.body;
    try {
      db.prepare(`
        UPDATE users SET full_name = ?, position = ?, phone = ?, alt_email = ?, profile_complete = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?
      `).run(ctx.nul(full_name), ctx.nul(position), ctx.nul(phone), ctx.nul(alt_email), req.session.user.id);
    } catch (e) { return ctx.ui.fail(req, res, ctx.friendlyDbError(e), '/controller/complete-profile'); }
    req.session.user.full_name = full_name;
    logAudit({ user: req.session.user, module: 'Authentication', action: 'Controller Profile Completed', record_ref: req.session.user.display_id });
    res.redirect('/controller/edc-password/setup');
  });

  // -------------------------------------------------------------------------
  // 3.7 ENTERPRISE DATA CENTER PASSWORD INITIALIZATION (SRS 3.8 / 5.3 / 5.5)
  // -------------------------------------------------------------------------
  app.get('/controller/edc-password/setup', ctx.requireAuth, ctx.requireRole('ctl'), (req, res) => {
    const error = req.query.error ? `<p style="color:var(--red);font-size:13px;margin-bottom:12px;">${req.query.error}</p>` : '';
    res.send(simplePage({
      title: 'Enterprise Data Center Setup', user: req.session.user,
      bodyHtml: `
        <h3>🛡️ Saita Enterprise Data Center Password</h3>
        <p style="color:var(--mute);font-size:13px;margin:8px 0 16px;">Wannan password daban yake da password na login ɗinka. Zai zama dole don shiga Enterprise Data Center.</p>
        ${error}
        <form method="POST" action="/controller/edc-password/setup">
          <div class="field"><label>EDC Password</label><input type="password" name="edc_password" required style="width:100%;padding:9px;border:1px solid var(--border);border-radius:8px;margin-bottom:12px;" /></div>
          <div class="field"><label>Confirm EDC Password</label><input type="password" name="confirm_password" required style="width:100%;padding:9px;border:1px solid var(--border);border-radius:8px;margin-bottom:16px;" /></div>
          <p style="font-size:11.5px;color:var(--mute);margin-bottom:14px;">Aƙalla haruffa 8, babban harafi, ƙaramin harafi, lamba, da alama.</p>
          <button class="btn orange" type="submit">Ƙirƙiri EDC Password</button>
        </form>`,
    }));
  });

  app.post('/controller/edc-password/setup', ctx.requireAuth, ctx.requireRole('ctl'), (req, res) => {
    const { edc_password, confirm_password } = req.body;
    if (edc_password !== confirm_password) return res.redirect('/controller/edc-password/setup?error=' + encodeURIComponent('Password ɗin basu daidaita ba.'));
    const errs = passwordPolicyErrors(edc_password);
    if (errs.length) return res.redirect('/controller/edc-password/setup?error=' + encodeURIComponent('Bai cika ka\'idoji ba: ' + errs.join(', ')));

    const recoveryKey = `EDC-${crypto.randomBytes(2).toString('hex').toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    db.prepare(`UPDATE users SET edc_password_hash = ?, edc_recovery_key_hash = ? WHERE id = ?`)
      .run(bcrypt.hashSync(edc_password, 10), bcrypt.hashSync(recoveryKey, 10), req.session.user.id);
    logAudit({ user: req.session.user, module: 'Authentication', action: 'EDC Password Created', record_ref: req.session.user.display_id });

    res.send(simplePage({
      title: 'EDC Recovery Key', user: req.session.user,
      bodyHtml: `
        <h3 style="color:var(--green);">✅ An ƙirƙiri EDC Password</h3>
        <p style="font-size:13px;color:var(--mute);margin:10px 0;">Ga Recovery Key ɗinka. <b>Zai bayyana SAU DAYA KAWAI</b> — ajiye shi a wuri mai aminci (buga shi ko rubuta a takarda). Ba za a sake nuna maka shi ba.</p>
        <div style="background:#111;color:#0f0;padding:16px;border-radius:8px;font-family:monospace;font-size:15px;text-align:center;letter-spacing:1px;margin:16px 0;">${recoveryKey}</div>
        <a class="btn orange" href="/dashboard">Na Ajiye Shi — Ci Gaba zuwa Dashboard</a>`,
    }));
  });

  // -------------------------------------------------------------------------
  // 3.8 FORGOT PASSWORD (basic self-service request; real email delivery is
  // wired up once Section 20/23 configure SMTP — for now it logs the request
  // for the Controller/ICT officer to action manually, which keeps it fully usable)
  // -------------------------------------------------------------------------
  app.get('/forgot-password', (req, res) => {
    const notice = req.query.notice ? `<p style="color:var(--green);font-size:13px;margin-bottom:12px;">${req.query.notice}</p>` : '';
    res.send(simplePage({
      title: 'Forgot Password', user: null,
      bodyHtml: `
        <h3>🔑 Manta Password?</h3>
        <p style="color:var(--mute);font-size:13px;margin:8px 0 16px;">Shigar da Email, Phone ko Lambar Rijista ɗinka. Za a aika buƙatarka zuwa ga Controller/ICT domin sake saita password ɗinka.</p>
        ${notice}
        <form method="POST" action="/forgot-password">
          <input type="text" name="identifier" placeholder="Email / Phone / Registration No." required style="width:100%;padding:9px;border:1px solid var(--border);border-radius:8px;margin-bottom:16px;" />
          <button class="btn orange" type="submit">Aika Buƙata</button>
        </form>
        <p style="margin-top:14px;"><a href="/login" style="color:var(--navy);font-size:13px;">← Koma Login</a></p>`,
    }));
  });

  app.post('/forgot-password', (req, res) => {
    const { identifier } = req.body;
    const user = db.prepare(`SELECT * FROM users WHERE LOWER(email) = LOWER(?) OR phone = ? OR UPPER(display_id) = UPPER(?)`).get(String(identifier || '').trim(), String(identifier || '').trim(), String(identifier || '').trim());
    if (user) {
      logAudit({ module: 'Authentication', action: 'Password Reset Requested', record_ref: user.display_id || user.email });
    }
    // Always show the same generic message whether or not the account exists (avoid account enumeration)
    res.redirect('/forgot-password?notice=' + encodeURIComponent('An karɓi buƙatarka. Controller/ICT za su tuntuɓe ka don sake saita password.'));
  });

  // -------------------------------------------------------------------------
  // 3.9 LOGOUT
  // -------------------------------------------------------------------------
  app.get('/logout', (req, res) => {
    if (req.session && req.session.user) {
      logAudit({ user: req.session.user, module: 'Authentication', action: 'Logout', record_ref: req.session.user.display_id });
      if (req.session.loginHistoryId) {
        db.prepare(`UPDATE login_history SET logout_time = CURRENT_TIMESTAMP WHERE id = ?`).run(req.session.loginHistoryId);
      }
    }
    req.session.destroy(() => res.redirect('/login'));
  });

  // -------------------------------------------------------------------------
  // 3.10 DASHBOARD DELEGATOR — Section 6 will set ctx.renderDashboard later.
  // Registering the route HERE (once) avoids duplicate-route conflicts while
  // still letting later sections supply the real dashboard content.
  // -------------------------------------------------------------------------
  app.get('/dashboard', ctx.requireAuth, ctx.requireOnboardingComplete, (req, res) => {
    if (typeof ctx.renderDashboard === 'function') return ctx.renderDashboard(req, res);
    res.send(renderShell({
      title: 'Dashboard', activeMenu: 'Dashboard', user: req.session.user,
      bodyHtml: `<div class="card"><h3>Barka da zuwa, ${req.session.user.full_name || req.session.user.email}!</h3>
        <p style="color:var(--mute);margin-top:8px;">An kammala shiga (login) cikin nasara ✅. Sashen Dashboard na ainihi (Section 6) tukun ba a gina shi ba.</p></div>`,
    }));
  });
};
