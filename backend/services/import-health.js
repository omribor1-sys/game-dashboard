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

const SALE_SUBJECT = /\byou sold\b|\bsold your\b|tickets? (?:have|has) (?:been )?sold|\bare sold\b/i;
const ORDER_RE = /OrderID\s*#\s*(\d{6,12})|Order\s*(?:#|No\.?|number)\s*:?\s*(\d{6,12})/i;

function orderNumberOf(subject, body) {
  const m = String(body || '').match(ORDER_RE) || String(subject || '').match(ORDER_RE);
  return m ? (m[1] || m[2]) : null;
}

function orderExists(n) {
  return !!db.prepare('SELECT 1 FROM orders WHERE order_number = ?').get(String(n));
}

// Every StubHub sale mail in the window -> { order, subject, date }. order = null means a sale
// mail we cannot read (a format change) - that is reported, never ignored.
async function listSaleMails(days) {
  const { getOAuth2Client, getPlainText } = require('./gmail-importer');
  const gmail = google.gmail({ version: 'v1', auth: getOAuth2Client() });
  const ids = [];
  let pageToken;
  do {
    const r = await gmail.users.messages.list({ userId: 'me', q: `from:stubhub newer_than:${days}d`, maxResults: 100, pageToken });
    ids.push(...(r.data.messages || []).map(m => m.id));
    pageToken = r.data.nextPageToken;
  } while (pageToken && ids.length < 2000);
  const out = [];
  for (const id of ids) {
    const meta = await gmail.users.messages.get({ userId: 'me', id, format: 'metadata', metadataHeaders: ['Subject'] });
    const subject = (meta.data.payload.headers.find(h => h.name.toLowerCase() === 'subject') || {}).value || '';
    if (!SALE_SUBJECT.test(subject) || /^\s*(re|fwd?):/i.test(subject)) continue;
    let order = orderNumberOf(subject, '');
    if (!order) {
      const full = await gmail.users.messages.get({ userId: 'me', id, format: 'full' });
      order = orderNumberOf(subject, getPlainText(full.data.payload));
    }
    out.push({ order, subject, date: new Date(Number(meta.data.internalDate)).toISOString().slice(0, 10) });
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
  const result = { at: new Date().toISOString(), days, ok: false, sales: 0, missing: [], unreadable: [], healed: 0, error: null };
  try {
    let mails = await listSaleMails(days);
    result.sales = new Set(mails.map(m => m.order).filter(Boolean)).size;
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
    result.ok = !result.missing.length && !result.unreadable.length;
  } catch (e) {
    result.error = e.message;
  }
  save(result);
  console.log('[import-health]', JSON.stringify({ ok: result.ok, sales: result.sales, healed: result.healed, missing: result.missing.length, unreadable: result.unreadable.length, error: result.error }));
  if (notify && (result.healed || !result.ok)) await alert(formatAlert(result));
  return result;
}

function formatAlert(r) {
  if (r.error) return `🔴 GameYield import watchdog could not read Gmail: ${r.error}\nSales are NOT being checked until this is fixed.`;
  const lines = [];
  if (r.healed) lines.push(`🟡 GameYield import watchdog: ${r.healed} StubHub sale(s) were missing from the dashboard and were imported now.`);
  if (r.missing.length) lines.push(`🔴 ${r.missing.length} StubHub sale(s) are in Gmail but NOT in the dashboard (import ran, did not take them):`,
    ...r.missing.slice(0, 15).map(m => `- ${m.order} (${m.date}) ${m.subject.slice(0, 70)}`));
  if (r.unreadable.length) lines.push(`🔴 ${r.unreadable.length} StubHub sale email(s) with no readable order number - the email format may have changed:`,
    ...r.unreadable.slice(0, 5).map(m => `- ${m.date} ${m.subject.slice(0, 70)}`));
  return lines.join('\n');
}

module.exports = { checkImportHealth, orderNumberOf, formatAlert, SALE_SUBJECT };
