const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const db = require('../database');
const { parseGameFile } = require('../utils/parser');
const audit = require('../services/audit');

const upload = multer({
  dest: path.join(__dirname, '../uploads/'),
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (['.xlsx', '.xls', '.csv'].includes(ext)) cb(null, true);
    else cb(new Error('Only Excel/CSV files are allowed'));
  },
});

// POST /api/games/upload
router.post('/upload', upload.single('file'), (req, res) => {
  try {
    const { name, date, tabName } = req.body;
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    if (!name) return res.status(400).json({ error: 'Game name is required' });

    // Parse extra costs from JSON string
    let extraCosts = [];
    try {
      extraCosts = JSON.parse(req.body.extraCosts || '[]');
    } catch (_) {}

    const parsed = parseGameFile(req.file.path, tabName);

    // Calculate totals
    const extraTotal = extraCosts.reduce((s, c) => s + (parseFloat(c.amount) || 0), 0);
    const totalAllCosts = round2(parsed.totalTicketCost + parsed.eliCost + extraTotal);
    const netProfit = round2(parsed.totalRevenue - totalAllCosts);
    const marginPercent = parsed.totalRevenue > 0
      ? round2((netProfit / parsed.totalRevenue) * 100)
      : 0;

    const stmt = db.prepare(`
      INSERT INTO games (name, date, tab_name, total_revenue, total_ticket_cost,
        eli_cost, total_all_costs, net_profit, margin_percent,
        tickets_sold, avg_buy_price, avg_sell_price, status_breakdown, issues)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const result = stmt.run(
      name, date || null, parsed.sheetUsed,
      parsed.totalRevenue, parsed.totalTicketCost,
      parsed.eliCost, totalAllCosts, netProfit, marginPercent,
      parsed.ticketsSold, parsed.avgBuyPrice, parsed.avgSellPrice,
      JSON.stringify(parsed.statusBreakdown),
      JSON.stringify(parsed.issues)
    );

    const gameId = result.lastInsertRowid;

    if (extraCosts.length > 0) {
      const costStmt = db.prepare(
        'INSERT INTO extra_costs (game_id, label, amount) VALUES (?, ?, ?)'
      );
      for (const cost of extraCosts) {
        if (cost.label) costStmt.run(gameId, cost.label, parseFloat(cost.amount) || 0);
      }
    }

    // Clean up uploaded file
    fs.unlinkSync(req.file.path);

    res.json({ id: gameId, name, netProfit, marginPercent });
  } catch (err) {
    console.error('Upload error:', err);
    if (req.file?.path) {
      try { fs.unlinkSync(req.file.path); } catch (_) {}
    }
    res.status(500).json({ error: err.message });
  }
});

// POST /api/games/close-by-name — finalize a completed game with costs
// Body: { game_name, total_ticket_cost, eli_cost, game_date? }
router.post('/close-by-name', (req, res) => {
  try {
    const { game_name, total_ticket_cost, eli_cost, game_date, total_revenue: revenueOverride, tickets_sold: ticketsSoldOverride } = req.body;
    if (!game_name) return res.status(400).json({ error: 'game_name is required' });

    const ticketCost = parseFloat(total_ticket_cost) || 0;
    const eliC = parseFloat(eli_cost) || 0;

    // Use manual override if provided, otherwise compute from orders
    let totalRevenue;
    if (revenueOverride != null && revenueOverride !== '') {
      totalRevenue = round2(parseFloat(revenueOverride) || 0);
    } else {
      const revRow = db.prepare(`
        SELECT COALESCE(SUM(total_amount), 0) AS rev
        FROM orders
        WHERE game_name = ? AND deleted_at IS NULL
          AND (status IS NULL OR status != 'Cancelled')
      `).get(game_name);
      totalRevenue = round2(revRow.rev);
    }

    // Use manual override if provided, otherwise compute from orders
    let ticketsSold;
    if (ticketsSoldOverride != null && ticketsSoldOverride !== '') {
      ticketsSold = parseInt(ticketsSoldOverride);
    } else {
      const tktRow = db.prepare(`
        SELECT COALESCE(SUM(ticket_quantity), COUNT(*)) AS tkt
        FROM orders
        WHERE game_name = ? AND deleted_at IS NULL
          AND (status IS NULL OR status != 'Cancelled')
      `).get(game_name);
      ticketsSold = tktRow.tkt || 0;
    }

    const totalAllCosts = round2(ticketCost + eliC);
    const netProfit = round2(totalRevenue - totalAllCosts);
    const marginPercent = totalRevenue > 0 ? round2((netProfit / totalRevenue) * 100) : 0;

    // Upsert into games table
    const existing = db.prepare('SELECT id FROM games WHERE name = ?').get(game_name);
    let gameId;
    if (existing) {
      db.prepare(`
        UPDATE games SET total_revenue = ?, total_ticket_cost = ?, eli_cost = ?,
          total_all_costs = ?, net_profit = ?, margin_percent = ?, tickets_sold = ?,
          completed = 1, date = COALESCE(?, date)
        WHERE id = ?
      `).run(totalRevenue, ticketCost, eliC, totalAllCosts, netProfit, marginPercent,
             ticketsSold, game_date || null, existing.id);
      gameId = existing.id;
    } else {
      const r = db.prepare(`
        INSERT INTO games (name, date, total_revenue, total_ticket_cost, eli_cost,
          total_all_costs, net_profit, margin_percent, tickets_sold, completed)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
      `).run(game_name, game_date || null, totalRevenue, ticketCost, eliC,
             totalAllCosts, netProfit, marginPercent, ticketsSold);
      gameId = r.lastInsertRowid;
    }

    const result = db.prepare('SELECT * FROM games WHERE id = ?').get(gameId);
    res.json(result);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/games
router.get('/', (req, res) => {
  try {
    const gamesFromTable = db.prepare(`
      SELECT id, name, date, uploaded_at, total_revenue, total_ticket_cost,
        eli_cost, eli_paid, total_all_costs, net_profit, margin_percent, tickets_sold, completed, profit_team, profit_split
      FROM games ORDER BY date DESC, uploaded_at DESC
    `).all();

    // Build channels breakdown map: game_name → { channel → { count, revenue } }
    const channelRows = db.prepare(`
      SELECT game_name, COALESCE(sales_channel, 'Unknown') AS sales_channel,
        COUNT(*) AS cnt, COALESCE(SUM(total_amount), 0) AS rev
      FROM orders
      WHERE deleted_at IS NULL AND (status IS NULL OR status != 'Cancelled')
      GROUP BY game_name, sales_channel
    `).all();
    const channelMap = {};
    for (const row of channelRows) {
      if (!channelMap[row.game_name]) channelMap[row.game_name] = {};
      channelMap[row.game_name][row.sales_channel] = { count: row.cnt, revenue: row.rev };
    }

    // Derived date from orders — fallback when a games-table row has no date of its own,
    // so season bucketing never falls back to "no date" for a game that clearly has one.
    const orderDateRows = db.prepare(`
      SELECT game_name, MAX(game_datetime) AS dt
      FROM orders
      WHERE deleted_at IS NULL AND game_datetime IS NOT NULL AND game_name IS NOT NULL
      GROUP BY game_name
    `).all();
    const orderDateMap = {};
    for (const r of orderDateRows) {
      const m = String(r.dt).match(/(\d{2})\/(\d{2})\/(\d{4})/);
      if (m) orderDateMap[r.game_name] = `${m[3]}-${m[2]}-${m[1]}`;
    }

    // Add source flag + channels to games-table entries; fill a missing date from orders.
    const gamesWithSource = gamesFromTable.map(g => ({ ...g, date: g.date || orderDateMap[g.name] || null, source: 'games', channels: channelMap[g.name] || {} }));

    // Get names of games already in the games table (for deduplication)
    const gamesTableNames = new Set(gamesFromTable.map(g => g.name));

    // Aggregate inventory-only games: games that exist in inventory but NOT in games table
    const inventoryGames = db.prepare(`
      SELECT
        i.game_name AS name,
        i.game_date AS date,
        COUNT(*) AS tickets_total,
        SUM(CASE WHEN i.status IN ('Sold','Delivered') THEN i.sell_price ELSE 0 END) AS inv_revenue,
        SUM(i.buy_price) AS total_all_costs,
        COALESCE((
          SELECT SUM(o.total_amount)
          FROM orders o
          WHERE o.game_name = i.game_name
            AND o.deleted_at IS NULL
            AND (o.status IS NULL OR o.status != 'Cancelled')
        ), 0) AS orders_revenue,
        COALESCE((
          SELECT COUNT(*)
          FROM orders o
          WHERE o.game_name = i.game_name
            AND o.deleted_at IS NULL
            AND (o.status IS NULL OR o.status != 'Cancelled')
        ), 0) AS orders_count
      FROM inventory i
      GROUP BY i.game_name
      ORDER BY i.game_date DESC, i.game_name
    `).all();

    const inventoryOnlyGames = inventoryGames
      .filter(g => !gamesTableNames.has(g.name))
      .map(g => {
        // Use orders revenue if available, otherwise fall back to sold-tickets revenue
        const revenue = g.orders_revenue > 0 ? g.orders_revenue : (g.inv_revenue || 0);
        const costs = g.total_all_costs || 0;
        const netProfit = round2(revenue - costs);
        const marginPercent = revenue > 0 ? round2((netProfit / revenue) * 100) : 0;
        return {
          id: null,
          name: g.name,
          date: g.date,
          uploaded_at: null,
          total_revenue: round2(revenue),
          total_ticket_cost: round2(costs),
          eli_cost: 0,
          eli_paid: 0,
          total_all_costs: round2(costs),
          net_profit: netProfit,
          margin_percent: marginPercent,
          tickets_sold: g.tickets_total || 0,
          orders_count: g.orders_count || 0,
          source: 'inventory',
          channels: channelMap[g.name] || {},
        };
      });

    // Track all names already covered
    const inventoryOnlyNames = new Set(inventoryOnlyGames.map(g => g.name));

    // Orders-only games: exist in orders but NOT in games table and NOT in inventory
    const ordersOnlyRows = db.prepare(`
      SELECT
        game_name AS name,
        MAX(game_datetime) AS game_datetime,
        COUNT(*) AS order_count,
        COALESCE(SUM(ticket_quantity), COUNT(*)) AS tickets_sold,
        ROUND(SUM(total_amount), 2) AS total_revenue
      FROM orders
      WHERE deleted_at IS NULL
        AND (status IS NULL OR status != 'Cancelled')
        AND game_name IS NOT NULL
      GROUP BY game_name
    `).all();

    const todayISO = new Date().toISOString().slice(0, 10); // "YYYY-MM-DD"

    const ordersOnlyGames = ordersOnlyRows
      .filter(g => !gamesTableNames.has(g.name) && !inventoryOnlyNames.has(g.name))
      .map(g => {
        // Parse "Day, DD/MM/YYYY, HH:MM" → "YYYY-MM-DD"
        let date = null;
        if (g.game_datetime && g.game_datetime.length >= 15) {
          const dd = g.game_datetime.slice(5, 7);
          const mm = g.game_datetime.slice(8, 10);
          const yyyy = g.game_datetime.slice(11, 15);
          if (dd && mm && yyyy) date = `${yyyy}-${mm}-${dd}`;
        }
        // RULE: only show orders-only games AFTER the game date has STRICTLY passed.
        // Games playing today OR in the future are hidden until user sends cost summary.
        // "passed" = yesterday or earlier (date < today, NOT today itself)
        if (date && date >= todayISO) return null;
        return {
          id: null,
          name: g.name,
          date,
          uploaded_at: null,
          total_revenue: g.total_revenue || 0,
          total_ticket_cost: 0,
          eli_cost: 0,
          eli_paid: 0,
          total_all_costs: 0,
          net_profit: null,
          margin_percent: null,
          tickets_sold: g.tickets_sold || 0,
          orders_count: g.order_count || 0,
          source: 'orders',
          channels: channelMap[g.name] || {},
        };
      });

    const games = [...gamesWithSource, ...inventoryOnlyGames, ...ordersOnlyGames.filter(Boolean)].sort((a, b) => {
      const da = a.date || '';
      const db2 = b.date || '';
      if (da > db2) return -1;
      if (da < db2) return 1;
      return 0;
    });

    const summary = {
      totalRevenue: games.reduce((s, g) => s + (g.total_revenue || 0), 0),
      totalCosts: games.reduce((s, g) => s + (g.total_all_costs || 0), 0),
      netProfit: games.reduce((s, g) => s + (g.net_profit || 0), 0),
      totalTickets: games.reduce((s, g) => s + (g.tickets_sold || 0), 0),
      gameCount: games.length,
    };
    summary.avgMargin = summary.totalRevenue > 0
      ? round2((summary.netProfit / summary.totalRevenue) * 100)
      : 0;

    res.json({ games, summary });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/games/by-name/:name
router.get('/by-name/:name', (req, res) => {
  try {
    const name = decodeURIComponent(req.params.name);
    const game = db.prepare('SELECT * FROM games WHERE name = ?').get(name);
    if (!game) return res.json({ id: null, name, source: 'inventory' });
    res.json(game);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/games/:id
router.get('/:id', (req, res) => {
  try {
    const game = db.prepare('SELECT * FROM games WHERE id = ?').get(req.params.id);
    if (!game) return res.status(404).json({ error: 'Game not found' });

    const extraCosts = db.prepare(
      'SELECT * FROM extra_costs WHERE game_id = ? ORDER BY id'
    ).all(req.params.id);

    game.status_breakdown = safeParse(game.status_breakdown, {});
    game.issues = safeParse(game.issues, {});
    game.extra_costs = extraCosts;

    res.json(game);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/games/:id/costs
router.put('/:id/costs', (req, res) => {
  try {
    const { extraCosts } = req.body;
    const game = db.prepare(
      'SELECT total_revenue, total_ticket_cost, eli_cost FROM games WHERE id = ?'
    ).get(req.params.id);
    if (!game) return res.status(404).json({ error: 'Game not found' });

    // Replace extra costs
    db.prepare('DELETE FROM extra_costs WHERE game_id = ?').run(req.params.id);

    const costStmt = db.prepare(
      'INSERT INTO extra_costs (game_id, label, amount) VALUES (?, ?, ?)'
    );
    let extraTotal = 0;
    for (const cost of (extraCosts || [])) {
      if (cost.label) {
        const amt = parseFloat(cost.amount) || 0;
        costStmt.run(req.params.id, cost.label, amt);
        extraTotal += amt;
      }
    }

    const totalAllCosts = round2(game.total_ticket_cost + game.eli_cost + extraTotal);
    const netProfit = round2(game.total_revenue - totalAllCosts);
    const marginPercent = game.total_revenue > 0
      ? round2((netProfit / game.total_revenue) * 100)
      : 0;

    db.prepare(`
      UPDATE games SET total_all_costs = ?, net_profit = ?, margin_percent = ? WHERE id = ?
    `).run(totalAllCosts, netProfit, marginPercent, req.params.id);

    const updated = db.prepare('SELECT * FROM games WHERE id = ?').get(req.params.id);
    updated.status_breakdown = safeParse(updated.status_breakdown, {});
    updated.issues = safeParse(updated.issues, {});
    updated.extra_costs = db.prepare(
      'SELECT * FROM extra_costs WHERE game_id = ? ORDER BY id'
    ).all(req.params.id);

    res.json(updated);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/games/:id/notes
router.put('/:id/notes', (req, res) => {
  try {
    const { notes } = req.body;
    const result = db.prepare('UPDATE games SET notes = ? WHERE id = ?').run(notes || '', req.params.id);
    if (result.changes === 0) return res.status(404).json({ error: 'Game not found' });
    res.json({ success: true, notes: notes || '' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/games/:id/eli-payment — record how much of Eli's cost has been paid.
// Does NOT touch net_profit: the cost stands whether paid or not; this is settlement only.
router.put('/:id/eli-payment', (req, res) => {
  try {
    const game = db.prepare('SELECT id, eli_cost FROM games WHERE id = ?').get(req.params.id);
    if (!game) return res.status(404).json({ error: 'Game not found' });
    const eliPaid = Math.max(0, round2(parseFloat(req.body.eli_paid) || 0));
    db.prepare('UPDATE games SET eli_paid = ? WHERE id = ?').run(eliPaid, req.params.id);
    const owed = round2((game.eli_cost || 0) - eliPaid);
    res.json({ id: game.id, eli_cost: game.eli_cost || 0, eli_paid: eliPaid, eli_owed: owed });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/games/:id/profit-split { team_a, team_b, revenue, cost, eli, tickets } - side A's amounts (EUR).
// Side B gets the rest, so the two sides always add up to the game. Never touches the game's own amounts.
router.put('/:id/profit-split', (req, res) => {
  try {
    const game = db.prepare('SELECT * FROM games WHERE id = ?').get(req.params.id);
    if (!game) return res.status(404).json({ error: 'Game not found' });
    const name = v => (typeof v === 'string' && v.trim() && v.trim().length <= 80 ? v.trim() : null);
    const team_a = name(req.body.team_a), team_b = name(req.body.team_b);
    if (!team_a || !team_b || team_a === team_b) return res.status(400).json({ error: 'Two different teams are required' });
    const totals = { revenue: game.total_revenue, cost: game.total_ticket_cost, eli: game.eli_cost, tickets: game.tickets_sold };
    const split = { team_a, team_b, base: {} };
    for (const [k, t] of Object.entries(totals)) {
      const v = req.body[k], max = round2(t || 0);
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || round2(v) > max || (k === 'tickets' && !Number.isInteger(v))) {
        return res.status(400).json({ error: `${k} must be between 0 and ${max}` });
      }
      split[k] = round2(v);
      split.base[k] = max;
    }
    const value = JSON.stringify(split);
    db.prepare('UPDATE games SET profit_split = ?, profit_team = NULL WHERE id = ?').run(value, game.id);
    audit.log({ source: 'manual', action: 'UPDATE', table_name: 'games', record_id: game.id, field: 'profit_split', old_value: game.profit_split || game.profit_team, new_value: value });
    res.json({ id: game.id, profit_team: null, profit_split: value });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/games/:id/profit-team { team } - club this game's profit is credited to; null clears it.
// Grouping only: never touches any amount.
router.put('/:id/profit-team', (req, res) => {
  try {
    const { team } = req.body;
    if (team !== null && (typeof team !== 'string' || !team.trim() || team.trim().length > 80)) {
      return res.status(400).json({ error: 'team must be a name (max 80 chars) or null' });
    }
    const game = db.prepare('SELECT id, profit_team, profit_split FROM games WHERE id = ?').get(req.params.id);
    if (!game) return res.status(404).json({ error: 'Game not found' });
    const value = team === null ? null : team.trim();
    db.prepare('UPDATE games SET profit_team = ?, profit_split = NULL WHERE id = ?').run(value, game.id);
    audit.log({ source: 'manual', action: 'UPDATE', table_name: 'games', record_id: game.id, field: 'profit_team', old_value: game.profit_split || game.profit_team, new_value: value });
    res.json({ id: game.id, profit_team: value, profit_split: null });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/games/:id
router.put('/:id', (req, res) => {
  try {
    const game = db.prepare('SELECT * FROM games WHERE id = ?').get(req.params.id);
    if (!game) return res.status(404).json({ error: 'Game not found' });

    const { name, date } = req.body;
    const newName = (name !== undefined ? name : game.name) || game.name;
    const newDate = date !== undefined ? (date || null) : game.date;

    db.prepare('UPDATE games SET name = ?, date = ? WHERE id = ?').run(newName, newDate, req.params.id);

    const updated = db.prepare('SELECT * FROM games WHERE id = ?').get(req.params.id);
    res.json(updated);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/games/:id
router.delete('/:id', (req, res) => {
  try {
    const game = db.prepare('SELECT * FROM games WHERE id = ?').get(req.params.id);
    if (!game) return res.status(404).json({ error: 'Game not found' });

    // Delete related inventory tickets first
    db.prepare('DELETE FROM inventory WHERE game_name = ?').run(game.name);

    db.prepare('DELETE FROM games WHERE id = ?').run(req.params.id);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/games/:id/inventory
router.get('/:id/inventory', (req, res) => {
  try {
    const rows = db.prepare(`
      SELECT i.*, oi.order_id
      FROM inventory i
      LEFT JOIN order_items oi ON oi.inventory_id = i.id
      WHERE i.game_name = (SELECT name FROM games WHERE id = ?)
      ORDER BY i.category, i.seat
    `).all(req.params.id);
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/games/:id/orders
router.get('/:id/orders', (req, res) => {
  try {
    const rows = db.prepare(`
      SELECT o.*, COUNT(oi.id) AS item_count, COALESCE(SUM(oi.sell_price),0) AS items_total
      FROM orders o
      LEFT JOIN order_items oi ON oi.order_id = o.id
      WHERE (o.game_name = (SELECT name FROM games WHERE id = ?) OR o.game_id = ?)
        AND o.deleted_at IS NULL
        AND (o.status IS NULL OR o.status != 'Cancelled')
      GROUP BY o.id
      ORDER BY o.created_at DESC
    `).all(req.params.id, req.params.id);

    // Add items_total fallback: if order_items exist but sum to 0, use total_amount
    const result = rows.map(o => {
      const itemsTotal = Number(o.items_total) || 0;
      return { ...o, items_total: itemsTotal > 0 ? itemsTotal : (Number(o.total_amount) || 0) };
    });

    res.json(result);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/games/:id/summary
router.put('/:id/summary', (req, res) => {
  try {
    const game = db.prepare('SELECT * FROM games WHERE id = ?').get(req.params.id);
    if (!game) return res.status(404).json({ error: 'Game not found' });

    const totalRevenue = parseFloat(req.body.total_revenue) || 0;
    const totalTicketCost = parseFloat(req.body.total_ticket_cost) || 0;
    const eliCost = parseFloat(req.body.eli_cost) || 0;
    const notes = req.body.notes !== undefined ? req.body.notes : game.notes;

    const extraSum = db.prepare(
      'SELECT COALESCE(SUM(amount),0) AS s FROM extra_costs WHERE game_id = ?'
    ).get(req.params.id).s;

    const totalAllCosts = round2(totalTicketCost + eliCost + extraSum);
    const netProfit = round2(totalRevenue - totalAllCosts);
    const marginPercent = totalRevenue > 0 ? round2((netProfit / totalRevenue) * 100) : 0;

    db.prepare(`
      UPDATE games
      SET total_revenue = ?, total_ticket_cost = ?, eli_cost = ?, notes = ?,
          total_all_costs = ?, net_profit = ?, margin_percent = ?
      WHERE id = ?
    `).run(totalRevenue, totalTicketCost, eliCost, notes,
           totalAllCosts, netProfit, marginPercent, req.params.id);

    const updated = db.prepare('SELECT * FROM games WHERE id = ?').get(req.params.id);
    updated.status_breakdown = safeParse(updated.status_breakdown, {});
    updated.issues = safeParse(updated.issues, {});
    updated.extra_costs = db.prepare(
      'SELECT * FROM extra_costs WHERE game_id = ? ORDER BY id'
    ).all(req.params.id);

    res.json(updated);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/games/:id/summary/upload
router.post('/:id/summary/upload', upload.single('file'), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

    const game = db.prepare('SELECT * FROM games WHERE id = ?').get(req.params.id);
    if (!game) {
      fs.unlinkSync(req.file.path);
      return res.status(404).json({ error: 'Game not found' });
    }

    const tabName = req.body.tab_name || undefined;
    const parsed = parseGameFile(req.file.path, tabName);
    fs.unlinkSync(req.file.path);

    const extraSum = db.prepare(
      'SELECT COALESCE(SUM(amount),0) AS s FROM extra_costs WHERE game_id = ?'
    ).get(req.params.id).s;

    const totalAllCosts = round2(parsed.totalTicketCost + parsed.eliCost + extraSum);
    const netProfit = round2(parsed.totalRevenue - totalAllCosts);
    const marginPercent = parsed.totalRevenue > 0
      ? round2((netProfit / parsed.totalRevenue) * 100)
      : 0;

    db.prepare(`
      UPDATE games
      SET total_revenue = ?, total_ticket_cost = ?, eli_cost = ?, tab_name = ?,
          total_all_costs = ?, net_profit = ?, margin_percent = ?
      WHERE id = ?
    `).run(parsed.totalRevenue, parsed.totalTicketCost, parsed.eliCost, parsed.sheetUsed,
           totalAllCosts, netProfit, marginPercent, req.params.id);

    const updated = db.prepare('SELECT * FROM games WHERE id = ?').get(req.params.id);
    updated.status_breakdown = safeParse(updated.status_breakdown, {});
    updated.issues = safeParse(updated.issues, {});
    updated.extra_costs = db.prepare(
      'SELECT * FROM extra_costs WHERE game_id = ? ORDER BY id'
    ).all(req.params.id);

    res.json(updated);
  } catch (err) {
    console.error(err);
    if (req.file?.path) {
      try { fs.unlinkSync(req.file.path); } catch (_) {}
    }
    res.status(500).json({ error: err.message });
  }
});

function round2(n) {
  return Math.round(n * 100) / 100;
}

function safeParse(val, fallback = {}) {
  if (!val || val === 'null' || val === 'undefined') return fallback;
  try {
    const parsed = JSON.parse(val);
    return parsed ?? fallback;
  } catch (_) {
    return fallback;
  }
}

module.exports = router;
