/* ============================================================================
   CUSTODY -- SECTION 24: MOBILE / PWA UX UTILITIES
   ----------------------------------------------------------------------------
   Frontend + Backend combined. The installable PWA shell (manifest, icons,
   service worker) was set up in Section 2; the responsive off-canvas sidebar
   lives in Section 1's shared <style> block (added here as a Section-24
   contribution). This file adds:
     - GET /api/ping        lightweight endpoint the service worker / client
                             JS can poll to detect real connectivity
     - GET /mobile-help      short guide (Hausa) on installing the app on
                             Android/iOS home screen
============================================================================ */

module.exports = function (app, ctx) {
  const { renderShell } = ctx;

  app.get('/api/ping', (req, res) => {
    res.json({ ok: true, time: Date.now() });
  });

  app.get('/mobile-help', ctx.requireAuth, (req, res) => {
    const bodyHtml = '<h2>Shigar da App a Wayarka (Install on Phone)</h2>' +
      '<div class="card" style="max-width:560px;margin-top:16px;">' +
      '<h3 style="font-size:14px;margin-bottom:8px;">Android (Chrome)</h3>' +
      '<p style="font-size:13px;color:var(--mute);margin-bottom:16px;">Danna maballin "Install App" a saman shafi, ko bude Chrome menu (&#8942;) sannan zabi "Add to Home screen".</p>' +
      '<h3 style="font-size:14px;margin-bottom:8px;">iPhone (Safari)</h3>' +
      '<p style="font-size:13px;color:var(--mute);">Danna maballin Share (&#8593;) a Safari, sannan zabi "Add to Home Screen".</p>' +
      '</div>';
    res.send(renderShell({ title: 'Mobile Help', activeMenu: '', user: req.session.user, bodyHtml: bodyHtml }));
  });
};
