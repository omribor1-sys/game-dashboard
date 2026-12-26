'use strict';
// Import watchdog. The importer finds sales with ONE Gmail query per source; when StubHub
// changed its subject line (2026-11, "ticket" -> "tickets") that query silently matched
// nothing for two weeks. This check does NOT reuse those queries: it lists every StubHub
// mail of the last N days, keeps anything that reads like a sale, and asks the DB whether
// each order number exists. Missing -> re-run the import for the window -> still missing
// or unreadable -> alert (Telegram + WhatsApp). Result is stored so a second machine can
// see the watchdog itself is alive (settings.import_health_last).

const { google } = require('googleapis');
const db = require('../database');

// Every channel the importer handles. `query` is deliberately broader than the importer's own
// query (sender only); `sale` picks the sale mails; `order` reads the order number as the DB stores it.
const SOURCES = [
  { name: 'StubHub', query: 'from:stubhub',
    sale: /\byou sold\b|\bsold your\b|tickets? (?:have|has) (?:been )?sold/i,
    order: /OrderID\s*#\s*(\d{6,12})|Order\s*(?:#|No\.?|number)\s*:?\s*(\d{6,12})/i },
  { name: 'FootballTicketNet', query: 'from:footballticketnet',
    sale: /tickets? (?:have|has) been sold/i,
    order: /Order\s*(?:ID)?\s*:?\s*(TK-\d{6,12})|Order\s+(?:ID\s+)?(\d{6,12})\b/i },
  { name: 'Ticombo', query: 'from:ticombo.com',
    sale: /tickets are sold/i,
    order: /Order\s*#:\s*([A-Za-z0-9]{6,16})/i },
];
const SALE_SUBJECT = SOURCES[0].sale; // kept for the test

function orderNumberOf(subject, body, re = SOURCES[0].order) {
  const m = String(subject || '').match(re) || String(body || '').match(re);
  return m ? (m[1] || m[2]) : null;
}

function orderExists(n) {
  return !!db.prepare('SELECT 1 FROM orders WHERE order_number = ?').get(String(n));
}

// Orders the import DID take in the window but could not read in full. The order exists, so the
// check above is happy - that is how "2 tickets" was stored as 1 for two weeks (2026-12-10).
function listIncomplete(days) {
  return db.prepare(`
    SELECT order_number, sales_channel, ticket_quantity, game_datetime FROM orders
    WHERE deleted_at IS NULL AND (status IS NULL OR status != 'Cancelled')
      AND sales_channel IN (${SOURCES.map(() => '?').join(',')})
      AND created_at >= datetime('now', ?)
      AND (ticket_quantity IS NULL OR game_datetime IS NULL)
  `).all(...SOURCES.map(s => s.name), `-${Number(days)} days`).map(o => ({
    source: o.sales_channel, order: o.order_number,
    lacks: [o.ticket_quantity == null && 'quantity', !o.game_datetime && 'game date'].filter(Boolean).join(' + '),
  }));
}

// Every sale mail of every source in the window -> { source, order, subject, date }.
// order = null means a sale mail we cannot read (a format change) - reported, never ignored.
async function listSaleMails(days) {
  const { getOAuth2Client, getPlainText } = require('./gmail-importer');
  const gmail = google.gmail({ version: 'v1', auth: getOAuth2Client() });
  const out = [];
  for (const src of SOURCES) {
    const ids = [];
    let pageToken;
    do {
      const r = await gmail.users.messages.list({ userId: 'me', q: `${src.query} newer_than:${days}d`, maxResults: 100, pageToken });
      ids.push(...(r.data.messages || []).map(m => m.id));
      pageToken = r.data.nextPageToken;
    } while (pageToken && ids.length < 2000);
    for (const id of ids) {
      const meta = await gmail.users.messages.get({ userId: 'me', id, format: 'metadata', metadataHeaders: ['Subject'] });
      const subject = (meta.data.payload.headers.find(h => h.name.toLowerCase() === 'subject') || {}).value || '';
      if (!src.sale.test(subject) || /^\s*(re|fwd?):/i.test(subject)) continue;
      let order = orderNumberOf(subject, '', src.order);
      if (!order) {
        const full = await gmail.users.messages.get({ userId: 'me', id, format: 'full' });
        order = orderNumberOf(subject, getPlainText(full.data.payload), src.order);
      }
      out.push({ source: src.name, order, subject, date: new Date(Number(meta.data.internalDate)).toISOString().slice(0, 10) });
    }
  }
  return out;
}

async function sendTelegram(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN, chat = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chat) return { skipped: true };
  const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chat, text, disable_web_page_preview: true }),
  });
  if (!r.ok) throw new Error(`telegram ${r.status}`);
  return { sent: true };
}

async function alert(text) {
  const { sendWhatsApp } = require('./whatsapp-notifier');
  const res = await Promise.allSettled([sendTelegram(text), sendWhatsApp(text)]);
  res.forEach(r => r.status === 'rejected' && console.error('[import-health] alert failed:', r.reason?.message));
}

function save(result) {
  db.prepare('INSERT OR REPLACE INTO settings (key,value,updated_at) VALUES (?,?,CURRENT_TIMESTAMP)')
    .run('import_health_last', JSON.stringify(result));
}

async function checkImportHealth({ days = 10, heal = true, notify = true } = {}) {
  const result = { at: new Date().toISOString(), days, ok: false, sales: 0, missing: [], unreadable: [], incomplete: [], healed: 0, error: null };
  try {
    let mails = await listSaleMails(days);
    result.sales = new Set(mails.map(m => m.order).filter(Boolean)).size;
    result.by_source = Object.fromEntries(SOURCES.map(x => [x.name, mails.filter(m => m.source === x.name).length]));
    let missing = mails.filter(m => m.order && !orderExists(m.order));
    if (missing.length && heal) {
      const from = new Date(Date.now() - (days + 1) * 864e5);
      const after = `${from.getUTCFullYear()}/${String(from.getUTCMonth() + 1).padStart(2, '0')}/${String(from.getUTCDate()).padStart(2, '0')}`;
      try { require('./snapshot').createSnapshot('pre-import-heal'); } catch (_) {}
      const { checkEmailsAndImport } = require('./gmail-importer');
      const { stats } = await checkEmailsAndImport({ after });
      result.healed = stats.imported;
      missing = missing.filter(m => !orderExists(m.order));
    }
    result.missing = [...new Map(missing.map(m => [m.order, m])).values()];
    result.unreadable = mails.filter(m => !m.order);
    result.incomplete = listIncomplete(days);
    result.ok = !result.missing.length && !result.unreadable.length && !result.incomplete.length;
  } catch (e) {
    result.error = e.message;
  }
  save(result);
  console.log('[import-health]', JSON.stringify({ ok: result.ok, sales: result.sales, by_source: result.by_source, healed: result.healed, missing: result.missing.length, unreadable: result.unreadable.length, incomplete: result.incomplete.length, error: result.error }));
  if (notify && !result.ok) {
    // hourly runs: the same problem alerts again only every 12h, a new one at once
    const sig = result.error || [...result.missing.map(m => m.order), ...result.unreadable.map(m => m.subject), ...result.incomplete.map(m => `${m.order}:${m.lacks}`)].sort().join(',');
    const prev = db.prepare("SELECT value FROM settings WHERE key='import_health_alert'").get();
    const p = prev ? JSON.parse(prev.value) : {};
    if (p.sig !== sig || Date.now() - Date.parse(p.at || 0) > 12 * 36e5) {
      await alert(formatAlert(result));
      db.prepare('INSERT OR REPLACE INTO settings (key,value,updated_at) VALUES (?,?,CURRENT_TIMESTAMP)')
        .run('import_health_alert', JSON.stringify({ sig, at: new Date().toISOString() }));
    }
  }
  return result;
}

function formatAlert(r) {
  if (r.error) return `🔴 GameYield import watchdog could not read Gmail: ${r.error}\nSales are NOT being checked until this is fixed.`;
  const lines = [];
    if (r.missing.length) lines.push(`🔴 GameYield: ${r.missing.length} sale(s) are in Gmail but NOT in the dashboard (the import ran and did not take them):`,
    ...r.missing.slice(0, 15).map(m => `- ${m.source} ${m.order} (${m.date}) ${m.subject.slice(0, 70)}`));
  if (r.unreadable.length) lines.push(`🔴 GameYield: ${r.unreadable.length} sale email(s) with no readable order number - the email format may have changed:`,
    ...r.unreadable.slice(0, 5).map(m => `- ${m.source} ${m.date} ${m.subject.slice(0, 70)}`));
  if (r.incomplete?.length) lines.push(`🔴 GameYield: ${r.incomplete.length} order(s) were imported without a ticket quantity or game date - the email format may have changed:`,
    ...r.incomplete.slice(0, 15).map(m => `- ${m.source} ${m.order}: no ${m.lacks}`));
  return lines.join('\n');
}

module.exports = { checkImportHealth, listIncomplete, orderNumberOf, formatAlert, SALE_SUBJECT, SOURCES };
