/* ============================================================================
   CUSTODY — SECTION 18: EDC ADVANCED DATABASE EXPLORER
   ----------------------------------------------------------------------------
   Frontend + Backend combined. Extends Section 5's curated Enterprise Data
   Center with a generic, read-only, RAW table browser across every table in
   the SQLite database — protected by the same EDC secondary-password gate
   (ctx.requireEDC). Includes pagination and CSV export for Controller data audits.
============================================================================ */

module.exports = function (app, ctx) {
  const { db, renderShell, logAudit } = ctx;

  function listTables() {
    return db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name`).all().map(r => r.name);
  }

  app.get('/edc/database', ctx.requireAuth, ctx.requireRole('ctl'), ctx.requireEDC, (req, res) => {
    const tables = listTables();
    const bodyHtml = `
      <h2>🗄️ EDC Database Explorer (Raw Access)</h2>
      <p style="color:var(--mute);font-size:13px;margin:6px 0 18px;">Kallon dukkan tebura na database kai-tsaye. Wannan sashe karatu ne kawai (read-only) domin kariyar bayanai.</p>
      <div class="card">
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:10px;">
          ${tables.map(t => {
            const count = db.prepare(`SELECT COUNT(*) n FROM "${t}"`).get().n;
            return `<a href="/edc/database/${t}" style="display:block;border:1px solid var(--border);border-radius:10px;padding:14px;background:#fff;">
              <div style="font-weight:700;font-size:13px;">${t}</div>
              <div style="font-size:11.5px;color:var(--mute);margin-top:4px;">${count} rikodi</div></a>`;
          }).join('')}
        </div>
      </div>`;
    res.send(renderShell({ title: 'Database Explorer', activeMenu: '', user: req.session.user, bodyHtml }));
  });

  app.get('/edc/database/:table', ctx.requireAuth, ctx.requireRole('ctl'), ctx.requireEDC, (req, res) => {
    const tables = listTables();
    const table = req.params.table;
    if (!tables.includes(table)) return res.status(404).send('Unknown table');
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const perPage = 50;
    const total = db.prepare(`SELECT COUNT(*) n FROM "${table}"`).get().n;
    const rows = db.prepare(`SELECT * FROM "${table}" ORDER BY rowid DESC LIMIT ? OFFSET ?`).all(perPage, (page - 1) * perPage);
    const cols = rows.length ? Object.keys(rows[0]) : db.prepare(`PRAGMA table_info("${table}")`).all().map(c => c.name);
    const totalPages = Math.max(1, Math.ceil(total / perPage));

    logAudit({ user: req.session.user, module: 'EDC Database Explorer', action: 'Table Viewed', record_ref: table });

    const bodyHtml = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;flex-wrap:wrap;gap:10px;">
        <h2>🗄️ ${table} <span style="font-size:12px;color:var(--mute);font-weight:400;">(${total} rikodi)</span></h2>
        <div style="display:flex;gap:8px;">
          <a href="/edc/database/${table}/export.csv" class="btn green">⬇ CSV</a>
          <a href="/edc/database" class="btn">← Koma</a>
        </div>
      </div>
      <div class="card" style="overflow-x:auto;">
        ${rows.length ? `<table style="width:100%;border-collapse:collapse;font-size:12px;white-space:nowrap;">
          <thead><tr style="text-align:left;color:var(--mute);">${cols.map(c => `<th style="padding:7px;">${c}</th>`).join('')}</tr></thead>
          <tbody>${rows.map(r => `<tr style="border-top:1px solid var(--border);">${cols.map(c => `<td style="padding:7px;">${escapeHtml(String(r[c] ?? ''))}</td>`).join('')}</tr>`).join('')}</tbody>
        </table>` : ctx.emptyState({ title: 'Babu bayani', message: '' })}
      </div>
      <div style="display:flex;justify-content:center;gap:8px;margin-top:14px;">
        ${page > 1 ? `<a class="btn" href="/edc/database/${table}?page=${page - 1}">← Baya</a>` : ''}
        <span style="align-self:center;font-size:12px;color:var(--mute);">Shafi ${page} / ${totalPages}</span>
        ${page < totalPages ? `<a class="btn" href="/edc/database/${table}?page=${page + 1}">Gaba →</a>` : ''}
      </div>`;
    res.send(renderShell({ title: table, activeMenu: '', user: req.session.user, bodyHtml }));
  });

  app.get('/edc/database/:table/export.csv', ctx.requireAuth, ctx.requireRole('ctl'), ctx.requireEDC, (req, res) => {
    const tables = listTables();
    const table = req.params.table;
    if (!tables.includes(table)) return res.status(404).send('Unknown table');
    const rows = db.prepare(`SELECT * FROM "${table}"`).all();
    const cols = rows.length ? Object.keys(rows[0]) : [];
    const csvLines = [cols.join(',')].concat(rows.map(r => cols.map(c => `"${String(r[c] ?? '').replace(/"/g, '""')}"`).join(',')));
    logAudit({ user: req.session.user, module: 'EDC Database Explorer', action: 'CSV Exported', record_ref: table });
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="${table}.csv"`);
    res.send(csvLines.join('\n'));
  });
};

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
