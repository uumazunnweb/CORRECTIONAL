/* ============================================================================
   CUSTODIAL CENTRE MS — SECTION 2: BRANDING, VISUAL IDENTITY & LOGIN/LOADING SCREENS
   ----------------------------------------------------------------------------
   This file owns everything purely visual/UI that Section 1 does not already
   provide as shared shell:
     - GET  /login            official enterprise login screen (form only —
                               the actual authentication POST is handled by
                               Section 3, this file just renders the UI)
     - GET  /loading          branded splash/loading screen (used as a
                               redirect target right after login, before the
                               dashboard finishes preparing data)
     - Theme toggle stub (light/dark) stored in a cookie, read by the shell
     - Reusable "empty state" component other sections can call via
       ctx.emptyState(...)
   Depends only on Section 1's ctx (db, BRAND, renderShell).
============================================================================ */

module.exports = function (app, ctx) {
  const { BRAND } = ctx;
  const c = BRAND.colors;

  // -------------------------------------------------------------------------
  // 2.1 LOGIN SCREEN
  // -------------------------------------------------------------------------
  app.get('/login', (req, res) => {
    if (req.session && req.session.user) return res.redirect('/dashboard');

    const errorMsg = req.query.error ? `<div class="alert error">${escapeHtml(req.query.error)}</div>` : '';
    const notice = req.query.notice ? `<div class="alert notice">${escapeHtml(req.query.notice)}</div>` : '';

    res.send(`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Login — ${BRAND.shortName}</title>
<link rel="manifest" href="/manifest.json" />
<meta name="theme-color" content="${c.navy}" />
<link rel="icon" href="/icon-192.png" />
<link rel="apple-touch-icon" href="/icon-192.png" />
<meta name="mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-capable" content="yes" />
<style>
  *{box-sizing:border-box;margin:0;padding:0;}
  body{
    font-family:${BRAND.font};
    background:linear-gradient(160deg, ${c.navy} 0%, ${c.navyDark} 100%);
    min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px;
  }
  .login-card{
    background:#fff;width:100%;max-width:420px;border-radius:16px;
    padding:38px 34px;box-shadow:0 20px 60px rgba(0,0,0,.35);
  }
  .login-card .logo-wrap{text-align:center;margin-bottom:14px;}
  .login-card img{width:78px;height:78px;object-fit:contain;}
  .login-card h1{font-size:16px;text-align:center;color:${c.navy};margin-top:10px;line-height:1.3;}
  .login-card p.motto{text-align:center;color:${c.textMute};font-size:12.5px;margin:6px 0 26px;font-style:italic;}
  .field{margin-bottom:16px;}
  .field label{display:block;font-size:12.5px;font-weight:600;color:${c.textMain};margin-bottom:6px;}
  .field input{width:100%;padding:11px 13px;border:1px solid ${c.border};border-radius:8px;font-size:14px;}
  .field input:focus{outline:none;border-color:${c.navy};}
  .pw-wrap{position:relative;}
  .pw-wrap button{position:absolute;right:10px;top:50%;transform:translateY(-50%);background:none;border:none;font-size:12px;color:${c.textMute};cursor:pointer;}
  .row-between{display:flex;justify-content:space-between;align-items:center;font-size:12.5px;margin:4px 0 22px;color:${c.textMute};}
  .row-between a{color:${c.navy};font-weight:600;}
  .btn-login{width:100%;padding:13px;border:none;border-radius:8px;background:${c.orange};color:#fff;font-weight:700;font-size:14.5px;cursor:pointer;}
  .btn-login:hover{opacity:.92;}
  .footer-note{text-align:center;font-size:11.5px;color:${c.textMute};margin-top:24px;}
  .alert{padding:10px 12px;border-radius:8px;font-size:12.5px;margin-bottom:16px;}
  .alert.error{background:#FCE8E8;color:${c.red};}
  .alert.notice{background:#E6F4EA;color:${c.green};}
  input[type=checkbox]{margin-right:6px;}
</style>
</head>
<body>
  <div class="login-card">
    <div class="logo-wrap"><img src="${BRAND.logo}" alt="logo" /></div>
    <h1>${BRAND.shortName}</h1>
    <p class="motto">${BRAND.motto}</p>

    ${errorMsg}${notice}

    <form method="POST" action="/login">
      <div class="field">
        <label>Email / Phone / Registration No.</label>
        <input type="text" name="identifier" placeholder="e.g. name@example.com or CMD/CTL/2026/000001" required autofocus />
      </div>
      <div class="field">
        <label>Password</label>
        <div class="pw-wrap">
          <input type="password" name="password" id="pw" placeholder="Enter your password" required />
          <button type="button" onclick="togglePw()">Show</button>
        </div>
      </div>
      <div class="row-between">
        <label><input type="checkbox" name="remember" /> Remember Me</label>
        <a href="/forgot-password">Forgot Password?</a>
      </div>
      <button class="btn-login" type="submit">Login</button>
    </form>
    <p class="footer-note">${BRAND.footer}</p>
  </div>
  <script>
    function togglePw(){
      const pw = document.getElementById('pw');
      pw.type = pw.type === 'password' ? 'text' : 'password';
    }
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
    }
  </script>
</body>
</html>`);
  });

  // -------------------------------------------------------------------------
  // 2.2 LOADING / SPLASH SCREEN
  // Redirect target used right after a successful login (Section 3 will
  // redirect here first, then this auto-forwards to /dashboard).
  // -------------------------------------------------------------------------
  app.get('/loading', (req, res) => {
    const next = req.query.next || '/dashboard';
    res.send(`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>Loading — ${BRAND.shortName}</title>
<style>
  *{margin:0;padding:0;box-sizing:border-box;}
  body{font-family:${BRAND.font};background:${c.navy};height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;color:#fff;}
  img{width:90px;margin-bottom:18px;animation:pulse 1.4s infinite ease-in-out;}
  h2{font-size:15px;font-weight:600;}
  p{font-size:12px;opacity:.75;margin-top:6px;}
  .spinner{margin-top:22px;width:34px;height:34px;border:3px solid rgba(255,255,255,.25);border-top-color:${c.orange};border-radius:50%;animation:spin .8s linear infinite;}
  @keyframes spin{to{transform:rotate(360deg);}}
  @keyframes pulse{0%,100%{opacity:1;}50%{opacity:.6;}}
</style>
</head>
<body>
  <img src="${BRAND.logo}" alt="logo" />
  <h2>${BRAND.shortName}</h2>
  <p>${BRAND.motto}</p>
  <div class="spinner"></div>
  <script>setTimeout(() => { window.location.href = ${JSON.stringify(next)}; }, 900);</script>
</body>
</html>`);
  });

  // -------------------------------------------------------------------------
  // 2.3 THEME TOGGLE (Light / Dark) — stored as cookie, read by the shell
  // -------------------------------------------------------------------------
  app.get('/theme/:mode', (req, res) => {
    const mode = req.params.mode === 'dark' ? 'dark' : 'light';
    res.cookie ? res.cookie('cs_theme', mode, { maxAge: 365 * 24 * 60 * 60 * 1000 }) : null;
    res.redirect(req.get('referer') || '/dashboard');
  });

  // -------------------------------------------------------------------------
  // 2.4 SHARED EMPTY-STATE COMPONENT (used by later sections)
  // ctx.emptyState({ title, message, actionLabel, actionHref })
  // -------------------------------------------------------------------------
  ctx.emptyState = function ({ title = 'No records found', message = '', actionLabel = null, actionHref = null }) {
    return `
      <div style="text-align:center;padding:50px 20px;color:${c.textMute};">
        <img src="${BRAND.logo}" style="width:52px;opacity:.35;margin-bottom:14px;" />
        <h3 style="color:${c.textMain};font-size:15px;margin-bottom:6px;">${escapeHtml(title)}</h3>
        <p style="font-size:13px;margin-bottom:16px;">${escapeHtml(message)}</p>
        ${actionLabel && actionHref ? `<a class="btn orange" href="${actionHref}">${escapeHtml(actionLabel)}</a>` : ''}
      </div>`;
  };

  // -------------------------------------------------------------------------
  // 2.5 SHARED STATUS BADGE HELPER (consistent colors app-wide, per SRS 2.20)
  // ctx.statusBadge('Active') -> colored <span>
  // -------------------------------------------------------------------------
  ctx.statusBadge = function (status) {
    const map = {
      active: 'green', occupied: 'green', paid: 'green', delivered: 'green', compliant: 'green', completed: 'green', released: 'green', approved: 'green', resolved: 'green', convicted: 'gray', enrolled: 'green', 'time out': 'gray', 'under maintenance': 'orange', open: 'orange', 'under review': 'orange', 'awaiting trial': 'orange', 'in custody': 'green', transferred: 'gray', good: 'green', fair: 'orange', poor: 'red', 'under repair': 'orange', disposed: 'gray',
      allocated: 'gray', pending: 'orange', reserved: 'orange', 'partially paid': 'orange',
      archived: 'gray', inactive: 'gray',
      suspended: 'red', overdue: 'red', 'non-compliant': 'red', failed: 'red',
    };
    const key = String(status || '').toLowerCase();
    const cls = map[key] || 'gray';
    return `<span class="badge ${cls}">${escapeHtml(status)}</span>`;
  };

  // -------------------------------------------------------------------------
  // 2.6 SHARED UI HELPERS (used by the rebuilt modules so every page matches)
  // -------------------------------------------------------------------------
  const esc = escapeHtml;
  ctx.esc = esc;
  const inpStyle = 'width:100%;padding:9px;border:1px solid var(--border);border-radius:8px;';
  ctx.ui = {
    esc,
    css: '<style>.lbl{font-size:12.5px;font-weight:600;display:block;margin-bottom:6px;}.inp{width:100%;padding:9px;border:1px solid var(--border);border-radius:8px;background:#fff;}.row{display:flex;gap:12px;margin-bottom:12px;flex-wrap:wrap;}.row>div{flex:1;min-width:150px;}th.h{text-align:left;padding:9px;border-bottom:2px solid var(--border);}td.c{padding:9px;border-bottom:1px solid var(--border);}</style>',
    // field(label, name, { type, value, required, options:[..] | [[v,l]..], rows, placeholder, hint })
    field(label, name, o = {}) {
      const v = o.value === undefined || o.value === null ? '' : o.value;
      let inner;
      if (o.options) {
        inner = `<select name="${name}" class="inp" ${o.required ? 'required' : ''}>${o.blank ? `<option value="">${esc(o.blank)}</option>` : ''}${o.options.map(x => { const [val, lab] = Array.isArray(x) ? x : [x, x]; return `<option value="${esc(val)}" ${String(v) === String(val) ? 'selected' : ''}>${esc(lab)}</option>`; }).join('')}</select>`;
      } else if (o.rows) {
        inner = `<textarea name="${name}" rows="${o.rows}" class="inp" ${o.required ? 'required' : ''}>${esc(v)}</textarea>`;
      } else {
        inner = `<input type="${o.type || 'text'}" name="${name}" value="${esc(v)}" class="inp" ${o.required ? 'required' : ''} ${o.placeholder ? `placeholder="${esc(o.placeholder)}"` : ''} ${o.step ? `step="${o.step}"` : ''} ${o.accept ? `accept="${o.accept}"` : ''} />`;
      }
      return `<div><label class="lbl">${esc(label)}${o.required ? ' *' : ''}</label>${inner}${o.hint ? `<div style="font-size:11px;color:var(--mute);margin-top:3px;">${esc(o.hint)}</div>` : ''}</div>`;
    },
    row(...cells) { return `<div class="row">${cells.join('')}</div>`; },
    table(headers, rows) {
      return `<div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:13px;"><thead><tr>${headers.map(h => `<th class="h">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td class="c">${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    },
    // Plain-language error page (HTTP 400)
    fail(req, res, message, back) {
      return res.status(400).send(ctx.renderShell({ title: 'Please check the form', user: req.session && req.session.user,
        bodyHtml: `<div class="card" style="max-width:520px;margin:40px auto;text-align:center;"><h3 style="color:var(--red)">Could not save</h3><p style="font-size:13px;margin:10px 0 16px;color:var(--mute);">${esc(message)}</p><a class="btn" href="${back || 'javascript:history.back()'}">Go back</a></div>` }));
    },
    // Wrap a route body: any database problem becomes a clear 400 message, never "Server Error"
    safe(fn) {
      return (req, res, next) => {
        try { return fn(req, res, next); }
        catch (e) { console.error('[CUSTODY] Route error', req.method, req.path, e.message); return ctx.ui.fail(req, res, ctx.friendlyDbError(e)); }
      };
    },
    inmateOptions() { return ctx.db.prepare(`SELECT id, display_id, full_name FROM users WHERE role_key='inm' AND status != 'released' ORDER BY full_name LIMIT 1000`).all().map(r => [r.id, `${r.full_name} (${r.display_id})`]); },
    blockOptions() { return ctx.db.prepare(`SELECT id, smart_number, block_name FROM cell_blocks ORDER BY block_name`).all().map(r => [r.id, `${r.block_name || ''} (${r.smart_number})`]); },
    today() { return new Date().toISOString().slice(0, 10); },
  };
  // multer 2.x upload factory: files go to UPLOADS_DIR with a prefix the file-serving route understands
  ctx.makeUpload = function (prefix, maxMb) {
    const multer = require('multer');
    const storage = multer.diskStorage({
      destination: (req, file, cb) => cb(null, ctx.UPLOADS_DIR),
      filename: (req, file, cb) => cb(null, `${prefix}-${Date.now()}-${Math.round(Math.random() * 1e6)}-${file.originalname.replace(/[^a-zA-Z0-9.\-_]/g, '_')}`),
    });
    return multer({ storage, limits: { fileSize: (maxMb || 5) * 1024 * 1024 } });
  };
};

// -----------------------------------------------------------------------------
// small local helper (no dependency needed)
// -----------------------------------------------------------------------------
function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, s => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[s]));
}
