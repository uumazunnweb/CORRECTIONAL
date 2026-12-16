/* ============================================================================
   CUSTODIAL CENTRE MS — SECTION 13: INMATE WELFARE / TRUST ACCOUNT
   ----------------------------------------------------------------------------
   Simple trust account per inmate: deposits, spending and printable receipts.
   Balance = deposits − spending (spending can never exceed the balance).
     GET /welfare              summary + recent transactions
     GET /welfare/new          record a deposit or spending
     POST /welfare/new
     GET /welfare/inmate/:id   statement for one inmate
     GET /welfare/:id          printable receipt
============================================================================ */

module.exports = function (app, ctx) {
  const { db, renderShell, logAudit, nextNumber } = ctx;
  const { esc } = ctx;
  const U = ctx.ui;

  db.exec(`
    CREATE TABLE IF NOT EXISTS welfare_transactions (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      txn_number   TEXT UNIQUE,
      inmate_id    INTEGER NOT NULL,
      txn_type     TEXT NOT NULL,          -- Deposit | Spending
      amount       REAL NOT NULL,
      description  TEXT,
      depositor    TEXT,
      txn_date     TEXT DEFAULT CURRENT_TIMESTAMP,
      recorded_by  TEXT,
      FOREIGN KEY (inmate_id) REFERENCES users(id)
    );
  `);
  const ROLES = ['ctl', 'dct', 'wro', 'stf'];
  const base = [ctx.requireAuth, ctx.requireModule('welfare'), ctx.requireRole(...ROLES), ctx.requireStaffFeature('welfare'), ctx.requireOnboardingComplete];
  const naira = (n) => '₦' + Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const balanceOf = (id) => { const r = db.prepare(`SELECT COALESCE(SUM(CASE WHEN txn_type='Deposit' THEN amount ELSE -amount END),0) b FROM welfare_transactions WHERE inmate_id = ?`).get(id); return r.b; };

  app.get('/welfare', ...base, (req, res) => {
    const q = (req.query.q || '').trim();
    const rows = db.prepare(`SELECT w.*, u.full_name, u.display_id FROM welfare_transactions w JOIN users u ON u.id = w.inmate_id ${q ? 'WHERE u.full_name LIKE ? OR u.display_id LIKE ? OR w.txn_number LIKE ?' : ''} ORDER BY w.id DESC LIMIT 100`).all(...(q ? [`%${q}%`, `%${q}%`, `%${q}%`] : []));
    const tot = db.prepare(`SELECT COALESCE(SUM(CASE WHEN txn_type='Deposit' THEN amount END),0) d, COALESCE(SUM(CASE WHEN txn_type='Spending' THEN amount END),0) s FROM welfare_transactions`).get();
    res.send(renderShell({ title: 'Inmate Welfare', activeMenu: ctx.t('welfare'), user: req.session.user, bodyHtml: `${U.css}
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;"><h2>💰 Inmate Welfare / Trust Accounts</h2><a href="/welfare/new" class="btn orange">➕ Deposit / Spending</a></div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:14px;margin-bottom:16px;">
        <div class="card"><div style="font-size:20px;font-weight:800;">${naira(tot.d)}</div><div style="font-size:12px;color:var(--mute);">Total deposits</div></div>
        <div class="card"><div style="font-size:20px;font-weight:800;">${naira(tot.s)}</div><div style="font-size:12px;color:var(--mute);">Total spending</div></div>
        <div class="card"><div style="font-size:20px;font-weight:800;">${naira(tot.d - tot.s)}</div><div style="font-size:12px;color:var(--mute);">Held in trust</div></div></div>
      <div class="card"><form method="GET" style="display:flex;gap:10px;margin-bottom:14px;"><input class="inp" name="q" value="${esc(q)}" placeholder="Search inmate / number / receipt no..." /><button class="btn">Search</button></form>
      ${rows.length ? U.table(['Receipt No.', 'Inmate', 'Type', 'Amount', 'Date', ''], rows.map(r => [esc(r.txn_number), `<a href="/welfare/inmate/${r.inmate_id}" style="color:var(--navy);font-weight:600;">${esc(r.full_name)}</a> <span style="color:var(--mute);">${esc(r.display_id)}</span>`, `<span class="badge ${r.txn_type === 'Deposit' ? 'green' : 'orange'}">${r.txn_type}</span>`, naira(r.amount), new Date(r.txn_date).toLocaleDateString(), `<a href="/welfare/${r.id}" style="color:var(--navy);">Receipt →</a>`])) : ctx.emptyState({ title: 'No transactions', message: 'Record the first deposit.' })}</div>` }));
  });

  app.get('/welfare/new', ...base, (req, res) => {
    res.send(renderShell({ title: 'New Welfare Transaction', activeMenu: ctx.t('welfare'), user: req.session.user, bodyHtml: `${U.css}
      <a href="/welfare" style="font-size:12.5px;color:var(--navy);">← Back to Welfare</a>
      <div class="card" style="max-width:560px;margin-top:12px;"><h3 style="margin-bottom:14px;">New deposit / spending</h3>
      <form method="POST" action="/welfare/new">
        <div style="margin-bottom:12px;">${U.field('Inmate', 'inmate_id', { options: U.inmateOptions(), required: true, value: req.query.inmate || '' })}</div>
        ${U.row(U.field('Type', 'txn_type', { options: ['Deposit', 'Spending'], required: true }), U.field('Amount (₦)', 'amount', { type: 'number', step: '0.01', required: true }))}
        <div style="margin-bottom:12px;">${U.field('Deposited by (for deposits)', 'depositor')}</div>
        <div style="margin-bottom:16px;">${U.field('Description / item bought', 'description', { rows: 2 })}</div>
        <button class="btn orange" type="submit">Save &amp; Print Receipt</button></form></div>` }));
  });

  app.post('/welfare/new', ...base, (req, res) => {
    const b = req.body;
    try {
      const amount = Math.round(Number(b.amount) * 100) / 100;
      if (!(amount > 0)) return U.fail(req, res, 'Enter an amount greater than zero.', '/welfare/new');
      if (!['Deposit', 'Spending'].includes(b.txn_type)) return U.fail(req, res, 'Choose Deposit or Spending.', '/welfare/new');
      const inm = db.prepare(`SELECT id FROM users WHERE id = ? AND role_key = 'inm'`).get(b.inmate_id);
      if (!inm) return U.fail(req, res, 'Please choose an inmate.', '/welfare/new');
      const num = nextNumber('WLF');
      const id = db.transaction(() => {
        if (b.txn_type === 'Spending' && balanceOf(inm.id) < amount) throw Object.assign(new Error('INSUFFICIENT'), { insufficient: true });
        return db.prepare(`INSERT INTO welfare_transactions (txn_number, inmate_id, txn_type, amount, description, depositor, recorded_by) VALUES (?,?,?,?,?,?,?)`)
          .run(num, inm.id, b.txn_type, amount, ctx.nul(b.description), ctx.nul(b.depositor), req.session.user.full_name).lastInsertRowid;
      })();
      logAudit({ user: req.session.user, module: 'Inmate Welfare', action: `${b.txn_type} recorded`, record_ref: num, new_value: { amount } });
      res.redirect('/welfare/' + id);
    } catch (e) {
      if (e.insufficient) return U.fail(req, res, 'The inmate\'s welfare balance is not enough for this spending.', '/welfare/new');
      return U.fail(req, res, ctx.friendlyDbError(e), '/welfare/new');
    }
  });

  app.get('/welfare/inmate/:id', ...base, (req, res) => {
    const inm = db.prepare(`SELECT id, full_name, display_id FROM users WHERE id = ? AND role_key = 'inm'`).get(req.params.id);
    if (!inm) return res.redirect('/welfare');
    const rows = db.prepare(`SELECT * FROM welfare_transactions WHERE inmate_id = ? ORDER BY id DESC LIMIT 200`).all(inm.id);
    res.send(renderShell({ title: 'Welfare Statement', activeMenu: ctx.t('welfare'), user: req.session.user, bodyHtml: `${U.css}
      <a href="/welfare" style="font-size:12.5px;color:var(--navy);">← Back to Welfare</a>
      <h2 style="margin:10px 0;">${esc(inm.full_name)} <span style="font-size:13px;color:var(--mute);">${esc(inm.display_id)}</span></h2>
      <div class="card" style="margin-bottom:14px;"><b>Balance: ${naira(balanceOf(inm.id))}</b> <a class="btn orange" style="float:right;" href="/welfare/new?inmate=${inm.id}">➕ New</a></div>
      <div class="card">${rows.length ? U.table(['Receipt No.', 'Type', 'Amount', 'Description', 'Date'], rows.map(r => [`<a href="/welfare/${r.id}" style="color:var(--navy);">${esc(r.txn_number)}</a>`, r.txn_type, naira(r.amount), esc(r.description || '—'), new Date(r.txn_date).toLocaleString()])) : '<p style="color:var(--mute);">No transactions.</p>'}</div>` }));
  });

  app.get('/welfare/:id', ...base, (req, res) => {
    const r = db.prepare(`SELECT w.*, u.full_name, u.display_id FROM welfare_transactions w JOIN users u ON u.id = w.inmate_id WHERE w.id = ?`).get(req.params.id);
    if (!r) return res.redirect('/welfare');
    res.send(renderShell({ title: 'Receipt', activeMenu: ctx.t('welfare'), user: req.session.user, bodyHtml: `${U.css}
      <div class="card" style="max-width:460px;margin:20px auto;"><div style="text-align:center;margin-bottom:12px;"><b>${esc(ctx.BRAND.systemName)}</b><div style="font-size:12px;color:var(--mute);">Inmate Welfare — ${r.txn_type} Receipt</div></div>
        ${ctx.qvKeyValue({ 'Receipt No.': r.txn_number, Inmate: `${r.full_name} (${r.display_id})`, Type: r.txn_type, Amount: naira(r.amount), 'Deposited by': r.depositor, Description: r.description, Date: new Date(r.txn_date).toLocaleString(), 'Recorded by': r.recorded_by, 'Balance now': naira(balanceOf(r.inmate_id)) })}
        <div style="display:flex;gap:8px;margin-top:16px;"><button class="btn orange" onclick="window.print()">🖨️ Print</button><a class="btn" href="/welfare/inmate/${r.inmate_id}">Statement</a><a class="btn" style="background:var(--border);color:var(--text);" href="/welfare">Back</a></div></div>` }));
  });
};
