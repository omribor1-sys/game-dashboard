const express = require('express');
const cors    = require('cors');
const path    = require('path');
const fs      = require('fs');
const cron    = require('node-cron');

const app  = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// ── Auth routes (public — no requireAuth) ────────────────────────────────────
app.use('/api/auth', require('./routes/auth'));

// Health check (public)
app.get('/api/health', (req, res) => res.json({ status: 'ok', time: new Date().toISOString() }));

// Machine-to-machine read for gameyield-cloud (the market radar): which StubHub
// events the season board flags HOT, and the price move behind it. Read-only, token
// in a header, constant-time compare; answers 401 for everyone while GY_M2M_TOKEN is unset.
app.get('/api/m2m/hot', (req, res) => {
  const crypto = require('crypto');
  const want = Buffer.from(process.env.GY_M2M_TOKEN || '');
  const got = Buffer.from(String(req.get('x-gy-token') || ''));
  if (!want.length || got.length !== want.length || !crypto.timingSafeEqual(got, want)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  res.json(require('./database').prepare(
    `SELECT sh_event_id, hot_reason, hot_source, sh_min_price, sh_change_pct, sh_change_days
       FROM fixtures WHERE is_hot=1 AND sh_event_id IS NOT NULL`).all());
});

// Same token: what Omri paid per ticket, per upcoming game + category, for the radar's
// "never suggest below cost" floor (utils/m2m-costs.js).
app.get('/api/m2m/costs', (req, res) => {
  const crypto = require('crypto');
  const want = Buffer.from(process.env.GY_M2M_TOKEN || '');
  const got = Buffer.from(String(req.get('x-gy-token') || ''));
  if (!want.length || got.length !== want.length || !crypto.timingSafeEqual(got, want)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  res.json(require('./utils/m2m-costs').loadCosts(require('./database')));
});

// ── Protect all /api/* routes below this line ────────────────────────────────
const requireAuth = require('./middleware/requireAuth');
app.use('/api', requireAuth);

// API routes
app.use('/api/games', require('./routes/games'));

const { inventoryRouter, ordersRouter } = require('./routes/inventory');
app.use('/api/inventory', inventoryRouter);
app.use('/api/orders',    ordersRouter);
app.use('/api/fixtures', require('./routes/fixtures'));
// GameYield Intelligence (market radar) inside the dashboard: read-only, server-to-server.
app.use('/api/intel', require('./routes/intel'));

// ── Display FX: Bank of Israel representative rates (שער יציג) ──────────────
// Stored amounts are EUR; the UI only converts what it shows. Cached 1h; a stale
// cache is served if BOI is down, and no cache = 503 (UI then stays in EUR).
app.get('/api/fx', async (req, res) => {
  try { res.json(await require('./utils/fx').getRates()); }
  catch (e) { res.status(503).json({ error: 'rates unavailable' }); }
});

// ── Admin / manual trigger endpoints ─────────────────────────────────────────
app.post('/api/admin/check-emails', async (req, res) => {
  try {
    // Snapshot before import so we can roll back if something goes wrong
    try { require('./services/snapshot').createSnapshot('pre-gmail-import'); } catch (_) {}

    const { checkEmailsAndImport, sendSummaryEmail } = require('./services/gmail-importer');
    const { sendWhatsAppSummary } = require('./services/whatsapp-notifier');
    const { google } = require('googleapis');

    const futureOnly = req.query.futureOnly === 'true' || req.body.futureOnly === true;
    const ignoreRead = req.query.ignoreRead === 'true' || req.body.ignoreRead === true;
    const soldAtOnly = req.query.soldAtOnly === 'true' || req.body.soldAtOnly === true;
    const after = req.query.after || req.body.after;
    const { stats, importedOrders } = await checkEmailsAndImport({ futureOnly, ignoreRead, soldAtOnly, after });

    // Send notifications if anything was imported
    if (stats.imported > 0) {
      // Email summary
      const auth = new google.auth.OAuth2(
        process.env.GOOGLE_CLIENT_ID,
        process.env.GOOGLE_CLIENT_SECRET,
        'urn:ietf:wg:oauth:2.0:oob'
      );
      auth.setCredentials({ refresh_token: process.env.GOOGLE_REFRESH_TOKEN });
      await sendSummaryEmail(auth, stats, importedOrders).catch(e => console.error('[admin] email err:', e.message));

      // WhatsApp summary
      await sendWhatsAppSummary(stats, importedOrders).catch(e => console.error('[admin] whatsapp err:', e.message));
    }

    res.json(stats);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Import watchdog - last result (GET) and an on-demand run (POST). The PC job reads GET to
// confirm the watchdog itself still runs.
app.get('/api/admin/import-health', (req, res) => {
  const row = require('./database').prepare("SELECT value FROM settings WHERE key='import_health_last'").get();
  const last = row ? JSON.parse(row.value) : null;
  res.json({ last, age_hours: last ? Math.round((Date.now() - Date.parse(last.at)) / 36e5 * 10) / 10 : null });
});
app.post('/api/admin/import-health/run', async (req, res) => {
  try {
    const days = Math.min(Math.max(parseInt(req.query.days, 10) || 10, 1), 60);
    res.json(await require('./services/import-health').checkImportHealth({ days, notify: req.query.notify !== 'false' }));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// WhatsApp test endpoint
app.post('/api/admin/test-whatsapp', async (req, res) => {
  try {
    const { sendWhatsApp } = require('./services/whatsapp-notifier');
    await sendWhatsApp('🎟️ GameYield WhatsApp test — connection OK!');
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// StubHub sync — accepts scraped orders from local Chrome skill
// Body: { orders: [{ order_number, game_name, game_datetime, ticket_quantity, category, row_seat, buyer_name, total_amount, sales_channel }] }

// Normalize StubHub/FTN raw game names to canonical names stored in DB.
// Shared logic lives in utils/normalize.js — import from there, do not duplicate.
const { normalizeGameName } = require('./utils/normalize');

app.post('/api/admin/stubhub-sync', async (req, res) => {
  try {
    const db = require('./database');
    const { logInsert, logUpdate } = require('./services/audit');
    const { orders: incoming } = req.body;
    if (!Array.isArray(incoming) || incoming.length === 0) {
      return res.status(400).json({ error: 'orders array required' });
    }

    const report = { inserted: [], updated: [], unchanged: [] };

    // ── Phase 1: detect what will change (read-only, no writes yet) ─────────
    const pending = [];
    for (const o of incoming) {
      const num = String(o.order_number || '').trim();
      if (!num) continue;
      // Normalize game name before any lookup or insert
      o.game_name = normalizeGameName(o.game_name, db);

      const existing = db.prepare('SELECT * FROM orders WHERE order_number = ?').get(num);

      if (!existing) {
        const wasDeleted = db.prepare('SELECT id FROM orders WHERE order_number = ? AND deleted_at IS NOT NULL').get(num);
        if (wasDeleted) { report.unchanged.push(num); continue; }
        pending.push({ type: 'insert', o, num });
      } else {
        // ⚠️  PROTECTED FIELDS (never auto-update): total_amount, buyer_email
        const changes = {};
        const fields = ['game_name', 'game_datetime', 'category', 'buyer_name', 'ticket_quantity', 'row_seat', 'status'];
        for (const f of fields) {
          const incoming_val = o[f] != null ? String(o[f]).trim() : null;
          const existing_val = existing[f] != null ? String(existing[f]).trim() : null;
          if (incoming_val && incoming_val !== existing_val) {
            changes[f] = { from: existing_val, to: incoming_val };
          }
        }
        if (Object.keys(changes).length === 0) { report.unchanged.push(num); continue; }
        pending.push({ type: 'update', o, num, existing, changes });
      }
    }

    // ── Phase 2: snapshot BEFORE any writes (only if there's something to write)
    if (pending.length > 0) {
      try { require('./services/snapshot').createSnapshot('pre-stubhub-sync'); } catch (_) {}
    }

    // ── Phase 3: execute writes ──────────────────────────────────────────────
    for (const item of pending) {
      const { type, o, num } = item;
      if (type === 'insert') {
        db.prepare(`
          INSERT INTO orders
            (buyer_name, buyer_email, status, notes,
             game_name, order_number, sales_channel,
             total_amount, ticket_quantity, category, row_seat, game_datetime)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
        `).run(
          o.buyer_name    || null,
          o.buyer_email   || null,
          'Confirmed',
          null,
          o.game_name     || null,
          num,
          o.sales_channel || 'StubHub',
          o.total_amount  || 0,
          o.ticket_quantity || 1,
          o.category      || null,
          o.row_seat      || null,
          o.game_datetime || null,
        );
        logInsert('stubhub-sync', num, o.game_name);
        report.inserted.push({ order_number: num, game_name: o.game_name });
      } else {
        const { changes } = item;
        const setClauses = Object.keys(changes).map(f => `${f} = ?`).join(', ');
        const values = Object.keys(changes).map(f => o[f]);
        db.prepare(`UPDATE orders SET ${setClauses} WHERE order_number = ?`).run(...values, num);
        for (const [field, { from, to }] of Object.entries(changes)) {
          logUpdate('stubhub-sync', num, field, from, to);
        }
        report.updated.push({ order_number: num, changes });
      }
    }

    console.log(`[stubhub-sync] inserted=${report.inserted.length} updated=${report.updated.length} unchanged=${report.unchanged.length}`);
    res.json(report);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// GET /api/admin/audit-log — view recent automated changes
app.get('/api/admin/audit-log', (req, res) => {
  try {
    const { getRecent, getSinceSummary } = require('./services/audit');
    const limit = parseInt(req.query.limit) || 200;
    const since = req.query.since || null; // ISO date string
    if (since) {
      res.json(getSinceSummary(since));
    } else {
      res.json(getRecent(limit));
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/admin/daily-report — send WhatsApp report of what changed in last 24h
app.post('/api/admin/daily-report', async (req, res) => {
  try {
    const db = require('./database');
    const { sendWhatsApp } = require('./services/whatsapp-notifier');
    const { getSinceSummary } = require('./services/audit');

    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 19);
    const changes = getSinceSummary(since);
    const totalOrders = db.prepare("SELECT COUNT(*) n FROM orders").get().n;
    const upcomingOrders = db.prepare("SELECT COUNT(*) n FROM orders WHERE game_datetime >= date('now') AND (status IS NULL OR status != 'Cancelled')").get().n;

    let msg = `📊 *GameYield יומי — ${new Date().toLocaleDateString('he-IL')}*\n\n`;
    msg += `📦 סה"כ הזמנות: ${totalOrders} | עתידיות: ${upcomingOrders}\n\n`;

    if (changes.length === 0) {
      msg += '✅ אין שינויים אוטומטיים ב-24 שעות האחרונות\n';
    } else {
      msg += '*שינויים אוטומטיים (24 שעות):*\n';
      changes.forEach(c => {
        const action = c.action === 'INSERT' ? '➕ הוכנס' : '✏️ עודכן';
        msg += `${action} ${c.n}× — ${c.source} → ${c.table_name}${c.field ? '.' + c.field : ''}\n`;
      });
    }

    await sendWhatsApp(msg);
    res.json({ ok: true, changes: changes.length });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── Snapshot endpoints ─────────────────────────────────────────────────────

// GET /api/admin/snapshots — list local snapshots
app.get('/api/admin/snapshots', (req, res) => {
  try {
    const { listSnapshots } = require('./services/snapshot');
    res.json(listSnapshots());
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/admin/snapshots — create manual snapshot
app.post('/api/admin/snapshots', (req, res) => {
  try {
    const { createSnapshot } = require('./services/snapshot');
    const label = (req.body.label || 'manual').replace(/[^a-zA-Z0-9_-]/g, '-');
    const result = createSnapshot(label);
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ── Integrity check endpoints ──────────────────────────────────────────────

// GET /api/admin/integrity — run integrity check, return JSON
app.get('/api/admin/integrity', (req, res) => {
  try {
    const { runIntegrityCheck } = require('./services/integrity-check');
    res.json(runIntegrityCheck());
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/admin/integrity/notify — run check + send WhatsApp if issues
app.post('/api/admin/integrity/notify', async (req, res) => {
  try {
    const { runIntegrityCheck } = require('./services/integrity-check');
    const { sendWhatsApp }      = require('./services/whatsapp-notifier');
    const result = runIntegrityCheck();
    await sendWhatsApp(_buildIntegrityMessage(result)).catch(e =>
      console.error('[admin] integrity notify WhatsApp failed:', e.message)
    );
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/admin/backup-drive', async (req, res) => {
  try {
    const { backupToDrive } = require('./services/gdrive-backup');
    const result = await backupToDrive();
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/admin/rename-game-in-orders — bulk rename game_name in orders table
// Body: { renames: [{ from: "old name", to: "new name" }] }
app.post('/api/admin/rename-game-in-orders', (req, res) => {
  try {
    const db = require('./database');
    const { renames } = req.body;
    if (!Array.isArray(renames)) return res.status(400).json({ error: 'renames must be an array' });
    const results = [];
    const stmt = db.prepare('UPDATE orders SET game_name = ? WHERE game_name = ?');
    for (const { from, to } of renames) {
      if (!from || !to) continue;
      const r = stmt.run(to, from);
      results.push({ from, to, updated: r.changes });
    }
    res.json({ ok: true, results });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/admin/normalize-all-order-names
// Strips date suffixes and applies GAME_NAME_MAP to ALL orders in DB
app.post('/api/admin/normalize-all-order-names', (req, res) => {
  try {
    const db = require('./database');
    const rows = db.prepare('SELECT DISTINCT game_name FROM orders WHERE game_name IS NOT NULL').all();
    const results = [];
    for (const { game_name } of rows) {
      const normalized = normalizeGameName(game_name, db);
      if (normalized !== game_name) {
        const r = db.prepare('UPDATE orders SET game_name = ? WHERE game_name = ?').run(normalized, game_name);
        results.push({ from: game_name, to: normalized, updated: r.changes });
      }
    }
    res.json({ ok: true, fixed: results.length, results });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/admin/normalize-datetimes — convert every order game_datetime to the ONE
// canonical format "Ddd, DD/MM/YYYY, HH:MM". Idempotent, audit-logged, snapshot-first.
// Structural only — never touches money. Re-runnable anytime (guards against format drift).
app.post('/api/admin/normalize-datetimes', (req, res) => {
  try {
    const db = require('./database');
    const { logUpdate } = require('./services/audit');
    try { require('./services/snapshot').createSnapshot('pre-datetime-normalize'); } catch (_) {}
    const MON = { jan:'01',feb:'02',mar:'03',apr:'04',may:'05',jun:'06',jul:'07',aug:'08',sep:'09',oct:'10',nov:'11',dec:'12' };
    const STD = /^\w{3}, \d{2}\/\d{2}\/\d{4}, \d{2}:\d{2}$/;
    const toStd = (s) => {
      const m = String(s).match(/^([A-Za-z]+)\s+(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4}),\s*(\d{2}:\d{2})$/);
      if (!m) return null;
      const mo = MON[m[3].toLowerCase()];
      return mo ? `${m[1].slice(0,3)}, ${String(m[2]).padStart(2,'0')}/${mo}/${m[4]}, ${m[5]}` : null;
    };
    const rows = db.prepare("SELECT id, order_number, game_datetime FROM orders WHERE game_datetime IS NOT NULL AND deleted_at IS NULL").all();
    const changed = [];
    for (const r of rows) {
      if (STD.test(r.game_datetime)) continue;
      const nd = toStd(r.game_datetime);
      if (nd && nd !== r.game_datetime) {
        db.prepare("UPDATE orders SET game_datetime = ? WHERE id = ?").run(nd, r.id);
        logUpdate('admin-normalize', r.order_number || String(r.id), 'game_datetime', r.game_datetime, nd);
        changed.push({ id: r.id, from: r.game_datetime, to: nd });
      }
    }
    res.json({ ok: true, changed: changed.length, details: changed });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /api/admin/rename-orders-scoped — rename game_name for orders matching BOTH an old
// name AND an exact game_datetime. Scoped (unlike blanket rename-game-in-orders) so it can't
// touch a same-named game on a different date. Audit-logged, snapshot-first. Money untouched.
app.post('/api/admin/rename-orders-scoped', (req, res) => {
  try {
    const db = require('./database');
    const { logUpdate } = require('./services/audit');
    const { from, to, game_datetime } = req.body;
    if (!from || !to || !game_datetime) return res.status(400).json({ error: 'from, to, game_datetime required' });
    try { require('./services/snapshot').createSnapshot('pre-scoped-rename'); } catch (_) {}
    const rows = db.prepare("SELECT id, order_number FROM orders WHERE game_name = ? AND game_datetime = ? AND deleted_at IS NULL").all(from, game_datetime);
    for (const r of rows) {
      db.prepare("UPDATE orders SET game_name = ? WHERE id = ?").run(to, r.id);
      logUpdate('admin-scoped-rename', r.order_number || String(r.id), 'game_name', from, to);
    }
    res.json({ ok: true, renamed: rows.length, ids: rows.map(r => r.id) });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ── Missing-costs check ────────────────────────────────────────────────────
// Returns games that have orders/revenue but no ticket cost data entered
app.get('/api/admin/missing-costs', (req, res) => {
  try {
    const db = require('./database');
    const missing = _getMissingCosts(db);
    res.json(missing);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/admin/update-order-status — explicitly cancel or update status on an order
app.post('/api/admin/update-order-status', (req, res) => {
  try {
    const db = require('./database');
    const { order_number, status } = req.body;
    if (!order_number || !status) return res.status(400).json({ error: 'order_number and status required' });
    const allowed = ['Cancelled', 'Confirmed', 'Pending'];
    if (!allowed.includes(status)) return res.status(400).json({ error: `status must be one of: ${allowed.join(', ')}` });
    const r = db.prepare('UPDATE orders SET status = ? WHERE order_number = ?').run(status, String(order_number));
    if (r.changes === 0) return res.status(404).json({ error: 'Order not found' });
    const row = db.prepare('SELECT order_number, status, game_name, total_amount FROM orders WHERE order_number = ?').get(String(order_number));
    res.json({ ok: true, updated: r.changes, order: row });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// POST /api/admin/missing-costs/notify — send WhatsApp asking for missing costs
app.post('/api/admin/missing-costs/notify', async (req, res) => {
  try {
    const db = require('./database');
    const { sendWhatsApp } = require('./services/whatsapp-notifier');
    const missing = _getMissingCosts(db);
    if (missing.length === 0) {
      await sendWhatsApp('✅ GameYield — כל המשחקים עם הזמנות כוללים עלויות. אין פעולה נדרשת.');
    } else {
      let msg = `⚠️ *GameYield — נתונים חסרים*\n\n`;
      msg += `ל-${missing.length} משחק/ים יש הזמנות אך חסרות עלויות רכישה:\n\n`;
      missing.forEach((g, i) => {
        msg += `${i + 1}. *${g.game_name}*\n`;
        msg += `   📦 הזמנות: ${g.order_count} | הכנסות: €${g.total_revenue.toFixed(2)}\n`;
      });
      msg += `\nאנא הזן עלויות דרך הדשבורד: https://game-dashboard-omri.fly.dev`;
      await sendWhatsApp(msg);
    }
    res.json({ ok: true, missing_count: missing.length });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

function _getMissingCosts(db) {
  // Only PAST games that have revenue but no cost data.
  // game_datetime format in orders: "Day, DD/MM/YYYY, HH:MM" → parse to ISO for comparison.
  // Also falls back to games.date or inventory.game_date (both in YYYY-MM-DD).
  return db.prepare(`
    SELECT
      o.game_name,
      COUNT(*)                          AS order_count,
      ROUND(SUM(o.total_amount), 2)     AS total_revenue,
      COALESCE(g.total_ticket_cost, 0)  AS total_ticket_cost,
      g.completed,
      MAX(o.game_datetime)              AS game_datetime,
      -- Parse "Day, DD/MM/YYYY, HH:MM" → "YYYY-MM-DD" for the latest order
      MAX(
        CASE WHEN o.game_datetime IS NOT NULL AND length(o.game_datetime) >= 15
          THEN substr(o.game_datetime,12,4)||'-'||substr(o.game_datetime,9,2)||'-'||substr(o.game_datetime,6,2)
        END
      ) AS game_date_iso
    FROM orders o
    LEFT JOIN games g ON g.name = o.game_name
    WHERE o.deleted_at IS NULL
      AND (o.status IS NULL OR o.status != 'Cancelled')
    GROUP BY o.game_name
    HAVING
      SUM(o.total_amount) > 0
      AND (g.id IS NULL OR COALESCE(g.total_ticket_cost, 0) = 0)
      AND COALESCE(g.completed, 0) = 0
      AND NOT EXISTS (
        SELECT 1 FROM inventory i
        WHERE i.game_name = o.game_name AND COALESCE(i.buy_price, 0) > 0
      )
      AND (
        -- game_datetime parsed to ISO is in the past
        (
          MAX(CASE WHEN o.game_datetime IS NOT NULL AND length(o.game_datetime) >= 15
            THEN substr(o.game_datetime,12,4)||'-'||substr(o.game_datetime,9,2)||'-'||substr(o.game_datetime,6,2)
          END) IS NOT NULL
          AND MAX(CASE WHEN o.game_datetime IS NOT NULL AND length(o.game_datetime) >= 15
            THEN substr(o.game_datetime,12,4)||'-'||substr(o.game_datetime,9,2)||'-'||substr(o.game_datetime,6,2)
          END) < date('now')
        )
        OR
        -- OR fallback: games table date is in the past
        (g.date IS NOT NULL AND g.date < date('now'))
        OR
        -- OR fallback: inventory game_date is in the past
        EXISTS (
          SELECT 1 FROM inventory i
          WHERE i.game_name = o.game_name AND i.game_date IS NOT NULL AND i.game_date < date('now')
        )
      )
    ORDER BY game_date_iso DESC
  `).all().filter(r => !MISSING_COSTS_IGNORED.has(r.game_name) && !_ignoredByOmri(db).has(r.game_name));
}

// Games Omri dismissed from Telegram ("don't ask") - settings row, JSON array of exact game names.
function _ignoredByOmri(db) {
  try {
    const row = db.prepare("SELECT value FROM settings WHERE key='missing_costs_ignored'").get();
    return new Set(row ? JSON.parse(row.value) : []);
  } catch (_) { return new Set(); }
}

// POST /api/admin/missing-costs/ignore { game_name } - used by the PC close-proposal job.
app.post('/api/admin/missing-costs/ignore', (req, res) => {
  try {
    const db = require('./database');
    const name = String((req.body && req.body.game_name) || '').trim();
    if (!name || name.length > 200) return res.status(400).json({ error: 'game_name required' });
    const set = _ignoredByOmri(db);
    set.add(name);
    db.prepare(`INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('missing_costs_ignored', ?, CURRENT_TIMESTAMP)`)
      .run(JSON.stringify([...set]));
    res.json({ ok: true, ignored: [...set] });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Old games Omri marked "not relevant, never ask" (2026-11-12/23) - hidden from every missing-costs alert.
// ponytail: hardcoded list; move to a settings row if he starts dismissing games often.
const MISSING_COSTS_IGNORED = new Set([
  'Norway vs France',
  'Portugal vs Uzbekistan',
  'Harry Styles London',
  'Manchester City VS Liverpool  - FA CUP',
]);

// (health check is now registered above requireAuth — kept here as comment for reference)

// ── Helper: build Hebrew WhatsApp integrity message ────────────────────────
function _buildIntegrityMessage(result) {
  const dateStr = new Date().toLocaleDateString('he-IL');
  let msg = `🔍 *בדיקת שלמות נתונים — ${dateStr}*\n\n`;

  if (result.ok && result.warnings.length === 0) {
    msg += `✅ כל הנתונים תקינים\n`;
    msg += `📦 ${result.stats.total_active_orders} הזמנות פעילות | `;
    msg += `${result.stats.total_tickets} כרטיסים | `;
    msg += `${result.stats.total_sold} נמכרו\n`;
  } else {
    if (result.issues.length > 0) {
      msg += `🔴 *בעיות קריטיות (${result.issues.length}):*\n`;
      result.issues.forEach(i => { msg += `• ${i}\n`; });
      msg += '\n';
    }
    if (result.warnings.length > 0) {
      msg += `🟡 *אזהרות (${result.warnings.length}):*\n`;
      result.warnings.forEach(w => { msg += `• ${w}\n`; });
      msg += '\n';
    }
    msg += `📦 ${result.stats.total_active_orders} הזמנות פעילות | `;
    msg += `${result.stats.total_tickets} כרטיסים | `;
    msg += `${result.stats.total_sold} נמכרו\n`;
  }
  return msg;
}

// ── Scheduled jobs ────────────────────────────────────────────────────────────

// Gmail check — every day at 08:00 UTC
cron.schedule('0 8 * * *', async () => {
  console.log('[CRON] Running daily Gmail email check…');
  try {
    const { checkEmailsAndImport, sendSummaryEmail } = require('./services/gmail-importer');
    const { sendWhatsAppSummary } = require('./services/whatsapp-notifier');
    const { google } = require('googleapis');

    // Import ALL sold orders, past games included: sales that land on match day would
    // otherwise never be imported (by 08:00 the next morning the game is already past).
    const { stats } = await checkEmailsAndImport();
    // The hourly watchdog imports during the day, so the morning summary lists everything that
    // entered the dashboard in the last 24h, not just what this run found.
    const importedOrders = require('./database').prepare(`SELECT * FROM orders WHERE deleted_at IS NULL
      AND created_at >= datetime('now','-24 hours') AND sales_channel IN ('StubHub','FootballTicketNet','Ticombo')`).all()
      .map(o => {
        const m = String(o.game_datetime || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4}),\s*(\d{1,2}):(\d{2})/);
        return { ...o, game_date: m ? new Date(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]) : null };
      });
    stats.imported = importedOrders.length;

    // Send notifications if there are new orders or no-date orders
    const hasNewOrNoDate = stats.imported > 0 || (importedOrders && importedOrders.some(o => !o.game_date));
    if (hasNewOrNoDate) {
      const auth = new google.auth.OAuth2(
        process.env.GOOGLE_CLIENT_ID,
        process.env.GOOGLE_CLIENT_SECRET,
        'urn:ietf:wg:oauth:2.0:oob'
      );
      auth.setCredentials({ refresh_token: process.env.GOOGLE_REFRESH_TOKEN });

      // Email summary
      await sendSummaryEmail(auth, stats, importedOrders).catch(e =>
        console.error('[CRON] Email summary failed:', e.message)
      );

      // WhatsApp summary
      await sendWhatsAppSummary(stats, importedOrders).catch(e =>
        console.error('[CRON] WhatsApp summary failed:', e.message)
      );
    }
  } catch (e) {
    console.error('[CRON] Gmail check failed:', e.message);
  }
});

// Daily WhatsApp report — every day at 19:00 UTC (22:00 Israel)
cron.schedule('0 19 * * *', async () => {
  console.log('[CRON] Sending daily WhatsApp report…');
  try {
    const db = require('./database');
    const { sendWhatsApp } = require('./services/whatsapp-notifier');
    const { getSinceSummary } = require('./services/audit');
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 19);
    const changes = getSinceSummary(since);
    const totalOrders = db.prepare("SELECT COUNT(*) n FROM orders").get().n;
    const upcomingOrders = db.prepare("SELECT COUNT(*) n FROM orders WHERE game_datetime >= date('now') AND (status IS NULL OR status != 'Cancelled')").get().n;
    let msg = `📊 *GameYield יומי — ${new Date().toLocaleDateString('he-IL')}*\n\n`;
    msg += `📦 סה"כ הזמנות: ${totalOrders} | עתידיות: ${upcomingOrders}\n\n`;
    if (changes.length === 0) {
      msg += '✅ אין שינויים אוטומטיים ב-24 שעות האחרונות\n';
    } else {
      msg += '*שינויים אוטומטיים (24 שעות):*\n';
      changes.forEach(c => {
        const action = c.action === 'INSERT' ? '➕ הוכנס' : '✏️ עודכן';
        msg += `${action} ${c.n}× — ${c.source}${c.field ? ' → ' + c.field : ''}\n`;
      });
    }
    await sendWhatsApp(msg).catch(e => console.error('[CRON] WhatsApp daily report failed:', e.message));
  } catch (e) {
    console.error('[CRON] Daily report failed:', e.message);
  }
});

// Daily local snapshot — every day at 01:00 UTC
cron.schedule('0 1 * * *', () => {
  console.log('[CRON] Running daily snapshot…');
  try {
    const { createSnapshot } = require('./services/snapshot');
    createSnapshot('daily');
  } catch (e) {
    console.error('[CRON] Daily snapshot failed:', e.message);
  }
});

// Google Drive backup — every day at 02:00 UTC (changed from bi-weekly)
cron.schedule('0 2 * * *', async () => {
  console.log('[CRON] Running scheduled Drive backup…');
  try {
    const { backupToDrive } = require('./services/gdrive-backup');
    await backupToDrive();
  } catch (e) {
    console.error('[CRON] Drive backup failed:', e.message);
  }
});

// Integrity check — every day at 07:45 UTC (15 min before Gmail import)
cron.schedule('45 7 * * *', async () => {
  console.log('[CRON] Running daily integrity check…');
  try {
    const { runIntegrityCheck } = require('./services/integrity-check');
    const { sendWhatsApp }      = require('./services/whatsapp-notifier');
    const result = runIntegrityCheck();
    // Always send — OK confirmation or alerts
    await sendWhatsApp(_buildIntegrityMessage(result)).catch(e =>
      console.error('[CRON] Integrity WhatsApp failed:', e.message)
    );
    if (!result.ok) {
      console.error('[CRON] Integrity issues found:', result.issues);
    }
  } catch (e) {
    console.error('[CRON] Integrity check failed:', e.message);
  }
});

// Import watchdog - every hour at :20. Lists every sale mail of every source, imports what is
// missing (so a sale reaches the dashboard within the hour, not next morning), alerts only on a problem.
cron.schedule('20 * * * *', async () => {
  try { await require('./services/import-health').checkImportHealth(); }
  catch (e) { console.error('[CRON] import-health failed:', e.message); }
}, { timezone: 'UTC' });

// Missing-costs check — every Sunday at 09:00 UTC (12:00 Israel)
cron.schedule('0 9 * * 0', async () => {
  console.log('[CRON] Running weekly missing-costs check…');
  try {
    const db = require('./database');
    const { sendWhatsApp } = require('./services/whatsapp-notifier');
    const missing = _getMissingCosts(db);
    if (missing.length > 0) {
      let msg = `⚠️ *GameYield — בדיקת שבועית: נתונים חסרים*\n\n`;
      msg += `ל-${missing.length} משחק/ים יש הזמנות אך חסרות עלויות רכישה:\n\n`;
      missing.forEach((g, i) => {
        msg += `${i + 1}. *${g.game_name}*\n`;
        msg += `   📦 הזמנות: ${g.order_count} | הכנסות: €${g.total_revenue.toFixed(2)}\n`;
      });
      msg += `\nאנא הזן עלויות דרך הדשבורד: https://game-dashboard-omri.fly.dev`;
      await sendWhatsApp(msg).catch(e => console.error('[CRON] missing-costs WhatsApp failed:', e.message));
    }
  } catch (e) {
    console.error('[CRON] Missing-costs check failed:', e.message);
  }
});

// Daily fixtures sync — 06:30 UTC (all 7 competitions). Daily (not weekly) so: (1) competitions
// football-data hasn't ingested for 2026/27 yet (PL/PD/CL/BL1 at launch) auto-appear the moment
// they land, and (2) date/time reschedules are detected within a day — important for a reseller.
// Cost is trivial (7 throttled requests/day).
// TheSportsDB competitions (Carabao Cup, Europa League) — 06:50 UTC, after football-data.
// Walks a 14-day window per competition because the free tier truncates season queries.
// Hot-game detection from bookmaker odds — 07:20 UTC, after fixtures are current.
cron.schedule('20 7 * * *', async () => {
  try {
    const { detectHotGames } = require('./services/hot-detect');
    const r = await detectHotGames();
    console.log('[cron] hot detect:', JSON.stringify(r.skipped ? r : { marked: r.marked, cleared: r.cleared, quota_left: r.remaining }));
  } catch (e) {
    console.error('[cron] hot detect failed:', e.message);
  }
}, { timezone: 'UTC' });

// StubHub from-price read + price-jump HOT detection — every 6h (07:35 run follows the odds pass, so its
// flags are in place (a fixture already hot keeps its source; the price still shows).
// Partial runs shout: a scraper that quietly reads nothing looks exactly like a quiet market.
cron.schedule('35 1,7,13,19 * * *', async () => {
  try {
    const { detectStubhubHot, PERFORMERS } = require('./services/stubhub-hot');
    const r = await detectStubhubHot();
    if (r.pages_failed.length || r.skipped_marking || r.truncated.length) {
      const { sendWhatsApp } = require('./services/whatsapp-notifier');
      await sendWhatsApp(`⚠️ StubHub hot check: ${r.pages_ok}/${PERFORMERS.length} clubs read`
        + (r.skipped_marking ? ` — flags NOT refreshed (${r.skipped_marking})` : '')
        + (r.truncated.length ? ` — partial lists: ${r.truncated.join(', ')}` : '')
        + (r.pages_failed.length ? ` — ${r.pages_failed.slice(0, 3).join(' | ')}` : ''));
    }
  } catch (e) {
    console.error('[cron] stubhub hot failed:', e.message);
  }
}, { timezone: 'UTC' });

// Cross-source verification — 07:10 UTC, after every sync has written. Reports only;
// it must never repair, or a bad source gets laundered into the DB by the very job
// meant to catch it.
cron.schedule('10 7 * * *', async () => {
  try {
    const { verifyFixtures, formatAlert } = require('./services/fixture-verify');
    const report = await verifyFixtures();
    console.log('[cron] fixture verify:', report.checked, 'checked,', report.mismatches.length, 'mismatches');
    const msg = formatAlert(report);
    if (msg) {
      const { sendWhatsApp } = require('./services/whatsapp-notifier');
      await sendWhatsApp(msg);
    }
  } catch (e) {
    console.error('[cron] fixture verify failed:', e.message);
  }
}, { timezone: 'UTC' });

// UEFA competitions — 06:40 UTC. The organiser's own feed; free, no key.
cron.schedule('40 6 * * *', async () => {
  try {
    const { syncUefa } = require('./services/uefa-sync');
    const r = await syncUefa();
    console.log('[cron] uefa sync:', JSON.stringify(r.totals));
  } catch (e) {
    console.error('[cron] uefa sync failed:', e.message);
  }
}, { timezone: 'UTC' });

// 07:30 UTC, after every fixtures source has run (06:30 football-data, 06:40 UEFA, 06:50 cups):
// check each competition really has fresh data and upcoming games. Silent when healthy.
cron.schedule('30 7 * * *', async () => {
  try {
    const { checkFixturesHealth } = require('./services/fixtures-watchdog');
    const h = checkFixturesHealth();
    console.log('[cron] fixtures watchdog:', h.ok ? 'ok' : JSON.stringify(h.problems));
    if (!h.ok) {
      const { sendWhatsApp } = require('./services/whatsapp-notifier');
      await sendWhatsApp(`⚠️ לוח המשחקים לא מסונכרן כמו שצריך:\n${h.problems.slice(0, 10).join('\n')}`);
    }
  } catch (e) {
    console.error('[cron] fixtures watchdog failed:', e.message);
  }
}, { timezone: 'UTC' });

cron.schedule('50 6 * * *', async () => {
  try {
    // ESPN, not TheSportsDB: the free SportsDB key caps a day at 3 events (see espn-sync.js).
    const { syncEspnCups } = require('./services/espn-sync');
    const r = await syncEspnCups();
    console.log('[cron] cups sync:', JSON.stringify(r.totals));
    // Unmatched team names mean cup fixtures exist that Omri's team filter cannot reach.
    // That is exactly the kind of gap that stays invisible unless it shouts.
    if (r.totals.unmatched > 0) {
      try {
        const { sendWhatsApp } = require('./services/whatsapp-notifier');
        const detail = r.errors.slice(0, 5).join(' | ');
        await sendWhatsApp(
          `⚠️ סנכרון גביעים: ${r.totals.unmatched} משחקים עם קבוצה לא מזוהה — לא יופיעו בסינון לפי קבוצה. ${detail}`
        );
      } catch (_) {}
    }
  } catch (e) {
    console.error('[cron] cups sync failed:', e.message);
  }
}, { timezone: 'UTC' });

cron.schedule('30 6 * * *', async () => {
  try {
    const db = require('./database');
    const { syncFixtures } = require('./services/fixtures-sync');
    const HE = { PL: 'אנגלית', PD: 'ספרדית', SA: 'איטלקית', CL: "צ'מפיונס", DED: 'הולנדית', BL1: 'גרמנית', FL1: 'צרפתית' };

    // Snapshot which competitions had data BEFORE the sync, so we can detect newly-published leagues.
    const countByComp = () => {
      const m = {};
      db.prepare('SELECT competition_code c, COUNT(*) n FROM fixtures GROUP BY competition_code').all().forEach(r => { m[r.c] = r.n; });
      return m;
    };
    const before = countByComp();

    const r = await syncFixtures();
    console.log('[cron] fixtures daily sync:', JSON.stringify(r.totals || r));

    // One-time alert: a competition that had 0 fixtures now has some → football-data just published it.
    const after = countByComp();
    const newlyPublished = Object.keys(after).filter(c => (before[c] || 0) === 0 && after[c] > 0);
    if (newlyPublished.length) {
      const lines = newlyPublished.map(c => `• ${HE[c] || c}: ${after[c]} משחקים`);
      const msg = `🗓️ לוח עונה — ליגות חדשות פורסמו ונטענו:\n${lines.join('\n')}\n\nזמין עכשיו בדשבורד: https://game-dashboard-omri.fly.dev/fixtures`;
      try {
        const { sendWhatsApp } = require('./services/whatsapp-notifier');
        await sendWhatsApp(msg);
        console.log('[cron] fixtures: notified newly-published leagues:', newlyPublished.join(', '));
      } catch (e) { console.error('[cron] fixtures notify failed:', e.message); }
    }
  } catch (e) {
    console.error('[cron] fixtures daily sync failed:', e.message);
  }
});

// ── Serve frontend ────────────────────────────────────────────────────────────
const frontendDist = path.join(__dirname, '../frontend/dist');
if (fs.existsSync(frontendDist)) {
  app.use(express.static(frontendDist));
  app.get('*', (req, res) => {
    res.sendFile(path.join(frontendDist, 'index.html'));
  });
}

// ── Startup: normalize all order game_names ───────────────────────────────
(function normalizeOrdersOnStartup() {
  try {
    const db = require('./database');
    const rows = db.prepare('SELECT DISTINCT game_name FROM orders WHERE game_name IS NOT NULL').all();
    let fixed = 0;
    for (const { game_name } of rows) {
      const normalized = normalizeGameName(game_name, db);
      if (normalized !== game_name) {
        db.prepare('UPDATE orders SET game_name = ? WHERE game_name = ?').run(normalized, game_name);
        console.log(`[startup] normalized: "${game_name}" → "${normalized}"`);
        fixed++;
      }
    }
    if (fixed > 0) console.log(`[startup] Fixed ${fixed} order game_name(s)`);
  } catch (e) {
    console.error('[startup] normalize orders failed:', e.message);
  }
})();

app.listen(PORT, '0.0.0.0', () => {
  console.log(`\n🚀 Server running at http://localhost:${PORT}`);
  console.log(`📸 Snapshot:        daily at 01:00 UTC  → /data/backups/ (14 days)`);
  console.log(`💾 Drive backup:    daily at 02:00 UTC  → Google Drive`);
  console.log(`🔍 Integrity check: daily at 07:45 UTC  → WhatsApp alert`);
  console.log(`📧 Gmail check:     daily at 08:00 UTC  → import new orders\n`);
});
