'use strict';

// Read-only client for GameYield Intelligence (Fly app gameyield-cloud, the market radar).
// The browser never talks to it: the dashboard's own server fetches with a GET-only key
// (GY_INTEL_TOKEN here == GY_READ_TOKEN there), so one login covers everything and the
// radar's password never reaches this app.
//
// Every call returns { ok, data, error }. A failure is ALWAYS ok:false with a reason and
// data:null — never an empty list that looks like "no alerts" (that bug has bitten the radar
// five times; see gameyield-intelligence docs/REBUILD-PLAN.md §2).

const BASE = (process.env.GY_INTEL_URL || 'https://gameyield-cloud.fly.dev').replace(/\/$/, '');
const TIMEOUT_MS = 8000;
const cache = new Map();   // path → { at, value }

function configured() { return !!process.env.GY_INTEL_TOKEN; }
// Browser links. Separate from BASE so a private/internal server URL never ends up in a link.
function publicUrl() {
  return (process.env.GY_INTEL_PUBLIC_URL || 'https://gameyield-cloud.fly.dev').replace(/\/$/, '');
}

/**
 * keepMs: when the radar fails, keep serving the last good answer this long. It comes back
 * ok:true WITH the error and its real `fetched_at`, so the screen says how old it is.
 */
async function intelGet(path, { ttlMs = 60e3, keepMs = 0 } = {}) {
  if (!configured()) return { ok: false, data: null, error: 'GY_INTEL_TOKEN not set on game-dashboard' };
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  const good = hit && hit.value.ok ? hit.value : null;

  let value;
  try {
    const r = await fetch(BASE + path, {
      headers: { 'x-gy-read-token': process.env.GY_INTEL_TOKEN, accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'manual',   // a redirect here means the login page, i.e. the key was refused
    });
    if (r.status === 401 || (r.status >= 300 && r.status < 400)) {
      value = { ok: false, data: null, error: 'Intelligence refused this request: the radar does not have this part yet (needs the latest radar deploy), or GY_READ_TOKEN differs' };
    } else if (!r.ok) {
      value = { ok: false, data: null, error: `Intelligence HTTP ${r.status}` };
    } else {
      const body = await r.json();
      // /api/market/kpis answers 200 { available:false, error } on a DB failure
      if (body && !Array.isArray(body) && body.available === false) {
        value = { ok: false, data: null, error: `Intelligence: ${body.error || 'unavailable'}` };
      } else {
        value = { ok: true, data: body, error: null, fetched_at: new Date().toISOString() };
      }
    }
  } catch (e) {
    value = { ok: false, data: null, error: e.name === 'TimeoutError' ? 'Intelligence timed out' : `Intelligence unreachable: ${e.message}` };
  }
  const failed = !value.ok;
  if (failed && good && Date.now() - Date.parse(good.fetched_at) < keepMs) value = { ...good, error: value.error };
  // Failures are cached briefly too, so a dead radar does not stall every page load.
  cache.set(path, { at: Date.now() - (failed ? ttlMs - 15e3 : 0), value });
  return value;
}

function clearCache() { cache.clear(); }

module.exports = { intelGet, configured, publicUrl, clearCache };
