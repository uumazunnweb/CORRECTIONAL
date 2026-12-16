/* ============================================================================
   CUSTODIAL CENTRE MS -- SECTION 33: APPEARANCE / THEME MANAGER
   ----------------------------------------------------------------------------
   Controller-only. Switches the active color theme (Blue/Green default, Dark, and
   any future preset). The `themes` table and BRAND.colors mutation live in
   Section 1 core server (so the very first render already reflects the
   saved theme); this file is just the Controller-facing switcher UI.
============================================================================ */

module.exports = function (app, ctx) {
  const { db, renderShell, logAudit, BRAND, THEME_PRESETS } = ctx;

  app.get('/appearance', ctx.requireAuth, ctx.requireRole('ctl'), (req, res) => {
    const themes = db.prepare(`SELECT * FROM themes ORDER BY id`).all();
    const cardsHtml = themes.map(function (th) {
      let colors = {};
      try { colors = JSON.parse(th.colors_json); } catch (e) {}
      const swatches = ['navy', 'green', 'orange', 'purple', 'teal'].map(k =>
        '<span style="display:inline-block;width:22px;height:22px;border-radius:50%;background:' + (colors[k] || '#ccc') + ';margin-right:4px;border:2px solid #fff;box-shadow:0 0 0 1px #ddd;"></span>'
      ).join('');
      return '<div class="card" style="max-width:520px;margin-bottom:14px;display:flex;justify-content:space-between;align-items:center;' + (th.is_active ? 'border:2px solid var(--green);' : '') + '">' +
        '<div><b>' + escapeHtml(th.theme_name) + '</b>' + (th.is_active ? ' <span class="badge green">Active</span>' : '') + '<div style="margin-top:8px;">' + swatches + '</div></div>' +
        (th.is_active ? '' : '<form method="POST" action="/appearance/' + th.theme_key + '/activate"><button class="btn orange">Activate</button></form>') +
        '</div>';
    }).join('');

    const bodyHtml = '<h2>Appearance</h2>' +
      '<p style="color:var(--mute);font-size:13px;margin:6px 0 18px;">Choose the color theme for the whole platform. Changes apply immediately for every user.</p>' +
      cardsHtml;
    res.send(renderShell({ title: 'Appearance', activeMenu: '', user: req.session.user, bodyHtml }));
  });

  app.post('/appearance/:key/activate', ctx.requireAuth, ctx.requireRole('ctl'), (req, res) => {
    const theme = db.prepare(`SELECT * FROM themes WHERE theme_key = ?`).get(req.params.key);
    if (!theme) return res.redirect('/appearance');
    db.prepare(`UPDATE themes SET is_active = 0`).run();
    db.prepare(`UPDATE themes SET is_active = 1 WHERE theme_key = ?`).run(req.params.key);
    try {
      const colors = JSON.parse(theme.colors_json);
      Object.assign(BRAND.colors, colors); // live in-place mutation -- reflected on next render, no restart needed
    } catch (e) {}
    logAudit({ user: req.session.user, module: 'Appearance', action: 'Theme Activated', record_ref: theme.theme_name });
    res.redirect('/appearance');
  });
};

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/[&<>"']/g, function (c) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
  });
}
