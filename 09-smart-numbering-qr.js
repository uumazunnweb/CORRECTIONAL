/* ============================================================================
   CUSTODY — SECTION 9: SMART NUMBERING & QR CODE SYSTEM
   ----------------------------------------------------------------------------
   Frontend + Backend combined. Smart Numbering itself already exists as
   ctx.nextNumber() from Section 1 (used by every module). This file adds the
   QR layer on top of it:
     - ctx.registerQR(type, fn)  — pluggable registry (same pattern as Quick
       View) so any future section can make its records QR-taggable without
       touching this file again
     - GET /tag/:type/:id        printable ID / smart-tag card with embedded
       QR code (encodes a verification link)
     - GET /verify/:type/:id     scan-landing page — shows a clear VALID /
       NOT FOUND result and logs every verification for the audit trail
============================================================================ */

const QRCode = require('qrcode');

module.exports = function (app, ctx) {
  const { db, renderShell, logAudit, BRAND } = ctx;

  ctx.qrHandlers = {};

  // Sections register: fn(id) -> { code, title, subtitle, extra } | null
  ctx.registerQR = function (type, fn) {
    ctx.qrHandlers[type] = fn;
  };

  // -------------------------------------------------------------------------
  // 9.1 BUILT-IN HANDLERS — works today for users (staff and inmates) & cell blocks
  // -------------------------------------------------------------------------
  ctx.registerQR('user', (id, req) => {
    const u = db.prepare(`SELECT * FROM users WHERE id = ?`).get(id);
    if (!u) return null;
    if (u.role_key === 'inm') {
      // Inmate ID tag: inmate number, block and category only (no case details)
      if (req && req.session && !ctx.canAccessModule(req.session.user, 'inmates')) return null;
      const i = db.prepare(`SELECT i.category, c.block_name, c.cell_number FROM inmates i LEFT JOIN cell_blocks c ON c.id = i.cell_id WHERE i.user_id = ?`).get(u.id) || {};
      return { code: u.display_id, title: u.full_name, subtitle: `${i.category || '—'} · Block: ${i.block_name ? i.block_name + (i.cell_number ? ' / ' + i.cell_number : '') : 'Not assigned'}` };
    }
    return { code: u.display_id, title: u.full_name || u.email, subtitle: `${((ctx.ROLE_META[u.role_key] || {}).name || u.role_key)} · ${u.status}` };
  });

  ctx.registerQR('block', (id) => {
    const s = db.prepare(`SELECT * FROM cell_blocks WHERE id = ?`).get(id);
    if (!s) return null;
    return { code: s.smart_number, title: `${s.block_name || ''} ${s.cell_number || ''}`.trim(), subtitle: `${s.block_type} · Capacity ${s.capacity || 0}` };
  });

  // -------------------------------------------------------------------------
  // 9.2 PRINTABLE TAG / ID CARD
  // -------------------------------------------------------------------------
  app.get('/tag/:type/:id', ctx.requireAuth, async (req, res) => {
    const { type, id } = req.params;
    const handler = ctx.qrHandlers[type];
    const data = handler ? handler(id, req) : null;
    if (!data) {
      return res.send(renderShell({ title: 'Tag', user: req.session.user, bodyHtml: `<div class="card">${ctx.emptyState({ title: 'Ba a sami rikodin ba', message: `Babu "${escapeHtml(type)}" mai ID ${escapeHtml(id)}.` })}</div>` }));
    }

    const verifyUrl = `${req.protocol}://${req.get('host')}/verify/${type}/${id}`;
    let qrDataUrl;
    try {
      qrDataUrl = await QRCode.toDataURL(verifyUrl, { width: 240, margin: 1, color: { dark: BRAND.colors.navy, light: '#FFFFFF' } });
    } catch (e) {
      return res.status(500).send('QR generation failed: ' + e.message);
    }

    res.send(`<!DOCTYPE html>
<html><head><meta charset="UTF-8"><title>Tag — ${escapeHtml(data.title)}</title>
<style>
  body{font-family:${BRAND.font};background:#EEE;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;}
  .card{background:#fff;width:320px;border-radius:14px;padding:24px;text-align:center;box-shadow:0 10px 30px rgba(0,0,0,.15);border-top:6px solid ${BRAND.colors.navy};}
  .card img.logo{width:44px;margin-bottom:8px;}
  .card h4{font-size:11px;color:${BRAND.colors.textMute};letter-spacing:.5px;text-transform:uppercase;margin-bottom:2px;}
  .card h2{font-size:16px;color:${BRAND.colors.navy};margin-bottom:2px;}
  .card p{font-size:12px;color:${BRAND.colors.textMute};margin-bottom:14px;}
  .card img.qr{width:200px;height:200px;margin:8px 0;}
  .code{font-family:monospace;font-size:14px;letter-spacing:1px;font-weight:700;margin-top:10px;}
  .print-btn{margin-top:18px;padding:10px 20px;border:none;border-radius:8px;background:${BRAND.colors.orange};color:#fff;font-weight:700;cursor:pointer;}
  @media print{ body{background:#fff;} .print-btn{display:none;} .card{box-shadow:none;} }
</style></head>
<body>
  <div class="card">
    <img class="logo" src="${BRAND.logo}" />
    <h4>${escapeHtml(BRAND.shortName)}</h4>
    <h2>${escapeHtml(data.title)}</h2>
    <p>${escapeHtml(data.subtitle || '')}</p>
    <img class="qr" src="${qrDataUrl}" />
    <div class="code">${escapeHtml(data.code)}</div>
    <button class="print-btn" onclick="window.print()">🖨️ Print Tag</button>
  </div>
</body></html>`);
  });

  // -------------------------------------------------------------------------
  // 9.3 VERIFY (scan-landing page) — every scan is logged for audit purposes
  // -------------------------------------------------------------------------
  app.get('/verify/:type/:id', ctx.requireAuth, (req, res) => {
    const { type, id } = req.params;
    const handler = ctx.qrHandlers[type];
    const data = handler ? handler(id, req) : null;

    logAudit({
      user: req.session.user, module: 'Smart Numbering & QR', action: 'QR Verified',
      record_ref: data ? data.code : `${type}/${id}`, status: data ? 'success' : 'failed',
    });

    const bodyHtml = data ? `
      <div class="card" style="max-width:380px;margin:60px auto;text-align:center;">
        <div style="font-size:40px;">✅</div>
        <h2 style="color:var(--green);margin:10px 0 4px;">VALID</h2>
        <p style="color:var(--mute);font-size:13px;margin-bottom:16px;">Wannan rikodin an tabbatar da shi a tsarin cibiyar.</p>
        <div style="text-align:left;">${ctx.qvKeyValue({ Type: type, Code: data.code, Title: data.title, Detail: data.subtitle })}</div>
      </div>` : `
      <div class="card" style="max-width:380px;margin:60px auto;text-align:center;">
        <div style="font-size:40px;">❌</div>
        <h2 style="color:var(--red);margin:10px 0 4px;">NOT FOUND</h2>
        <p style="color:var(--mute);font-size:13px;">Ba a sami wannan rikodin a database ba. Yana yiwuwa QR ɗin karya ne ko an share rikodin.</p>
      </div>`;

    res.send(renderShell({ title: 'Verify', user: req.session.user, bodyHtml }));
  });
};

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, s => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[s]));
}
