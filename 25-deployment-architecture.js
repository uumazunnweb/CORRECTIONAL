/* ============================================================================
   CUSTODY -- SECTION 25: DEPLOYMENT ARCHITECTURE & SYSTEM STATUS
   ----------------------------------------------------------------------------
   Frontend + Backend combined. Controller/ICT-only operational dashboard showing
   server uptime, Node version, database file size, and disk usage of the
   uploads folder -- useful before/after deploying to a host.
============================================================================ */

const fs = require('fs');
const path = require('path');

module.exports = function (app, ctx) {
  const { db, renderShell } = ctx;
  const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
  const UPLOADS_DIR = (process.env.UPLOADS_DIR || path.join(__dirname, 'uploads'));

  function dirSize(dir) {
    if (!fs.existsSync(dir)) return 0;
    let total = 0;
    (function walk(d) {
      fs.readdirSync(d).forEach(function (f) {
        const full = path.join(d, f);
        const stat = fs.statSync(full);
        if (stat.isDirectory()) walk(full); else total += stat.size;
      });
    })(dir);
    return total;
  }
  function fmtBytes(n) {
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / (1024 * 1024)).toFixed(1) + ' MB';
  }

  app.get('/system-status', ctx.requireAuth, ctx.requireRole('ctl', 'ict'), (req, res) => {
    const dbSize = fs.existsSync(path.join(DATA_DIR, 'custody.db')) ? fs.statSync(path.join(DATA_DIR, 'custody.db')).size : 0;
    const uploadsSize = dirSize(UPLOADS_DIR);
    const uptimeSec = Math.floor(process.uptime());
    const uptimeStr = Math.floor(uptimeSec / 3600) + 'h ' + Math.floor((uptimeSec % 3600) / 60) + 'm ' + (uptimeSec % 60) + 's';
    const tableCount = db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='table'").get().n;

    const rows = [
      ['Sigar Node.js (Node Version)', process.version],
      ['Lokacin Aiki (Uptime)', uptimeStr],
      ['Girman Database', fmtBytes(dbSize)],
      ['Girman Fayilolin da Aka Loda (Uploads)', fmtBytes(uploadsSize)],
      ['Yawan Tebura a Database', tableCount],
      ['Platform', process.platform + ' / ' + process.arch],
      ['Port', process.env.PORT || 4000],
    ];
    const rowsHtml = rows.map(function (r) {
      return '<tr style="border-top:1px solid var(--border);"><td style="padding:9px;color:var(--mute);">' + r[0] + '</td><td style="padding:9px;font-weight:600;">' + r[1] + '</td></tr>';
    }).join('');

    const bodyHtml = '<h2>Matsayin Tsarin &amp; Kayan Aiki (System Status)</h2>' +
      '<p style="color:var(--mute);font-size:13px;margin:6px 0 18px;">Amfani domin duba tsarin kafin da bayan hosting -- 26 files kawai, database guda daya, babu wasu ayyuka na daban da ake bukata.</p>' +
      '<div class="card" style="max-width:640px;"><table style="width:100%;border-collapse:collapse;font-size:13px;">' + rowsHtml + '</table></div>' +
      '<div class="card" style="max-width:640px;margin-top:16px;">' +
      '<h3 style="font-size:13px;margin-bottom:8px;">Yadda Ake Hosting</h3>' +
      '<ol style="font-size:12.5px;color:var(--mute);padding-left:18px;line-height:1.9;">' +
      '<li>Loda dukkan files 26 + package.json + folder <b>public/</b> zuwa server (misali Render, Railway, VPS, ko cPanel Node App).</li>' +
      '<li>Yi <code>npm install</code> domin girka kayan aiki.</li>' +
      '<li>Saita <code>PORT</code> da <code>SESSION_SECRET</code> a matsayin environment variables idan ana bukata.</li>' +
      '<li>Yi <code>npm start</code> (ko <code>node 01-core-server.js</code>).</li>' +
      '<li>Database (<code>data/custody.db</code>) da uploads za a kirkiresu ta atomatik a karo na farko.</li>' +
      '</ol></div>';
    res.send(renderShell({ title: 'System Status', activeMenu: '', user: req.session.user, bodyHtml: bodyHtml }));
  });

  app.get('/robots.txt', (req, res) => {
    res.type('text/plain').send('User-agent: *\nDisallow: /\n');
  });
};
