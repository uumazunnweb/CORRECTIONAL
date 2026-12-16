/* ============================================================================
   CUSTODY — SECTION 7: UNIVERSAL QUICK VIEW PANEL ENGINE
   ----------------------------------------------------------------------------
   Frontend (sliding panel UI + JS) was added directly into Section 1's
   shared shell, since EVERY page needs it available. This file is the
   BACKEND half: a pluggable registry so any future section (Inmates, Staff,
   Cell Blocks, Welfare, Documents, etc.) can register its own Quick View
   without ever touching this file again.

   Usage from any other section:
     ctx.registerQuickView('inm', (id) => {
       const row = db.prepare('SELECT * FROM users WHERE id=?').get(id);
       return ctx.qvKeyValue({ 'Full Name': row.full_name, 'Phone': t.phone, ... });
     });

   Then anywhere in HTML:
     ${ctx.qvTrigger('inmate', inmate.id, inmate.full_name)}
   ...renders a clickable link that slides the panel open via /qv/inmate/:id
============================================================================ */

module.exports = function (app, ctx) {
  const { db } = ctx;

  ctx.quickViewHandlers = {};

  // Sections call this once to register how their record type should render
  // inside the Quick View panel. handlerFn(id, req) must return an HTML string.
  ctx.registerQuickView = function (type, handlerFn) {
    ctx.quickViewHandlers[type] = handlerFn;
  };

  // Helper: renders a clean label/value list — the most common Quick View layout
  ctx.qvKeyValue = function (obj) {
    return Object.entries(obj)
      .map(([k, v]) => `<div class="qv-row"><span class="k">${escapeHtml(k)}</span><span class="v">${v === null || v === undefined || v === '' ? '—' : escapeHtml(v)}</span></div>`)
      .join('');
  };

  // Helper: generates the clickable trigger used inside tables/lists elsewhere
  ctx.qvTrigger = function (type, id, label) {
    return `<a href="#" onclick="openQuickView('/qv/${type}/${id}', '${escapeHtml(label).replace(/'/g, "\\'")}'); return false;" style="color:var(--navy);font-weight:600;">${escapeHtml(label)}</a>`;
  };

  // -------------------------------------------------------------------------
  // 7.1 GENERIC DISPATCH ROUTE — every registered type is served from here
  // -------------------------------------------------------------------------
  app.get('/qv/:type/:id', ctx.requireAuth, (req, res) => {
    const { type, id } = req.params;
    const handler = ctx.quickViewHandlers[type];
    if (!handler) {
      return res.send(`<div class="qv-loading">Wannan Quick View ("${escapeHtml(type)}") tukuna ba a gina shi ba.</div>`);
    }
    try {
      const html = handler(id, req);
      res.send(html || `<div class="qv-loading">Babu bayani.</div>`);
    } catch (err) {
      res.send(`<div class="qv-loading">Kuskure: ${escapeHtml(err.message)}</div>`);
    }
  });

  // -------------------------------------------------------------------------
  // 7.2 BUILT-IN DEMO HANDLERS — proves the engine works end-to-end today,
  // using data that already exists (users + audit_logs)
  // -------------------------------------------------------------------------
  ctx.registerQuickView('user', (id, req) => {
    const u = db.prepare(`SELECT * FROM users WHERE id = ?`).get(id);
    if (!u) return `<div class="qv-loading">Ba a sami user ba.</div>`;
    if (u.role_key === 'inm' && !ctx.canAccessModule(req.session.user, 'inmates')) return `<div class="qv-loading">You are not allowed to view this record.</div>`;
    return `
      <div style="text-align:center;margin-bottom:14px;">
        <div style="width:64px;height:64px;border-radius:50%;background:var(--navy);color:#fff;display:flex;align-items:center;justify-content:center;font-size:22px;font-weight:800;margin:0 auto 8px;">
          ${(u.full_name || u.email || '?').charAt(0).toUpperCase()}
        </div>
        <div style="font-weight:700;">${escapeHtml(u.full_name || '—')}</div>
        <div style="font-size:12px;color:var(--mute);">${escapeHtml(u.display_id || '')}</div>
      </div>
      ${ctx.qvKeyValue({
        Role: (ctx.ROLE_META[u.role_key] || {}).name || u.role_key, Status: u.status, Email: u.email, Phone: u.phone,
        Position: u.position, 'Created': new Date(u.created_at).toLocaleDateString(),
      })}
      <div style="margin-top:16px;">
        ${ctx.statusBadge(u.status)}
      </div>
      <a href="/tag/user/${u.id}" target="_blank" class="btn" style="display:block;text-align:center;margin-top:14px;background:var(--teal);">🏷️ Print ID Tag / QR</a>`;
  });

  ctx.registerQuickView('audit', (id) => {
    const r = db.prepare(`SELECT * FROM audit_logs WHERE id = ?`).get(id);
    if (!r) return `<div class="qv-loading">Ba a sami rikodin ba.</div>`;
    return ctx.qvKeyValue({
      Module: r.module, Action: r.action, User: r.user_name, Role: r.user_role,
      'Record Ref': r.record_ref, Status: r.status, IP: r.ip_address,
      When: new Date(r.created_at).toLocaleString(),
    });
  });

  ctx.registerQuickView('notification', (id) => {
    const n = db.prepare(`SELECT * FROM notifications WHERE id = ?`).get(id);
    if (!n) return `<div class="qv-loading">Ba a sami sanarwa ba.</div>`;
    return `
      <h3 style="margin-bottom:8px;">${escapeHtml(n.subject)}</h3>
      <p style="color:var(--mute);margin-bottom:14px;">${escapeHtml(n.message)}</p>
      ${ctx.qvKeyValue({ Priority: n.priority, 'Target Group': n.target_group, 'Sent By': n.sent_by, When: new Date(n.created_at).toLocaleString() })}`;
  });
};

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, s => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[s]));
}
