const { DatabaseSync } = require('node:sqlite');
const path = require('path');

// In production (Fly.io), use persistent volume at /data
const DB_PATH = process.env.NODE_ENV === 'production'
  ? '/data/games.db'
  : path.join(__dirname, 'games.db');
const db = new DatabaseSync(DB_PATH);

// Enable WAL mode and foreign keys via SQL
db.exec("PRAGMA journal_mode = WAL");
db.exec("PRAGMA foreign_keys = ON");

// Migrations
try { db.exec("ALTER TABLE games ADD COLUMN notes TEXT DEFAULT ''"); } catch (_) {}
try { db.exec("ALTER TABLE inventory ADD COLUMN member_number TEXT"); } catch (_) {}
try { db.exec("ALTER TABLE orders ADD COLUMN order_number TEXT"); } catch (_) {}
try { db.exec("ALTER TABLE orders ADD COLUMN sales_channel TEXT"); } catch (_) {}
try { db.exec("ALTER TABLE orders ADD COLUMN ticket_quantity INTEGER DEFAULT 1"); } catch (_) {}
try { db.exec("ALTER TABLE orders ADD COLUMN category TEXT"); } catch (_) {}
try { db.exec("ALTER TABLE orders ADD COLUMN row_seat TEXT"); } catch (_) {}
try { db.exec("ALTER TABLE orders ADD COLUMN game_datetime TEXT"); } catch (_) {}
try { db.exec("ALTER TABLE orders ADD COLUMN deleted_at DATETIME"); } catch (_) {}
// Real sale moment (ISO UTC) = the sale email's Gmail internalDate. created_at is the 08:00
// import time, which made "when do tickets sell" unanswerable (2026-10-25).
try { db.exec("ALTER TABLE orders ADD COLUMN sold_at TEXT"); } catch (_) {}
try { db.exec("ALTER TABLE games ADD COLUMN completed INTEGER DEFAULT 0"); } catch (_) {}
// Eli settlement: how much of eli_cost has actually been paid to Eli. Owed = eli_cost - eli_paid.
// Kept separate from profit — the cost is incurred whether or not it's been paid yet.
try { db.exec("ALTER TABLE games ADD COLUMN eli_paid REAL DEFAULT 0"); } catch (_) {}
// Club a neutral-venue game is credited to in the per-team profit view (NULL = none chosen)
try { db.exec("ALTER TABLE games ADD COLUMN profit_team TEXT"); } catch (_) {}
// JSON: how much of a neutral game belongs to side A; side B always gets the rest.
try { db.exec("ALTER TABLE games ADD COLUMN profit_split TEXT"); } catch (_) {}
// Hot Games (curated high-demand fixtures) — persist across syncs; sync never touches these.
try { db.exec("ALTER TABLE fixtures ADD COLUMN is_hot INTEGER DEFAULT 0"); } catch (_) {}
try { db.exec("ALTER TABLE fixtures ADD COLUMN hot_reason TEXT"); } catch (_) {}
// Reasons stored before 2026-12-23 told Omri to buy; keep the numbers, drop the advice.
try { db.exec("UPDATE fixtures SET hot_reason = REPLACE(hot_reason, ' - buying opportunity', '') WHERE hot_reason LIKE '% - buying opportunity%'"); } catch (_) {}
try { db.exec("ALTER TABLE fixtures ADD COLUMN hot_tier TEXT"); } catch (_) {}

db.exec(`
  CREATE TABLE IF NOT EXISTS games (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    date TEXT,
    tab_name TEXT,
    uploaded_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    total_revenue REAL,
    total_ticket_cost REAL,
    eli_cost REAL,
    total_all_costs REAL,
    net_profit REAL,
    margin_percent REAL,
    tickets_sold INTEGER,
    avg_buy_price REAL,
    avg_sell_price REAL,
    status_breakdown TEXT,
    issues TEXT
  );

  CREATE TABLE IF NOT EXISTS extra_costs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    game_id INTEGER REFERENCES games(id) ON DELETE CASCADE,
    label TEXT,
    amount REAL
  );

  CREATE TABLE IF NOT EXISTS inventory (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    game_id INTEGER REFERENCES games(id) ON DELETE SET NULL,
    game_name TEXT NOT NULL,
    game_date TEXT,
    seat TEXT,
    section TEXT,
    category TEXT,
    buy_price REAL DEFAULT 0,
    sell_price REAL DEFAULT 0,
    status TEXT DEFAULT 'Available',
    notes TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    buyer_name TEXT,
    buyer_email TEXT,
    buyer_phone TEXT,
    total_amount REAL DEFAULT 0,
    status TEXT DEFAULT 'Pending',
    notes TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER REFERENCES orders(id) ON DELETE CASCADE,
    inventory_id INTEGER REFERENCES inventory(id) ON DELETE CASCADE,
    sell_price REAL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts DATETIME DEFAULT CURRENT_TIMESTAMP,
    source TEXT NOT NULL,
    action TEXT NOT NULL,
    table_name TEXT,
    record_id TEXT,
    field TEXT,
    old_value TEXT,
    new_value TEXT,
    note TEXT
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS seasons (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    competition_code TEXT NOT NULL UNIQUE,
    source_season TEXT NOT NULL,
    start_date TEXT,
    end_date TEXT,
    is_default INTEGER DEFAULT 0,
    sort_order INTEGER DEFAULT 0,
    active INTEGER DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS teams (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    api_team_id INTEGER UNIQUE,
    name TEXT NOT NULL,
    full_name TEXT,
    tla TEXT,
    crest_url TEXT,
    is_tracked INTEGER DEFAULT 0,
    is_primary INTEGER DEFAULT 0,
    active INTEGER DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS fixtures (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    external_id INTEGER UNIQUE NOT NULL,
    season_id INTEGER REFERENCES seasons(id),
    competition_code TEXT DEFAULT 'PL',
    matchday INTEGER,
    stage TEXT,
    home_team_id INTEGER,
    away_team_id INTEGER,
    home_team TEXT,
    away_team TEXT,
    kickoff_utc TEXT,
    status TEXT,
    is_tracked INTEGER DEFAULT 0,
    previous_kickoff_utc TEXT,
    last_changed_at DATETIME,
    tickets_onsale_at TEXT,
    tickets_status TEXT DEFAULT 'unknown',
    tickets_info TEXT,
    tickets_source TEXT,
    manually_overridden INTEGER DEFAULT 0,
    last_synced_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_fixtures_season ON fixtures(season_id);
  CREATE INDEX IF NOT EXISTS idx_fixtures_kickoff ON fixtures(kickoff_utc);
  CREATE INDEX IF NOT EXISTS idx_fixtures_competition ON fixtures(competition_code);

  CREATE TABLE IF NOT EXISTS standings (
    competition_code TEXT NOT NULL,
    group_name TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL,
    team_id INTEGER,
    team_name TEXT,
    crest_url TEXT,
    played INTEGER, won INTEGER, draw INTEGER, lost INTEGER,
    goals_for INTEGER, goals_against INTEGER, goal_difference INTEGER,
    points INTEGER, form TEXT,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (competition_code, group_name, position)
  );
`);

// Which provider feeds each competition. football-data cannot serve the English cups or
// the Europa League on our plan, so those rows are fed by TheSportsDB and each sync must
// only walk its own competitions (added 2026-08-29).
try { db.exec("ALTER TABLE seasons ADD COLUMN source TEXT DEFAULT 'football-data'"); } catch (_) {}

// Rolling club strength from bookmaker odds. A single run only sees 1-2 fixtures per club,
// so one hard away tie makes a good side look weak; accumulating across runs converges on
// the club's real market standing (added 2026-08-29).
try {
  // One row per (club, fixture), not a running sum: re-running the job on the same day
  // must not count the same fixture twice, and a later run should REPLACE that fixture's
  // price with the newer market view rather than average the two.
  db.exec(`CREATE TABLE IF NOT EXISTS strength_obs (
    canon_team TEXT NOT NULL,
    event_id TEXT NOT NULL,
    display_name TEXT,
    prob REAL NOT NULL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (canon_team, event_id)
  )`);
} catch (_) {}

// Where a hot flag came from, and the score behind it. Manual curation must survive the
// automatic pass, and the score is stored so the heuristic can be argued with against real
// sales instead of trusted on faith (added 2026-08-29).
try { db.exec("ALTER TABLE fixtures ADD COLUMN hot_source TEXT"); } catch (_) {}
try { db.exec("ALTER TABLE fixtures ADD COLUMN hot_score REAL"); } catch (_) {}
// Anything already hot before this column existed was marked by hand.
try { db.exec("UPDATE fixtures SET hot_source='manual' WHERE is_hot=1 AND hot_source IS NULL"); } catch (_) {}

// Final scores for played fixtures (added 2026-08-24)
try { db.exec('ALTER TABLE fixtures ADD COLUMN home_score INTEGER'); } catch (_) {}
try { db.exec('ALTER TABLE fixtures ADD COLUMN away_score INTEGER'); } catch (_) {}
try { db.exec('ALTER TABLE fixtures ADD COLUMN winner TEXT'); } catch (_) {}

// StubHub "from" price (list price, no fees), one row per event per 6h slot: the history
// behind price-jump HOT detection and the card sparkline (services/stubhub-hot.js). Kept per
// event, not per fixture, so history survives a fixture that fails to match (2026-09-24).
// stubhub_price_obs held one day of fee-INCLUSIVE prices; comparing against it would fake a
// -24% drop on every game, so it is dropped rather than migrated.
try { db.exec('DROP TABLE IF EXISTS stubhub_price_obs'); } catch (_) {}
try {
  db.exec(`CREATE TABLE IF NOT EXISTS stubhub_price_log (
    event_id INTEGER NOT NULL,
    obs_at TEXT NOT NULL,
    name TEXT,
    kickoff_utc TEXT,
    min_price REAL NOT NULL,
    tickets INTEGER,
    url TEXT,
    PRIMARY KEY (event_id, obs_at)
  )`);
} catch (_) {}
// Latest StubHub reading on the fixture itself, so every card can show "from €X" + the move.
for (const col of ['sh_event_id INTEGER', 'sh_url TEXT', 'sh_min_price REAL', 'sh_tickets INTEGER',
                   'sh_change_pct REAL', 'sh_change_days INTEGER', 'sh_insight TEXT', 'sh_checked_at TEXT']) {
  try { db.exec(`ALTER TABLE fixtures ADD COLUMN ${col}`); } catch (_) {}
}

// Seed default watermark on first deploy (set to today so only future emails are checked)
try {
  const _today = new Date();
  const _ds = `${_today.getFullYear()}/${String(_today.getMonth()+1).padStart(2,'0')}/${String(_today.getDate()).padStart(2,'0')}`;
  db.exec(`INSERT OR IGNORE INTO settings (key, value) VALUES ('gmail_last_checked_at', '${_ds}')`);
} catch (_) {}

// Seed competitions (league tabs). INSERT OR IGNORE keeps it idempotent.
const COMPETITIONS = [
  ['Premier League 2026/27', 'PL',  '2026', '2026-08-21', '2027-05-30', 1, 0],
  ['La Liga 2026/27',        'PD',  '2026', null, null, 0, 1],
  ['Serie A 2026/27',        'SA',  '2026', null, null, 0, 2],
  ['Champions League 2026/27','CL', '2026', null, null, 0, 3],
  ['Eredivisie 2026/27',     'DED', '2026', null, null, 0, 4],
  ['Bundesliga 2026/27',     'BL1', '2026', null, null, 0, 5],
  ['Ligue 1 2026/27',        'FL1', '2026', null, null, 0, 6],
  // Served by TheSportsDB, not football-data — the free football-data plan has neither.
  ['Carabao Cup 2026/27',    'EFL', '2026', null, null, 0, 7],
  ['Europa League 2026/27',  'UEL', '2026', null, null, 0, 8],
  ['FA Cup 2026/27',         'FAC', '2026', null, null, 0, 9],
];
const _seedSeason = db.prepare(
  `INSERT OR IGNORE INTO seasons (name, competition_code, source_season, start_date, end_date, is_default, sort_order)
   VALUES (?, ?, ?, ?, ?, ?, ?)`
);
for (const c of COMPETITIONS) { try { _seedSeason.run(...c); } catch (_) {} }
try {
  db.exec("UPDATE seasons SET source='espn' WHERE competition_code IN ('EFL','FAC')");
  db.exec("UPDATE seasons SET source='uefa' WHERE competition_code IN ('CL','UEL')");
} catch (_) {}

// Tracked teams Omri works with — football-data team ids are stable.
// First sync fills crest_url/full_name; here we ensure the row exists with the tracking flag.
const TRACKED_TEAMS = [
  [57,  'Arsenal',          1], // [api_team_id, display name, is_primary]
  [61,  'Chelsea',          0],
  [67,  'Newcastle United', 0],
  [64,  'Liverpool',        0],
  [65,  'Manchester City',  0],
  [66,  'Manchester United',0],
  [63,  'Fulham',           0],
  [402, 'Brentford',        0],
  [354, 'Crystal Palace',   0],
  [62,  'Everton',          0],
];
const _seedTeam = db.prepare(
  `INSERT INTO teams (api_team_id, name, is_tracked, is_primary)
   VALUES (?, ?, 1, ?)
   ON CONFLICT(api_team_id) DO UPDATE SET is_tracked=1, is_primary=excluded.is_primary`
);
for (const t of TRACKED_TEAMS) { try { _seedTeam.run(t[0], t[1], t[2]); } catch (_) {} }

module.exports = db;
