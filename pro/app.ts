// Pro tier, rebuilt onto the Rolodex UI (Aug 16, 2026) -- the sticky-
// docking Gate, ticker pill strip with marquee, and single-active-card
// stage from Starter/Free's own Rolodex builds, wired to Pro's real,
// already-correct backend integration: real auth/tier gating, real
// credit-consuming /analyze, real Settings/prefs, real Session Context
// highlighting, real server-synced watchlist AND server-synced track
// record. Nothing about the real data/auth/credit pipeline changed in
// this rebuild -- only the watchlist's visual representation did, same
// "invert build direction" approach as Starter/Free.
//
// Written as real TypeScript from the start (Phase 3 of the TypeScript
// adoption plan) and bundled via esbuild -- see esbuild.config.mjs's
// { in: 'pro/app.ts', out: 'pro/app' } entry (third bundle entry point,
// after Starter and Free). Imports shared/rolodex.ts for the Gate dock/
// marquee/stacked-card/swipe mechanics, same module Starter/Free consume.
//
// Pro-specific differences from Starter/Free, all deliberate, per direct
// scoping (AskUserQuestion, Aug 16, 2026 -- "the pills are capped at 15.
// the watchlist stays as built in pro. it can be in a drop down like
// everything else"):
// - The underlying watchlist stays genuinely unlimited (maxTickers:999,
//   unchanged from Pro's pre-Rolodex build) -- but the ticker-pill strip
//   (#roloIndex) only ever shows the first CARD_CAP (15) tickers, in
//   watchlist order, matching the credit-cost guardrail Analyze All
//   already enforced before this rebuild (5 credits max at 3 analyses/
//   credit, regardless of how large the watchlist grows). Tickers beyond
//   that live in a new accordion utility card ("Watchlist", same
//   tap-to-expand pattern as Sector Pulse/Session Context/Import) rather
//   than a plain always-visible list section -- ported wholesale from the
//   pre-Rolodex compact-row rendering (price/%chg/news, swipe-to-delete,
//   sort toggle, "+" promote-to-card button), not rebuilt from scratch.
// - Three more Pro-exclusive accordion utility cards, using the exact
//   same tap-to-expand pattern: Proxy Resolution Explorer (with its live
//   coherence strip), Sector Heat Map, and a REAL Track Record card (not
//   the upgrade teaser Starter/Free show -- Pro's tracker is genuinely
//   unlocked) carrying the gate-attribution and ticker-accuracy
//   breakdowns alongside the shared module's own rate/stats/log-item
//   rendering.
// - Each active Rolodex card gets a Pro-exclusive Analyst View
//   expandable subsection (trigger classification, corroboration tally,
//   verdict reason, resolved proxy tier/risk flags) and real ✓ RIGHT /
//   ✗ WRONG / SKIP log buttons in place of Starter/Free's "UPGRADE to
//   log results" teaser.
// - CSV export (Ticker/List/Price/IV/Change%, List reflecting pill-strip-
//   vs-overflow membership) moved into the profile-menu dropdown, matching
//   where Starter's own CSV export already lives (Aug 16, 2026) rather
//   than keeping Pro's older in-Import-card button.
// - Gate labels/rim-color/"WAIT FOR" wording unified to Starter/Free's
//   Rolodex conventions (shorter labels, no card-rim mechanic, "LOOK
//   FOR:"), same reasoning as Free's own build: keep the shared Rolodex
//   card language consistent across every tier that uses it.
import { initTickerCache, fetchTickerData } from '../shared/ticker-cache';
import { startLiveRefresh, patchTickerPrice, patchCardPriceDom } from '../shared/live-refresh';
import { getStoredSession, storeSession, isSessionValid, stampNewSession, ensureFreshSession, startSessionKeepAlive } from '../shared/session';
import { pingDeviceVisit } from '../shared/device-id';
import { initWatchlist, watchlist, addTickers, addKnownTicker, removeTicker, setWatchlist, onWatchlistSave, onTickersAdded } from '../shared/watchlist';
import { cleanLS, cacheVerdict, getCachedVerdict } from '../shared/analysis-cache';
import { renderTrackRecord, logResult, clearLog } from '../shared/track-record';
import { initTrackRecordSync, pullTrackRecordFromServer, schedulePushTrackRecord } from '../shared/track-record-sync';
import { initWatchlistSync, pullWatchlistFromServer, schedulePushWatchlist } from '../shared/watchlist-sync';
import { getTzPref, getTzIana, onPrefsChange, tickerHref, newsHref, refreshTickerLinks } from '../shared/prefs';
import { highlightContextMatches } from '../shared/context-highlight';
import '../shared/settings-modal';
import * as rolodex from '../shared/rolodex';
import { initRatePrompt, onAnalysisSucceeded } from '../shared/rate-prompt';
import { watchDayReads } from '../shared/day-realtime';
import { initDialAudit, noteDialPosition, fetchDialAudit, type DialAudit } from '../shared/dial-audit';
import type { AnalyzeResponse, TickerData } from '../shared/types.js';

const API_URL = 'https://tra-zacg.onrender.com';

const TIER = {
  name:         'Pro',
  maxTickers:   999,
  pulse:        true,
  tracker:      true,
  alpaca:       false,
  credits:      '100 credits/mo',
  cache:        '1 min cache',
  nextTier:     'Shark',
  nextPrice:    '$39.99/mo',
  stripeLink:   'https://buy.stripe.com/14A8wQdoJ7fx6lpb3z3VC01',
  creditsLink:  'https://buy.stripe.com/3cI3cwacxarJ8txb3z3VC00',
  badgeColor:   '#ce93d8',
};

// Pro's card/watchlist split: watchlist itself stays unlimited, but only
// the first CARD_CAP tickers (in watchlist order) ever get a real pill/
// card -- the rest render in the Watchlist overflow accordion, no
// ANALYZE button, no credit cost. Analyze All only ever hits this same
// window, capping its cost at CARD_CAP/3 credits (5) regardless of how
// large the watchlist grows.
const CARD_CAP = 15;

let market: any = null;
// Last /analyze result per ticker -- kept so Analyst View and the
// track-record log buttons can read gate/proxy detail without a re-fetch.
var lastAnalysis: Record<string, AnalyzeResponse> = {};

// Full-day NYSE/NASDAQ market holidays, keyed by ET calendar date
// (YYYY-MM-DD) -- mirrors the identical, source-checked list in
// Tra/trade-verdict's server.js isMarketOpen(). isMarketClosed() itself is
// deliberately tier-owned, not in shared/rolodex.ts, so this list is kept
// alongside it (hand-duplicated across every tier's own copy) rather than
// shared -- needs a manual update for 2028+, source-checked (Good Friday
// especially) before extending, same as the backend copy.
var MARKET_HOLIDAYS = new Set([
  '2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25',
  '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25',
  '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31',
  '2027-06-18', '2027-07-05', '2027-09-06', '2027-11-25', '2027-12-24',
]);
var MARKET_EARLY_CLOSE_DAYS = new Set(['2026-11-27', '2026-12-24', '2027-11-26']);

function etDateStr(d: Date): string {
  var y = d.getFullYear();
  var m = String(d.getMonth() + 1).padStart(2, '0');
  var day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function isMarketClosed(): boolean {
  var now = new Date();
  var et = new Date(now.toLocaleString('en-US', { timeZone: 'America/New_York' }));
  var day = et.getDay();
  if (day === 0 || day === 6) return true;
  var dateStr = etDateStr(et);
  if (MARKET_HOLIDAYS.has(dateStr)) return true;
  var mins = et.getHours() * 60 + et.getMinutes();
  var closeMins = MARKET_EARLY_CLOSE_DAYS.has(dateStr) ? 780 : 960;
  return mins < 570 || mins >= closeMins;
}

// Named trading session for the Gate label (Dec 21, 2026): Nasdaq/NYSE Arca
// trade 23/5 since Dec 6, 2026 (Sun 9 PM ET - Fri 8 PM ET, 8-9 PM ET pause).
// Mirrors Tra's ah.marketSession. Display only -- HOLD still follows
// isMarketClosed() (the regular 9:30-close session). The night session into
// a full holiday reads CLOSED (unconfirmed edge, kept conservative).
function isTradingDateStr(dateStr: string): boolean {
  var wd = new Date(dateStr + 'T12:00:00Z').getUTCDay();
  return wd !== 0 && wd !== 6 && !MARKET_HOLIDAYS.has(dateStr);
}
function marketSession(): string {
  var et = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/New_York' }));
  var dateStr = etDateStr(et);
  var next = new Date(dateStr + 'T12:00:00Z'); next.setUTCDate(next.getUTCDate() + 1);
  var nextStr = next.toISOString().slice(0, 10);
  var mins = et.getHours() * 60 + et.getMinutes();
  var close = MARKET_EARLY_CLOSE_DAYS.has(dateStr) ? 780 : 960;
  if (mins >= 1260) return isTradingDateStr(nextStr) ? 'OVERNIGHT' : 'CLOSED';
  if (!isTradingDateStr(dateStr)) return 'CLOSED';
  if (mins < 240) return 'OVERNIGHT';
  if (mins < 570) return 'PRE-MARKET';
  if (mins < close) return 'OPEN';
  if (mins < 1200) return 'AFTER-HOURS';
  return 'CLOSED';
}
// HOLD outside the regular session names the session, so an overnight or
// pre-market HOLD reads as a rule (verdicts only run 9:30-close), not as
// "market closed" while stocks are trading.
function holdSessionLabel(): string {
  var s = marketSession();
  return s === 'CLOSED' ? 'MKT CLOSED' : s;
}
function sessionColor(s: string): string {
  return s === 'OPEN' ? 'var(--green)' : s === 'CLOSED' ? 'var(--red)' : 'var(--amber)';
}
// Outside the regular session a price can be hours old (IEX stops at 5 PM ET;
// overnight prints come from Alpaca's overnight feed, 9 PM-4 AM ET), so say
// when it's from and, overnight, where.
function fmtAsOf(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: getTzIana() }) + ' ' + getTzPref();
}
function priceAsOfHTML(td: any): string {
  var iso = td && td.metrics && td.metrics.priceAsOf;
  if (!iso || marketSession() === 'OPEN') return '';
  var src = td.metrics.priceSource === 'overnight' ? 'overnight · ' : '';
  return '<span class="ticker-asof">' + src + 'as of ' + fmtAsOf(iso) + '</span>';
}

// Proposal 8, Phase 1 -- haptics, two distinct feels so a tap and a
// produced result don't feel identical. Android Chrome/TWA only -- iOS
// Safari has no Vibration API at all, so both silently no-op there
// rather than needing a platform check at every call site. Tier-owned
// (not in shared/rolodex.ts) so this ships to Pro alone in this pass
// without touching Free/Starter's own bundles.
function canVibrate(): boolean { return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function'; }
// A single short buzz -- a plain button tap or confirm action (ANALYZE
// tap, the Agitator's CHECK tap, swipe-to-delete confirm) with no output
// of its own yet.
function vibrateTap(): void { if (canVibrate()) navigator.vibrate(15); }
// Two buzzes, the second longer -- reserved for the moment a tap actually
// produces something: a verdict landing on a ticker card, or a real
// Agitator Gauge result. Distinguishes "acknowledged" from "here's your
// answer" without needing a different UI element to convey it.
function vibrateResult(): void { if (canVibrate()) navigator.vibrate([15, 60, 40]); }

function sigColor(s: string): string { return ({ GREEN: 'var(--green)', RED: 'var(--red)', YELLOW: 'var(--amber)', 'N/A': 'var(--ink-dim)' } as Record<string, string>)[s] || 'var(--ink-dim)'; }
function dirClass(d: string): string { return d === 'green' ? 'up' : d === 'red' ? 'down' : d === 'flat' ? 'flat' : 'neutral'; }
function pctColor(p: number): string { return p > 0 ? 'var(--green)' : p < 0 ? 'var(--red)' : 'var(--ink-dim)'; }
function fmtPct(p: number): string { return (p > 0 ? '+' : '') + p.toFixed(2) + '%'; }

// ── SUPABASE AUTH ─────────────────────────────────────────────────
var sbSession: any = null;
function authH(): Record<string, string> { return { 'Content-Type': 'application/json' }; }
function addSecret(url: string): string { if (sbSession && sbSession.token) { var sep = url.includes('?') ? '&' : '?'; return url + sep + 'supabase_token=' + encodeURIComponent(sbSession.token); } return url; }
function showScreen(id: string): void { ['auth-screen', 'app-root'].forEach(function (s) { var el = document.getElementById(s); if (el) (el as HTMLElement).style.display = s === id ? (s === 'app-root' ? 'block' : 'flex') : 'none'; }); }
export function authLogout(): void { storeSession(null); sbSession = null; showScreen('auth-screen'); }

// ── PROFILE MENU ──────────────────────────────────────────────────
export function toggleProfileMenu(e?: Event): void {
  if (e) e.stopPropagation();
  var m = document.getElementById('profile-menu'); if (!m) return;
  m.classList.toggle('open');
}
document.addEventListener('click', function (e) {
  var m = document.getElementById('profile-menu');
  if (!m || !m.classList.contains('open')) return;
  if (!(e.target as HTMLElement).closest('.profile-wrap')) m.classList.remove('open');
});

// ── CREDIT DISPLAY ────────────────────────────────────────────────
async function fetchCreditStatus(): Promise<void> { try { var res = await fetch(addSecret(API_URL + '/status'), { headers: authH() }); var data = await res.json(); var el = document.getElementById('credits-btn'); if (el && data.totalCredits !== undefined) { el.textContent = (data.totalCredits > 0 ? data.totalCredits : '+') + ' CREDITS'; } } catch (e) { } }

// ── AUTH FLOW ─────────────────────────────────────────────────────
var authMode = 'login';
function bindAuthEvents(): void {
  var eyeBtn = document.getElementById('eye-btn');
  var resetLink = document.getElementById('reset-link');
  var authBtn = document.getElementById('auth-btn');
  var authToggle = document.getElementById('auth-toggle');
  var pwInput = document.getElementById('auth-password') as HTMLInputElement;
  var emailInput = document.getElementById('auth-email') as HTMLInputElement;
  if (eyeBtn) eyeBtn.addEventListener('click', function () { var inp = document.getElementById('auth-password') as HTMLInputElement; inp.type = inp.type === 'password' ? 'text' : 'password'; eyeBtn!.innerHTML = inp.type === 'password' ? '&#128065;' : '&#128584;'; });
  if (resetLink) resetLink.addEventListener('click', function () { var email = (document.getElementById('auth-email') as HTMLInputElement).value.trim(); var err = document.getElementById('auth-error') as HTMLElement; if (!email) { err.style.color = 'var(--red)'; err.textContent = 'Enter your email first'; return; } err.style.color = 'var(--dim)'; err.textContent = 'Sending reset link...'; fetch(API_URL + '/auth/reset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email }) }).then(function (r) { return r.json(); }).then(function () { err.style.color = 'var(--green)'; err.textContent = 'Reset link sent! Check your email.'; }).catch(function (e) { err.style.color = 'var(--red)'; err.textContent = e.message; }); });
  if (authBtn) authBtn.addEventListener('click', function () { if (authMode === 'login') handleLogin(); else handleSignup(); });
  if (authToggle) authToggle.addEventListener('click', () => toggleAuthMode());
  if (pwInput) pwInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') authBtn && (authBtn as HTMLElement).click(); });
  if (emailInput) emailInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') pwInput && pwInput.focus(); });
}
function toggleAuthMode(mode?: string): void { authMode = mode || (authMode === 'login' ? 'signup' : 'login'); var isL = authMode === 'login'; document.getElementById('auth-title')!.textContent = isL ? 'SIGN IN' : 'CREATE ACCOUNT'; document.getElementById('auth-btn')!.textContent = isL ? 'SIGN IN' : 'CREATE ACCOUNT'; document.getElementById('auth-toggle')!.innerHTML = isL ? 'New user? <span style="text-decoration:underline">Create Account</span>' : 'Already have an account? <span style="text-decoration:underline">Sign in</span>'; document.getElementById('auth-error')!.textContent = ''; (document.getElementById('auth-error') as HTMLElement).style.color = 'var(--red)'; var rl = document.getElementById('reset-link'); if (rl) (rl as HTMLElement).style.display = isL ? 'inline' : 'none'; }
async function handleLogin(): Promise<void> { var email = (document.getElementById('auth-email') as HTMLInputElement).value.trim(), password = (document.getElementById('auth-password') as HTMLInputElement).value, btn = document.getElementById('auth-btn') as HTMLButtonElement, err = document.getElementById('auth-error') as HTMLElement; err.textContent = ''; btn.disabled = true; btn.textContent = 'SIGNING IN...'; try { var r = await fetch(API_URL + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) }); if (!r.ok) { var e = await r.json(); throw new Error(e.error || 'Login failed'); } var session = stampNewSession(await r.json()); storeSession(session); sbSession = session; btn.textContent = 'SIGN IN'; btn.disabled = false; checkTierAccess(session); pingDeviceVisit({ API_URL: API_URL, authH: authH, addSecret: addSecret }); } catch (e: any) { err.textContent = e.message; btn.textContent = 'SIGN IN'; btn.disabled = false; } }
async function handleSignup(): Promise<void> { var email = (document.getElementById('auth-email') as HTMLInputElement).value.trim(), password = (document.getElementById('auth-password') as HTMLInputElement).value, btn = document.getElementById('auth-btn') as HTMLButtonElement, err = document.getElementById('auth-error') as HTMLElement; err.textContent = ''; err.style.color = 'var(--red)'; if (!email || !password) { err.textContent = 'Email and password required'; return; } if (password.length < 6) { err.textContent = 'Password must be at least 6 characters'; return; } btn.disabled = true; btn.textContent = 'CREATING...'; try { var r = await fetch(API_URL + '/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) }); if (!r.ok) { var e = await r.json(); throw new Error(e.error || 'Signup failed'); } toggleAuthMode('login'); err.style.color = 'var(--green)'; err.textContent = 'Account created! Check your email to confirm, then sign in.'; btn.disabled = false; } catch (e: any) { err.textContent = e.message; btn.textContent = 'CREATE ACCOUNT'; btn.disabled = false; } }

// ── GATE 0 (market) — real fetch, Rolodex sticky-dock/marquee rendering ──
const GATE_FIELDS: [string, string][] = [
  ['spy', 'SPY'], ['qqq', 'QQQ'], ['btc', 'BTC'], ['soxx', 'SOXX'], ['xbi', 'XBI'],
  ['iwm', 'IWM'], ['gld', 'GLD'], ['uso', 'USO'], ['tsm', 'TSM'], ['msft', 'MSFT'],
];
const GATE_LINK_OVERRIDE: Record<string, string> = { BTC: 'BTC-USD' };
function gateLinkSymbol(label: string): string { return GATE_LINK_OVERRIDE[label] || label; }

const gateMarquee = document.getElementById('gateMarquee') as HTMLElement;

async function fetchMarket(force?: boolean): Promise<void> {
  try {
    var url = force ? addSecret(API_URL + '/market?force=true') : addSecret(API_URL + '/market');
    var res = await fetch(url, { headers: authH() });
    market = await res.json();
  } catch (e) { market = null; }
  renderGate();
  renderPulse();
  refreshGateMarquee();
  requestAnimationFrame(rolodex.sizeGateSpacer);
}

function renderPulse(): void {
  var pulseEl = document.getElementById('pulse-text');
  if (!pulseEl) return;
  if (market && market.pulse) { pulseEl.className = 'pulse-text'; pulseEl.textContent = market.pulse; }
  else if (market) { pulseEl.className = 'pulse-loading text-pulse'; pulseEl.textContent = 'Generating pulse...'; }
  else { pulseEl.className = 'pulse-loading'; pulseEl.textContent = 'Unavailable'; }
}

function renderGate(): void {
  const status = (market && market.gateStatus) || 'GREEN';
  const color = sigColor(status);
  document.getElementById('gateMiniDot')!.style.background = color;
  document.getElementById('gateFullDot')!.style.background = color;
  // The dot alone carries Gate 0's GREEN/YELLOW/RED market-direction read
  // (set above, unchanged) -- the text label next to it is a literal
  // market open/closed indicator instead, independent of that direction,
  // so a RED-dot session during regular hours still correctly reads
  // "MARKET OPEN" rather than implying the market itself is closed.
  const marketLabel = marketSession();
  const marketColor = sessionColor(marketLabel);
  document.getElementById('gateMiniLabel')!.textContent = marketLabel;
  (document.getElementById('gateMiniLabel') as HTMLElement).style.color = marketColor;
  document.getElementById('gateFullLabel')!.textContent = marketLabel;
  (document.getElementById('gateFullLabel') as HTMLElement).style.color = marketColor;
  document.getElementById('gateNote')!.innerHTML = autoLinkGlossaryTerms((market && market.gateNote) || (market ? '' : 'Tap to retry — data unavailable.'));

  const grid = document.getElementById('gateGrid') as HTMLElement;
  grid.innerHTML = GATE_FIELDS.map(([key, label]) => {
    const d = market && market[key];
    const val = (!d || d.change === '?') ? '?' : d.change;
    const cls = (!d || d.change === '?') ? 'neutral' : dirClass(d.direction);
    const sym = gateLinkSymbol(label);
    return `<div class="gate-stat"><div class="k"><a href="${tickerHref(sym)}" target="_blank" data-ticker="${sym}">${label}</a></div><div class="v ${cls}">${val}</div></div>`;
  }).join('');
  renderMarketTs();
}

function renderMarketTs(): void {
  var tsEl = document.getElementById('marketTs');
  if (!tsEl) return;
  if (!market || !market.timestamp) { tsEl.textContent = ''; return; }
  var t = new Date(market.timestamp).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: getTzIana() });
  var asOf = market.pricesAsOf && marketSession() !== 'OPEN' ? ' · ' + (market.pricesSource === 'overnight' ? 'Overnight prices' : 'Prices') + ' as of ' + fmtAsOf(market.pricesAsOf) : '';
  tsEl.textContent = (market.cached ? '⚡ Cached' : '🔴 Live') + ' · Updated ' + t + ' ' + getTzPref() + asOf;
}

function refreshGateMarquee(): void {
  const itemsHTML = GATE_FIELDS.map(([key, label]) => {
    const d = market && market[key];
    const val = (!d || d.change === '?') ? '?' : d.change;
    const cls = (!d || d.change === '?') ? 'neutral' : dirClass(d.direction);
    const sym = gateLinkSymbol(label);
    return `<span class="gm-item"><a class="sym" href="${tickerHref(sym)}" target="_blank" data-ticker="${sym}" onclick="event.stopPropagation()">${label}</a><span class="val ${cls}">${val}</span></span>`;
  }).join('');
  rolodex.buildGateMarquee(itemsHTML);
}

// ── Utility card accordion (Pulse/Context/Import/Watchlist/Proxy/Heat/Track/Glossary) ──
// expandCard() is also the entry point jumpToGlossaryTerm()/jumpToAbout()
// (below, near the Glossary functions / profile menu) call to ensure the
// Glossary card is open+snapped -- buildGlossary() is a plain function
// declaration (hoisted), so referencing it here ahead of its own
// definition further down the file is safe.
function expandCard(card: HTMLElement): void {
  card.classList.add('expanded');
  const head = card.querySelector('.card-head'); if (head) head.setAttribute('aria-expanded', 'true');
  const kind = card.dataset.card;
  // Glossary's build is synchronous, not fetched -- build BEFORE snapping
  // so the forced-height scroll-target computation (inside
  // snapCardUnderDock) measures the real, capped content height instead
  // of the still-empty panel. Watchlist/Proxy/Heat Map's own renders are
  // fetch-based and populate well after this function returns either way,
  // so their relative order to the snap call doesn't matter the same way.
  if (kind === 'glossary') buildGlossary();
  // Landscape mode handles positioning at the HUD level (the whole
  // ribbon+pane block snaps into view, not the individual card, which
  // sits display:none inside #utilityPane until selectLandscapeCard()
  // makes it active) -- calling the portrait-only snap here too would
  // measure a hidden element and fight the HUD's own scroll.
  if (!rolodex.isLandscapeMode()) rolodex.snapCardUnderDock(card);
  if (kind === 'watchlist') renderOverflowList();
  else if (kind === 'proxy') renderProxyExplorer();
  else if (kind === 'heatmap') renderHeatMap();
  else if (kind === 'scorecard') renderScorecardCard();
}
// Opening a card calls rolodex.snapCardUnderDock() (inside expandCard()),
// which forces the Gate to dock and smooth-scrolls the card into place --
// a real, visible motion that takes a few hundred ms to settle. A user who
// taps again quickly (impatient, or just because that motion drew their eye
// away from the card itself rather than confirming it opened) lands a
// second click on the same still-stationary card-head before the first
// click's own toggle() has had any visible effect worth noticing --
// synchronously reopening then immediately re-closing the card. Net result:
// the card ends up right back where it started, but the Gate's forced dock
// from the first click's expandCard() never reverts on collapse, so the
// only visible outcome is the Gate snapping to docked -- exactly the
// "doesn't drop, only docks/undocks the Gate" symptom. Guarded per-head
// (not globally) so legitimately opening a DIFFERENT card immediately after
// this one is never blocked.
const accordionLastToggleAt = new WeakMap<Element, number>();
const ACCORDION_TOGGLE_DEBOUNCE_MS = 400;
function wireAccordionHead(head: Element): void {
  function toggle(): void {
    const now = Date.now();
    if (now - (accordionLastToggleAt.get(head) || 0) < ACCORDION_TOGGLE_DEBOUNCE_MS) return;
    accordionLastToggleAt.set(head, now);
    const card = head.closest('.card') as HTMLElement;
    const wasExpanded = card.classList.contains('expanded');
    if (wasExpanded) {
      card.classList.remove('expanded');
      head.setAttribute('aria-expanded', 'false');
    } else {
      expandCard(card);
    }
  }
  head.addEventListener('click', toggle);
  head.addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Enter' || (e as KeyboardEvent).key === ' ') { e.preventDefault(); toggle(); } });
}
document.querySelectorAll('.card[data-card] > .card-head').forEach(wireAccordionHead);

// ── Rolodex: real ticker data, real /analyze — pill strip scoped to the
// top CARD_CAP window; the full (unlimited) watchlist is what's synced/
// persisted, only the pill strip's own source array is sliced. ────────
const roloStage = document.getElementById('roloStage') as HTMLElement;
const roloIndex = document.getElementById('roloIndex') as HTMLElement;
const scroller = document.getElementById('scroller') as HTMLElement;

interface TickerState { td: TickerData | null; result: AnalyzeResponse | null; analyzing: boolean; error: string | null; progress?: any; view?: 'day' | 'long'; hold?: boolean; dayTimer?: any; dayFlashUntil?: number; reread?: { at: number; from: string | null; to: string | null; aiAt: string | null } | null; }
const tickerState = new Map<string, TickerState>();

const TYPE_COLOR: Record<string, string> = { CANARY: 'var(--amber)', SENTIMENT: 'var(--blue)', FLOW: 'var(--green)' };
const SIZING_LABEL: Record<string, string> = { FULL: 'Full', HALF: 'Half', QUARTER: '¼ size' };
const SIZING_COLOR: Record<string, string> = { FULL: 'var(--green)', HALF: 'var(--amber)', QUARTER: 'var(--amber)' };

function badgesHTML(result: AnalyzeResponse | null): string {
  if (!result) return '';
  let html = '';
  if (result.type) {
    const c = TYPE_COLOR[result.type] || 'var(--ink-dim)';
    html += `<span class="badge" style="color:${c};border-color:${c}55;background:${c}11">${result.type}</span>`;
  }
  if (result.sizing) {
    if (result.sizing !== 'NONE') {
      const label = SIZING_LABEL[result.sizing] || result.sizing;
      const c = SIZING_COLOR[result.sizing] || 'var(--ink-dim)';
      html += `<span class="badge" style="color:${c};border-color:${c}55;background:${c}11">${label}</span>`;
    } else {
      html += '<span class="badge" style="color:var(--blue);border-color:rgba(74,168,255,.4);background:rgba(74,168,255,.08)">Defined risk</span>';
    }
  }
  return html ? `<div class="card-badges">${html}</div>` : '';
}

function confColor(conf?: string): string {
  return conf === 'HIGH' ? 'var(--green)' : conf === 'MEDIUM' ? 'var(--amber)' : 'var(--red)';
}

// Proposal 6 -- shown only when the pre-earnings exit rule actually
// fired (dial-proof at all 5 positions, no exceptions). The "one-time
// opt-in toggle" from the Notion log is this button: it re-runs analyze
// for THIS ticker only with holdThroughEarnings:true, never a persistent
// setting -- tapping it again on a future, unrelated earnings event
// requires tapping it again.
function earningsBlockedRetryHTML(sym: string, result: AnalyzeResponse | null): string {
  if (!result || !result.earningsBlocked) return '';
  return `<div class="pregate-strip"><div class="pregate-dot" style="background:var(--red)"></div>`
    + `<div class="pregate-note"><button type="button" class="btn btn-purple btn-compact" onclick="retryWithEarningsHoldThrough('${sym}')" style="margin-top:4px">Hold through earnings anyway</button></div>`
    + '</div>';
}

function pregateStripHTML(result: AnalyzeResponse | null): string {
  if (!result || !result.gates) return '';
  const waitText = (result.wait_for && result.wait_for !== 'null') ? result.wait_for : '';
  if (!waitText) return '';
  return `<div class="pregate-strip"><div class="pregate-dot" style="background:${confColor(result.confidence)}"></div>`
    + `<div class="pregate-note"><span class="wait-lbl">LOOK FOR: </span>${autoLinkGlossaryTerms(waitText)}</div>`
    + '</div>';
}

// ── PRO — trigger classification. Mirrors the exact override-authority
// reason prefixes server.js writes to parsed.reason (see /analyze), so
// the track-record breakdown attributes each logged verdict to the real
// mechanism that produced it, not a guess.
function classifyTrigger(data: AnalyzeResponse | undefined): string {
  var reason = (data && (data as any).reason) || '';
  if (reason.indexOf('Pre-Gate thesis-integrity override') === 0) return 'pre-gate';
  if (reason.indexOf('Broad market failure') === 0) return 'gate0';
  if (reason.indexOf('Gate 1 structural breakdown override') === 0) return 'gate1';
  if (reason.indexOf('Gate 5 forceDown') === 0) return 'gate5';
  if (data && data.verdict === 'DOWN') return 'corroboration';
  return 'standard';
}
var TRIGGER_LABELS: Record<string, string> = {
  'pre-gate': 'PRE-GATE OVERRIDE', 'gate0': 'GATE 0 OVERRIDE', 'gate1': 'GATE 1 OVERRIDE',
  'gate5': 'GATE 5 OVERRIDE', 'corroboration': '2+ GATE CORROBORATION', 'standard': 'STANDARD VERDICT',
};

export function logResultUI(ticker: string, verdict: string, correct: boolean, btnEl: HTMLElement): void {
  var rowEl = btnEl.closest('.log-row') as HTMLElement | null; if (!rowEl) return;
  var meta = { trigger: classifyTrigger(lastAnalysis[ticker]) };
  logResult(ticker, verdict, correct, rowEl, meta);
  schedulePushTrackRecord();
}

function logSectionHTML(sym: string, verdict: string): string {
  return `<div class="log-row"><span class="log-prompt">WAS IT RIGHT?</span>`
    + `<button class="log-btn log-btn-right" data-log="${sym}" data-verdict="${verdict}" data-correct="true">✓ RIGHT</button>`
    + `<button class="log-btn log-btn-wrong" data-log="${sym}" data-verdict="${verdict}" data-correct="false">✗ WRONG</button>`
    + `<button class="log-btn log-btn-skip" data-log-skip="1">SKIP</button></div>`;
}

// ── PRO — Analyst View: the reasoning the standard Gate Breakdown
// doesn't carry -- the exact override mechanism (if any), the
// corroboration-rule tally the server used to decide it, the resolved
// Gate 5 proxy tier/basket, and any risk flags -- all sourced from data
// already on the request/response, no new backend fields required.
function analystViewHTML(sym: string, result: AnalyzeResponse | null, td: TickerData | null): string {
  if (!result || !result.gates) return '';
  var trigger = classifyTrigger(result);
  var triggerColor: Record<string, string> = {
    'pre-gate': 'var(--red)', 'gate0': 'var(--red)', 'gate1': 'var(--red)', 'gate5': 'var(--red)',
    'corroboration': 'var(--amber)', 'standard': 'var(--ink-dim)',
  };
  var g: any = result.gates;
  var redCount = ['g1_prewindow', 'g2_catalyst', 'g4_phase', 'g5_korea'].filter(function (k) { return g[k] && g[k].status === 'RED'; }).length;

  var rule: any = td && (td as any).proxyRule;
  var proxyHtml = '';
  if (rule && rule.proxy) {
    var tier = rule.tier || 'primary';
    var tierColor: Record<string, string> = { primary: 'var(--green)', candidate: 'var(--purple)', secondary: 'var(--amber)', 'fundamentals-confirmed': 'var(--blue)', 'fundamentals-speculative': 'var(--red)' };
    var tc = tierColor[tier] || 'var(--ink-dim)';
    proxyHtml = `<div class="analyst-row"><span class="analyst-lbl">PROXY TIER</span><span class="proxy-tier-badge" style="color:${tc};border-color:${tc}55;background:${tc}11">${tier.toUpperCase().replace(/-/g, ' ')}</span></div>`
      + `<div class="analyst-note">${rule.proxy.name}${rule.dynamicallyResolved ? ' — dynamically resolved (Gate 5)' : ' — fixed sector proxy'}</div>`;
    if (rule.elevatedCapCeiling || rule.autoExecuteStop) {
      proxyHtml += `<div class="analyst-row"><span class="analyst-lbl">RISK FLAGS</span>`
        + (rule.elevatedCapCeiling ? '<span class="proxy-tier-badge" style="color:var(--amber);border-color:rgba(255,182,45,.4);background:rgba(255,182,45,.1)">ELEVATED CAP CEILING</span>' : '')
        + (rule.autoExecuteStop ? '<span class="proxy-tier-badge" style="color:var(--red);border-color:rgba(255,59,92,.4);background:rgba(255,59,92,.1)">AUTO-EXECUTE STOP</span>' : '')
        + '</div>';
    }
  }

  return `<button class="expand-btn expand-btn-purple" data-toggle-analyst="${sym}"><span>ANALYST VIEW</span><span class="analyst-arrow">▼</span></button>`
    + `<div class="analyst-list" data-analyst-body="${sym}" style="display:none">`
    + `<div class="analyst-row"><span class="analyst-lbl">TRIGGER</span><span class="analyst-val" style="color:${triggerColor[trigger]}">${TRIGGER_LABELS[trigger]}</span></div>`
    + `<div class="analyst-row"><span class="analyst-lbl">CORROBORATION</span><span class="analyst-val">${redCount}/4 non-exempt gates RED</span></div>`
    + ((result as any).reason ? `<div class="analyst-row"><span class="analyst-lbl">VERDICT REASON</span></div><div class="analyst-note">${(result as any).reason}</div>` : '')
    + proxyHtml
    + '</div>';
}

// ── Gate 3 window + Day verdict + live gate rows (Oct 19, 2026, beta) ──
// Only active when the server sends a `window` block (beta accounts, see
// Tra's gate3WindowEnabled). Everyone else gets the old card unchanged.
// Long = the full CRF verdict (what the Scorecard grades). Day = Long
// refined by the last 3 completed 15-min bars, rules only, no extra cost.
function dayWindow(result: any): any { return (result && result.window) || null; }
function activeView(state: TickerState): 'day' | 'long' {
  const w = dayWindow(state.result);
  // After hours there's no day trade to take, so DAY is greyed out and the
  // card shows the Long call (Oct 20, 2026).
  if (!w || !w.day || isMarketClosed()) return 'long';
  return state.view || 'day';
}
// The verdict the card shows: the Day call when that view is on.
function viewResult(state: TickerState): AnalyzeResponse | null {
  const r = state.result; const w = dayWindow(r);
  if (!r || !w || !w.day || activeView(state) !== 'day') return r;
  return Object.assign({}, r, { verdict: w.day.verdict, sizing: w.day.sizing }) as AnalyzeResponse;
}
function fmtClock(iso: string | null | undefined): string {
  if (!iso) return '';
  try { return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: getTzIana() }) + ' ' + getTzPref(); } catch (e) { return ''; }
}
// Prop 9 markers: pulsing blue while reading, colored ✓ once read (color =
// the gate's own status), red ✗ if it could not be read, grey – when it
// doesn't apply (Day window passed / market closed).
function gateMark(kind: string, status?: string): string {
  if (kind === 'reading') return '<span class="gate-dot gate-reading"></span>';
  if (kind === 'ok') return `<span class="gate-mark" style="color:${sigColor(status || '')}">✓</span>`;
  if (kind === 'miss') return '<span class="gate-mark" style="color:var(--red)">✗</span>';
  return '<span class="gate-mark" style="color:var(--ink-dim)">–</span>';
}
function markRow(label: string, kind: string, status: string | undefined, note: string): string {
  return `<div class="gate-row">${gateMark(kind, status)}<div class="gn"><span class="gl">${label}</span>${note ? ' - ' + autoLinkGlossaryTerms(note) : ''}</div></div>`;
}
function progressGateRows(state: TickerState): string {
  const r: any = state.result;
  const p = state.progress || {};
  const gates: any = (r && r.gates) || p.gates || {};
  const missing: any = (r && r.gateMissing) || p.gateMissing || {};
  const win: any = (r && r.window) || p.window || null;
  const done = !state.analyzing;
  const pending = (g: any) => (done ? 'miss' : 'reading');
  const serverRow = (label: string, key: string) => {
    const g = gates[key];
    if (missing[key]) return markRow(label, 'miss', '', 'not read (no data)');
    if (!g) return markRow(label, pending(g), '', done ? 'not read' : 'reading…');
    if (key === 'pre_gate' && g.status === 'GREEN') return '<div class="gate-clear">' + gateMark('ok', 'GREEN') + '<span>PRE-GATE clear</span></div>';
    return markRow(label, 'ok', g.status, g.note || '');
  };
  let g3: string;
  // The Long view shows the model's week/overlay read for G3 -- but only once
  // there's a Day read to switch from, or the Day window is over. While the
  // bars are forming, the row shows their progress (Prop 9: ✗ + "1/3 bars").
  const showLongG3 = r && win && win.state !== 'FORMING' && activeView(state) === 'long';
  if (showLongG3) {
    const g = gates.g3_openbar || {};
    g3 = markRow('G3  WEEK', 'ok', g.status, g.note || '');
  } else if (!win) {
    g3 = markRow('G3  LAST 3 BARS', pending(null), '', done ? 'not read' : 'reading bars…');
  } else if (win.gate3 && win.gate3.status) {
    g3 = markRow('G3  LAST 3 BARS', 'ok', win.gate3.status, win.gate3.note);
  } else if (win.state === 'FORMING') {
    g3 = markRow('G3  LAST 3 BARS', 'miss', '', `${win.barsDone}/${win.barsNeeded} bars. Day read at ${fmtClock(win.readyAt)}.`);
  } else {
    g3 = markRow('G3  LAST 3 BARS', 'na', '', (win.gate3 && win.gate3.note) || 'Long verdict only.');
  }
  const g2g = gates.g2_catalyst;
  const g2 = g2g ? markRow('G2  CATALYST', 'ok', g2g.status, g2g.note || '') : markRow('G2  CATALYST', pending(null), '', done ? 'not read' : 'reading…');
  return serverRow('PRE-GATE', 'pre_gate') + serverRow('G1  14D', 'g1_prewindow') + g2 + g3
    + serverRow('G4  PHASE', 'g4_phase') + serverRow('G5  PROXY', 'g5_korea');
}
// Day/Long switch + when the Day read lands (or why there isn't one).
function dayLongBarHTML(sym: string, state: TickerState): string {
  const w = dayWindow(state.result);
  if (!w) return '';
  const view = activeView(state);
  const closed = isMarketClosed();
  let status = '';
  if (closed) status = (marketSession() === 'CLOSED' ? 'Market closed.' : 'Outside the regular session (' + marketSession().toLowerCase() + ').') + ' DAY comes back at the next open; this is the Long call.';
  else if (w.day) status = (view === 'day' ? w.day.note + ' ' : '') + (w.asOf ? 'Bars as of ' + fmtClock(w.asOf) + '.' : '');
  else if (w.state === 'FORMING') status = `Day read at ${fmtClock(w.readyAt)} (${w.barsDone}/${w.barsNeeded} ${w.barMinutes || 15}-min bars). It will show here on its own, no extra credit.`;
  else status = (w.gate3 && w.gate3.note) || 'Long verdict only.';
  // Options lens (Oct 27, 2026): which bars it reads and the options lean.
  // (Nov 24: this used to end in an "else" that overwrote the DAY note
  // whenever the lens was off, so the DAY "why" never showed.)
  if (!closed && w.lens) {
    const why = (w.barMinutes || 15) < 15 ? 'options expect a bigger day than usual' : (w.barMinutes || 15) > 15 ? 'options expect a quieter day than usual' : 'a normal day';
    status += ` Reading ${w.barMinutes}-min bars: ${why}.` + (w.lens.lean ? ` Options lean: ${w.lens.lean.toLowerCase()}.` : '');
  }
  // DAY breathes while its read is still forming, and flashes when it lands.
  const dayExtra = closed ? '' : (state.dayFlashUntil && state.dayFlashUntil > Date.now()) ? ' view-flash' : (!w.day && w.state === 'FORMING') ? ' view-forming' : '';
  const btn = (v: string, label: string, enabled: boolean, extra: string) =>
    `<button type="button" class="view-btn${view === v ? ' active' : ''}${extra}" data-view="${v}" ${enabled ? '' : 'disabled'}>${label}</button>`;
  // D-2 (Nov 24, 2026, Mr. T: "45 minutes later the story can change"):
  // before the cutoff, re-read the latest bars for free. Same AI read, no
  // credit; a changed DAY call is graded on its own.
  const canReread = !closed && !!w.day && !!w.cutoffAt && Date.now() < Date.parse(w.cutoffAt) && !state.analyzing;
  const reread = canReread ? ` <button type="button" class="day-reread" data-reread="${sym}">↻ Re-read bars (free)</button>` : '';
  // Re-read line (Nov 24, 2026, Mr. T: a re-read looked like a cached result):
  // when it happened, whether DAY changed, and that the AI read is reused.
  const rr = state.reread;
  const rereadLine = rr && !closed && w.day
    ? `<div class="day-reread-line">↻ Re-read ${fmtClock(new Date(rr.at).toISOString())} · `
      + (rr.from && rr.from !== rr.to ? `DAY changed: ${rr.from} → ${rr.to}` : 'DAY unchanged')
      + (rr.aiAt ? ` · AI read ${fmtClock(rr.aiAt)} (reused, free)` : '') + `</div>`
    : '';
  return `<div class="day-long-bar" data-tutorial="daylong">${btn('day', 'DAY', !!w.day && !closed, dayExtra)}${btn('long', 'LONG', true, '')}</div>${rereadLine}<div class="day-note">${status}${reread}</div>`;
}

// historicalReaction (Sep 2, 2026): pooled, cross-user directional
// accuracy for THIS ticker (verdict_log, floored at 5 graded) -- replaces
// the removed /scorecard "BY TICKER" breakdown, shown at the bottom of
// the ticker's own analyzed card instead, right where a user is actually
// looking at it. Sourced from td (ticker data), not the verdict response
// -- it's a property of the ticker, not of this particular verdict --
// so it's only rendered once real gates exist, matching the request's
// own "bottom of the verdict card" framing, not the pre-analysis
// placeholder state.
function gateListHTML(sym: string, result: AnalyzeResponse | null, historicalReaction?: { directionalPct: number; gradedCount: number } | null): string {
  const stp = tickerState.get(sym);
  if ((!result || !result.gates) && stp && stp.progress) {
    return '<div class="gate-list">' + progressGateRows(stp) + '</div>';
  }
  if (!result || !result.gates) {
    return '<div class="gate-list"><div class="gate-clear"><span class="gate-dot" style="background:var(--ink-faint)"></span><span>Tap ANALYZE to run the gates</span></div></div>';
  }
  const g: any = result.gates;
  const st = tickerState.get(sym);
  if (st && (dayWindow(result) || st.progress)) {
    const vr = viewResult(st) || result;
    const conf0 = `<div class="conf-row"><span class="conf-lbl">CONFIDENCE</span><span class="conf-val" style="color:${confColor(result.confidence)}">${result.confidence || ''}</span></div>`;
    const track0 = historicalReaction
      ? `<div class="conf-row"><span class="conf-lbl">TRACK RECORD</span><span class="conf-val">${historicalReaction.directionalPct}% <span style="color:var(--ink-dim);font-weight:normal">(${historicalReaction.gradedCount} graded)</span></span></div>`
      : '';
    return '<div class="gate-list">' + progressGateRows(st) + logSectionHTML(sym, (vr.verdict || 'FLAT').toUpperCase()) + conf0 + track0 + '</div>';
  }
  const rows = ([
    ['PRE-GATE', g.pre_gate], ['G1  14D', g.g1_prewindow], ['G2  CATALYST', g.g2_catalyst],
    ['G3  OPEN BAR', g.g3_openbar], ['G4  PHASE', g.g4_phase], ['G5  PROXY', g.g5_korea],
  ] as [string, any][]).map(([label, gate]) => {
    gate = gate || {};
    if (gate === g.pre_gate && gate.status === 'GREEN') {
      return '<div class="gate-clear"><span class="gate-dot" style="background:var(--green)"></span><span>PRE-GATE clear</span></div>';
    }
    return `<div class="gate-row"><span class="gate-dot" style="background:${sigColor(gate.status)}"></span>`
      + `<div class="gn"><span class="gl">${label}</span>${gate.note ? ' - ' + autoLinkGlossaryTerms(gate.note) : ''}</div></div>`;
  }).join('');
  const conf = `<div class="conf-row"><span class="conf-lbl">CONFIDENCE</span><span class="conf-val" style="color:${confColor(result.confidence)}">${result.confidence || ''}</span></div>`;
  const track = historicalReaction
    ? `<div class="conf-row"><span class="conf-lbl">TRACK RECORD</span><span class="conf-val">${historicalReaction.directionalPct}% <span style="color:var(--ink-dim);font-weight:normal">(${historicalReaction.gradedCount} graded)</span></span></div>`
    : '';
  const v = (result.verdict || 'FLAT').toUpperCase();
  return '<div class="gate-list">' + rows + logSectionHTML(sym, v) + conf + track + '</div>';
}

function verdictAreaHTML(sym: string, result: AnalyzeResponse): string {
  const closed = isMarketClosed();
  const v = (result.verdict || 'FLAT').toUpperCase();
  if (closed) {
    return `<div class="verdict-container" data-reset="${sym}"><span class="verdict-hold">HOLD</span><span class="verdict-lbl-hold">${holdSessionLabel()}</span></div>`;
  }
  if (v === 'UP') return `<div class="verdict-container" data-reset="${sym}"><span class="verdict-up">👍</span><span class="verdict-lbl-up">UP</span></div>`;
  if (v === 'DOWN') return `<div class="verdict-container" data-reset="${sym}"><span class="verdict-down">👎</span><span class="verdict-lbl-down">DOWN</span></div>`;
  return `<div class="verdict-container" data-reset="${sym}"><span class="verdict-hold">HOLD</span><span class="verdict-lbl-hold">WAIT &amp; WATCH</span></div>`;
}

function priceDirClass(td: TickerData | null): string {
  const pct = td && td.metrics && typeof td.metrics.pct === 'number' ? td.metrics.pct : 0;
  return pct > 0.05 ? 'up' : pct < -0.05 ? 'down' : 'flat';
}

// Nov 2, 2026: when a ticker has no news of its own, the backend sends a
// related company's article (basis 'related', via TICKER) or sector news
// (basis 'sector'). Labeled next to the age so it never reads as this
// ticker's own news; the via ticker is a link like every displayed symbol.
function newsBasisHTML(news: any): string {
  if (!news || !news.basis) return '';
  if (news.basis === 'related' && /^[A-Z]{1,5}$/.test(String(news.via || ''))) {
    return ` · via <a href="${tickerHref(news.via)}" target="_blank">${news.via}</a>`;
  }
  if (news.basis === 'sector') return ' · sector news';
  return '';
}

function roloCardHTML(sym: string, state: TickerState): string {
  const td = state.td;
  const price = td && td.metrics && td.metrics.price != null ? '$' + td.metrics.price.toFixed(2) : '—';
  const news: any = td && td.news;
  const rawHeadline = news ? news.headline : 'No news within the last 14 days';
  const ctxEl = document.getElementById('context-input') as HTMLTextAreaElement | null;
  const headline = autoLinkGlossaryTerms(news ? highlightContextMatches(rawHeadline, ctxEl ? ctxEl.value : '') : rawHeadline);
  const age = news ? news.ageLabel + newsBasisHTML(news) : '—';
  const m: any = td && td.metrics;
  const w52 = m && m.rangePosition != null ? m.rangePosition + '%' : '?';
  const phase = m && m.phaseProxy ? m.phaseProxy.replace('PHASE_', '') : '?';
  const beta = m && m.beta ? m.beta.toFixed(1) : '?';
  const proxyName = td && td.proxyRule && td.proxyRule.proxy ? td.proxyRule.proxy.name.split('(')[0].trim() : '?';
  const proxySymbols: string[] = td && td.proxyRule && td.proxyRule.proxy && Array.isArray(td.proxyRule.proxy.symbols) ? td.proxyRule.proxy.symbols : [];
  const proxyHTML = proxySymbols.length === 1
    ? `<a href="${tickerHref(proxySymbols[0])}" target="_blank">${proxyName}</a>`
    : proxyName;
  // Proposal 7 -- Corroboration Decay Indicator. Only ever present when
  // Session Context has actually corroborated something for this ticker
  // before; most cards will never show this, by design (see CLAUDE.md).
  const decay = td && td.corroborationDecay;
  const decayHTML = decay
    ? `<span>CONTEXT <b style="color:${decay.label === 'FRESH' ? 'var(--green)' : 'var(--red)'}">${decay.label} ${decay.freshnessPct}%</b></span>`
    : '';
  const analyzing = state.analyzing;
  const result = state.result;
  const shown = viewResult(state);
  const dir = priceDirClass(td);
  // Proposal 8, Phase 1 -- pulse the placeholder text (price/headline/
  // meta values) while a ticker's first fetch is still in flight, rather
  // than a full skeleton-shaped placeholder. Stops the moment td resolves
  // (even to "no news"/"?" -- those become real, confirmed values then).
  const noData = !td;
  const pulseCls = noData ? ' text-pulse' : '';
  return `<div class="ticker-row">`
    + `<div class="ticker-left"><span class="ticker-sym ${dir}"><a href="${tickerHref(sym)}" target="_blank">${sym}</a></span><span class="ticker-price ${dir}${pulseCls}">${price}</span>${priceAsOfHTML(td)}`
    + '<div class="ticker-swipe-hint">← Swipe to delete</div></div>'
    + '<div class="ticker-action">'
    + (shown ? verdictAreaHTML(sym, shown)
      : `<button class="btn btn-blue btn-compact${analyzing ? ' btn-running' : ''}" data-analyze="${sym}" ${analyzing ? 'disabled' : ''}>${analyzing ? 'RUNNING…' : 'ANALYZE'}</button>`)
    + '</div>'
    + `</div>`
    + pregateStripHTML(result)
    + earningsBlockedRetryHTML(sym, result)
    + `<div class="headline${pulseCls}">${wrapHeadlineLinks(sym, headline)} <span class="age">${age}</span></div>`
    + `<div class="meta-row"><span>52W <b class="${pulseCls}">${w52}</b></span><span>PHASE <b class="${pulseCls}">${phase}</b></span><span>β <b class="${pulseCls}">${beta}</b></span><span>PROXY <b style="color:var(--blue)" class="${pulseCls}">${proxyHTML}</b></span>${decayHTML}</div>`
    + badgesHTML(shown)
    + dayLongBarHTML(sym, state)
    + gateListHTML(sym, result, td && td.historicalReaction)
    + analystViewHTML(sym, result, td)
    + (state.error ? `<div class="gate-note" style="color:var(--red);margin-top:6px">${state.error}</div>` : '');
}

function wireCardButtons(card: HTMLElement, sym: string): void {
  const btn = card.querySelector('[data-analyze]');
  if (btn) btn.addEventListener('click', () => { vibrateTap(); snapOnAnalyze.add(sym); analyzeOne(sym); });
  const rereadBtn = card.querySelector('[data-reread]');
  if (rereadBtn) rereadBtn.addEventListener('click', () => { vibrateTap(); analyzeOne(sym); });
  card.querySelectorAll<HTMLElement>('[data-view]').forEach((b) => b.addEventListener('click', () => {
    const st = tickerState.get(sym);
    if (!st || b.hasAttribute('disabled')) return;
    st.view = b.dataset.view === 'long' ? 'long' : 'day';
    vibrateTap(); renderRoloCard(sym); renderPill(sym);
  }));
  const resetEl = card.querySelector('[data-reset]');
  if (resetEl) resetEl.addEventListener('click', () => resetTicker(sym));
  const analystToggle = card.querySelector('[data-toggle-analyst]');
  if (analystToggle) analystToggle.addEventListener('click', () => {
    const body = card.querySelector(`[data-analyst-body="${sym}"]`) as HTMLElement | null;
    const arrow = analystToggle.querySelector('.analyst-arrow');
    if (!body) return;
    const open = body.style.display === 'none';
    body.style.display = open ? 'block' : 'none';
    if (arrow) arrow.textContent = open ? '▲' : '▼';
    rolodex.syncRoloStageHeight();
  });
  const rightBtn = card.querySelector('[data-log][data-correct="true"]') as HTMLElement | null;
  const wrongBtn = card.querySelector('[data-log][data-correct="false"]') as HTMLElement | null;
  const skipBtn = card.querySelector('[data-log-skip]') as HTMLElement | null;
  if (rightBtn) rightBtn.addEventListener('click', () => logResultUI(sym, rightBtn.dataset.verdict!, true, rightBtn));
  if (wrongBtn) wrongBtn.addEventListener('click', () => logResultUI(sym, wrongBtn.dataset.verdict!, false, wrongBtn));
  if (skipBtn) skipBtn.addEventListener('click', () => { (skipBtn.closest('.log-row') as HTMLElement).style.display = 'none'; });
}

function renderRoloCard(sym: string): void {
  const card = roloStage.querySelector(`.rolo-card[data-sym="${sym}"]`) as HTMLElement | null;
  if (!card) return;
  const state = tickerState.get(sym);
  if (!state) return;
  card.innerHTML = roloCardHTML(sym, state);
  card.classList.remove('verdict-up', 'verdict-down');
  wireCardButtons(card, sym);
  const shownR = viewResult(state);
  if (shownR && !isMarketClosed()) {
    const v = (shownR.verdict || '').toUpperCase();
    if (v === 'UP') card.classList.add('verdict-up');
    else if (v === 'DOWN') card.classList.add('verdict-down');
  }
  rolodex.syncRoloStageHeight();
}

function resetTicker(sym: string): void {
  const state = tickerState.get(sym);
  if (!state) return;
  state.result = null; state.error = null; state.progress = null; state.view = undefined;
  if (state.dayTimer) { clearTimeout(state.dayTimer); state.dayTimer = null; }
  renderRoloCard(sym);
  renderPill(sym);
}

function renderPill(sym: string): void {
  document.querySelectorAll<HTMLElement>(`.rolo-chip[data-sym="${sym}"]`).forEach((chip) => {
    const state = tickerState.get(sym);
    const td = state && state.td;
    const price = td && td.metrics && td.metrics.price != null ? '$' + td.metrics.price.toFixed(2) : '—';
    const perf = 'perf-' + priceDirClass(td || null);
    chip.className = 'rolo-chip ' + perf + (chip.dataset.idx === String(rolodex.getRoloCurrent()) ? ' active' : '');
    chip.innerHTML = `<span class="rc-sym">${sym}</span><span class="rc-price">${price}</span>`;
  });
}

function deleteActiveTicker(sym: string): void {
  vibrateTap();
  tickerState.delete(sym);
  removeTicker(sym); // shared/watchlist.ts: persists, syncs, shows its own undo toast
}

// ── Card window (pill strip) is scoped to watchlist.slice(0, CARD_CAP) —
// the underlying watchlist itself is never truncated. ─────────────────
function cardWindow(): string[] { return watchlist.slice(0, CARD_CAP); }

let pillHydrationDone: Promise<void> = Promise.resolve();

async function renderRolodexFromWatchlist(): Promise<void> {
  document.getElementById('ticker-count')!.textContent = 'CRF · ' + watchlist.length + ' TICKERS';
  const cardCountEl = document.getElementById('card-count');
  if (cardCountEl) cardCountEl.textContent = Math.min(watchlist.length, CARD_CAP) + '/' + CARD_CAP;
  const window = cardWindow();
  roloStage.innerHTML = '';
  window.forEach((sym) => {
    if (!tickerState.has(sym)) tickerState.set(sym, { td: null, result: null, analyzing: false, error: null });
    const card = document.createElement('div');
    card.className = 'rolo-card'; card.dataset.sym = sym;
    roloStage.appendChild(card);
    renderRoloCard(sym);
  });

  rolodex.rebuildRoloIndex(window, (sym, i) => {
    const chip = document.createElement('button');
    chip.className = 'rolo-chip'; chip.dataset.sym = sym; chip.dataset.idx = String(i);
    return chip;
  }, `— ${window.length} —`);
  window.forEach((sym) => renderPill(sym));

  rolodex.clampRoloCurrent();
  rolodex.positionRoloStack();
  requestAnimationFrame(() => { rolodex.sizeGateSpacer(); rolodex.sizeRoloMarquee(); });

  let resolveHydration: () => void;
  pillHydrationDone = new Promise((res) => { resolveHydration = res; });

  await Promise.all(window.map(async (sym) => {
    const td = await fetchTickerData(sym);
    const state = tickerState.get(sym);
    if (state) { state.td = td; }
    renderRoloCard(sym);
    renderPill(sym);
    requestAnimationFrame(() => rolodex.sizeRoloMarquee());
  }));
  resolveHydration!();
  requestAnimationFrame(() => {
    rolodex.sizeRoloMarquee();
    rolodex.markRoloMarqueeDataReady();
  });

  renderOverflowListIfOpen();
}

function refreshRoloCards(): void {
  cardWindow().forEach((sym) => { if (tickerState.has(sym)) renderRoloCard(sym); });
  renderOverflowListIfOpen();
}

// ── Proposal 8, Phase 2 -- pull-to-refresh ──────────────────────────────
// A drag-down-at-the-top gesture wired to the exact same refresh paths
// this app already has -- fetchMarket(true) (the Gate's own existing
// force-refresh, `?force=true` to /market) and fetchTickerData(sym, true)
// (ticker-cache.ts's own existing force flag, bypassing both its resolved
// cache and its in-flight de-dupe). No new fetch mechanism. Every ticker
// in the FULL watchlist gets force-refreshed via a plain Promise.all --
// this codebase's own current convention (a client-side batching helper,
// mapBatched(), existed once but was deliberately removed Aug 4, 2026 once
// Tra's server-side Finnhub/Alpaca throttle queues made client batching
// redundant; re-adding one here would be fighting today's actual
// architecture, not matching it). Tier-owned (not shared/rolodex.ts), same
// reasoning as Phase 1's haptics -- this can't leak into Free/Starter's
// bundles before they're reviewed and ported separately.
//
// Scope boundary, disclosed rather than silently assumed: only arms in
// portrait (rolodex.isLandscapeMode() is a hard bail) -- landscape's HUD
// has its own separately-scrollable ribbon/pane, and this gesture was
// never verified against that split scroll surface.
const PULL_TRIGGER_PX = 64;
const PULL_MAX_PX = 96;
const PULL_RESISTANCE = 0.5;
let pullPointerId: number | null = null;
let pullStartY = 0;
let pullTracking = false; // a real drag that started at scrollTop 0 and is moving down
let pullRefreshing = false;

function pullIndicatorEl(): HTMLElement | null { return document.getElementById('pullRefreshIndicator'); }

function setPullHeight(px: number, settle?: boolean): void {
  const el = pullIndicatorEl(); if (!el) return;
  el.classList.toggle('settling', !!settle);
  el.style.height = px + 'px';
}

function setPullLabel(text: string): void {
  const el = pullIndicatorEl();
  const lbl = el ? el.querySelector('.pull-refresh-label') : null;
  if (lbl) lbl.textContent = text;
}

function resetPull(): void {
  pullTracking = false;
  setPullHeight(0, true);
  const el = pullIndicatorEl(); if (el) el.classList.remove('pull-ready');
}

function onScrollerPointerDown(e: PointerEvent): void {
  // Same pointerType posture as the existing swipe-to-delete gesture
  // (shared/rolodex.ts) -- not touch-restricted, just a left-click-only
  // guard for mouse. A mouse drag-down from the very top of the page is a
  // deliberate action (mousedown+move+up), not something an incidental
  // wheel-scroll could ever trigger, so there's no real conflict to guard
  // against by excluding it.
  if (pullRefreshing || (e.pointerType === 'mouse' && e.button !== 0) || rolodex.isLandscapeMode()) return;
  if (scroller.scrollTop > 0) return;
  pullPointerId = e.pointerId; pullStartY = e.clientY; pullTracking = false;
}

function onScrollerPointerMove(e: PointerEvent): void {
  if (pullPointerId === null || e.pointerId !== pullPointerId || pullRefreshing) return;
  if (scroller.scrollTop > 0) { if (pullTracking) resetPull(); return; }
  const rawDy = e.clientY - pullStartY;
  if (rawDy <= 0) { if (pullTracking) resetPull(); return; }
  pullTracking = true;
  e.preventDefault(); // this IS the gesture -- don't let native rubber-band fight it
  const dy = Math.min(rawDy * PULL_RESISTANCE, PULL_MAX_PX);
  setPullHeight(dy);
  const ready = dy >= PULL_TRIGGER_PX;
  const el = pullIndicatorEl(); if (el) el.classList.toggle('pull-ready', ready);
  setPullLabel(ready ? 'Release to refresh' : 'Pull to refresh');
}

function onScrollerPointerUp(e: PointerEvent): void {
  if (pullPointerId === null || e.pointerId !== pullPointerId) return;
  pullPointerId = null;
  if (!pullTracking) return;
  const el = pullIndicatorEl();
  const dy = el ? parseFloat(el.style.height || '0') : 0;
  pullTracking = false;
  if (dy >= PULL_TRIGGER_PX) doPullToRefresh();
  else resetPull();
}

async function doPullToRefresh(): Promise<void> {
  pullRefreshing = true;
  vibrateTap();
  setPullHeight(PULL_TRIGGER_PX, true);
  const el = pullIndicatorEl();
  if (el) { el.classList.add('refreshing'); el.classList.remove('pull-ready'); }
  setPullLabel('Refreshing…');
  try {
    await Promise.all([
      fetchMarket(true),
      ...watchlist.map(async (sym) => {
        const td = await fetchTickerData(sym, true);
        const state = tickerState.get(sym);
        if (state) state.td = td; // real/analyzing/error stay untouched -- this refreshes price/news, not verdicts
      }),
    ]);
    // Repaint only what's actually on screen -- same scope as the
    // existing 4-min setInterval auto-refresh (fetchMarket() + Proxy/Heat
    // Map only if their accordion is expanded).
    cardWindow().forEach((sym) => { renderRoloCard(sym); renderPill(sym); });
    renderOverflowListIfOpen();
    const proxyCard = document.querySelector('.card[data-card="proxy"]');
    if (proxyCard && proxyCard.classList.contains('expanded')) renderProxyExplorer();
    const heatCard = document.querySelector('.card[data-card="heatmap"]');
    if (heatCard && heatCard.classList.contains('expanded')) renderHeatMap();
    vibrateResult();
  } finally {
    pullRefreshing = false;
    if (el) el.classList.remove('refreshing');
    setPullHeight(0, true);
  }
}

scroller.addEventListener('pointerdown', onScrollerPointerDown);
scroller.addEventListener('pointermove', onScrollerPointerMove, { passive: false });
scroller.addEventListener('pointerup', onScrollerPointerUp);
scroller.addEventListener('pointercancel', onScrollerPointerUp);

// ── Market-hours auto-refresh, no AI (Oct 28, 2026; shared/live-refresh.ts) ──
// Every minute: live price, day change and pill color for the whole
// watchlist, patched in place (no card re-render). Every 1 min (Pro's server cache window), plus the Gate box,: the full
// card refresh (news, opening bars, gates) for the 15 pill cards (the overflow list refreshes from them), the same data
// pull-to-refresh gets. A card that's mid-analysis or mid-swipe, or with Analyst View open, is
// patched, not repainted.
function liveRefreshCard(sym: string): void {
  const state = tickerState.get(sym);
  const card = roloStage.querySelector(`.rolo-card[data-sym="${sym}"]`) as HTMLElement | null;
  const busyCard = !state || state.analyzing || rolodex.isRoloSwiping() || rolodex.isTutorialActive() || analystOpen(card);
  if (busyCard) {
    const td = state && state.td;
    if (td && td.metrics && td.metrics.price != null) patchCardPriceDom(card, td.metrics.price, priceDirClass(td));
  } else {
    renderRoloCard(sym);
  }
  renderPill(sym);
}

function applyLivePrices(prices: Record<string, { price: number; pct: number | null }>): void {
  Object.keys(prices).forEach((sym) => {
    const state = tickerState.get(sym);
    const td = state && state.td;
    if (!td || !patchTickerPrice(td, prices[sym])) return;
    patchCardPriceDom(roloStage.querySelector(`.rolo-card[data-sym="${sym}"]`), td.metrics.price, priceDirClass(td));
    renderPill(sym);
  });
}

function analystOpen(card: HTMLElement | null): boolean {
  const body = card ? card.querySelector('[data-analyst-body]') as HTMLElement | null : null;
  return !!body && body.style.display !== 'none';
}

async function liveFullRefresh(): Promise<void> {
  const syms = cardWindow();
  await Promise.all([
    fetchMarket(),
    ...syms.map(async (sym) => {
      const td = await fetchTickerData(sym, true);
      const state = tickerState.get(sym);
      if (state && td) state.td = td;
    }),
  ]);
  syms.forEach(liveRefreshCard);
  renderOverflowListIfOpen();
}

// ── PROPOSAL 6 — Aggression Dial (Aug 26, 2026) ─────────────────────
// Client-only display metadata -- only sizingCeiling is actually
// server-enforced (see Tra/server.js's DIAL_POSITIONS); monitoring
// cadence/entry guidance/stop guidance/recheck interval are informational
// text, disclosed as such in the card itself, since this app has no real
// per-ticker scheduling, stop-order tracking, or gamma-exposure data to
// back them with live enforcement yet.
var DIAL_POSITIONS: Record<string, { label: string; cadence: string; entries: string; stops: string; recheck: string; sizing: string }> = {
  ACTIVE_SWING:  { label: 'Aggressive', cadence: 'Session-by-session', entries: 'Opening Drive, Pre-Catalyst Buildup, post-flush', stops: 'Tight (+4% / -1%)', recheck: 'Every session', sizing: 'Smaller, capped at HALF' },
  ACTIVE_LEAN:   { label: 'Light Aggressive', cadence: 'Daily', entries: 'Pre-Catalyst Buildup, post-flush (no Opening Drive)', stops: 'Standard (+4% / -3%)', recheck: 'Daily', sizing: 'Standard' },
  NEUTRAL:       { label: 'CRF Default', cadence: 'CRF default', entries: 'CRF default', stops: 'CRF default', recheck: 'CRF default', sizing: 'CRF default' },
  POSITION_LEAN: { label: 'Light Passive', cadence: '2–3x per week', entries: 'Post-flush only', stops: 'Wider (-5%)', recheck: '2–3x per week', sizing: 'Larger, fewer concurrent' },
  POSITION_LONG: { label: 'Passive', cadence: 'Weekly', entries: 'Post-flush, full confirmation only', stops: 'Widest (-8%)', recheck: 'Weekly', sizing: 'Largest, fewest concurrent' },
};
var DIAL_ORDER = ['ACTIVE_SWING', 'ACTIVE_LEAN', 'NEUTRAL', 'POSITION_LEAN', 'POSITION_LONG'];
function getDialPosition(): string {
  var v = localStorage.getItem('tv_dial_position');
  return (v && DIAL_POSITIONS[v]) ? v : 'NEUTRAL';
}
function setDialPosition(pos: string): void {
  if (!DIAL_POSITIONS[pos]) return;
  localStorage.setItem('tv_dial_position', pos);
  renderDialCard();
  noteDialPosition(pos); // Proposal 7 audit trail: logged once the dial settles
}
// Proposal 7 audit trail (Oct 27, 2026): one plain line under the dial --
// the last change, and how calls did since vs before it. Since Nov 2, 2026
// it uses the Scorecard's own LONG and DAY grades (one test for every dial
// setting), not each dial's horizon or stop-outs. Observational only.
var dialAuditData: DialAudit | null = null;
function dialName(p: string | null): string { return p && DIAL_POSITIONS[p] ? DIAL_POSITIONS[p].label : 'unknown'; }
function dialStatPart(label: string, n: number, pct: number | null, min: number): string {
  if (!n) return label + ' none graded yet';
  if (n < min || pct == null) return label + ' ' + n + ' graded (a % shows at ' + min + ')';
  return label + ' <b style="color:var(--ink)">' + Math.round(pct) + '% right</b> (' + n + ')';
}
function dialStatsText(st: { n: number; pct: number | null; dayN: number; dayPct: number | null }, min: number): string {
  if (!st) return 'no graded calls yet';
  return dialStatPart('LONG', st.n, st.pct, min) + ' &middot; ' + dialStatPart('DAY', st.dayN || 0, st.dayPct, min);
}
function dialAuditLineHTML(): string {
  var a = dialAuditData;
  if (!a) return '';
  if (!a.latest) return 'No dial changes recorded yet.';
  var l = a.latest, min = a.minGraded || 5;
  var when = '';
  try { when = new Date(l.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: getTzIana() }); } catch (e) { }
  var src = a.changes[0] && a.changes[0].source === 'rebuilt' ? 'by ' : 'on ';
  return 'Last change: ' + dialName(l.from) + ' → ' + dialName(l.to) + (when ? ', ' + src + when : '') + '.'
    + '<br>Since: ' + dialStatsText(l.after, min) + '.'
    + (l.from ? '<br>Before, at ' + dialName(l.from) + ': ' + dialStatsText(l.before, min) + '.' : '');
}
function paintDialAuditLine(): void {
  var el = document.getElementById('dial-audit-line');
  if (el) { var h = dialAuditLineHTML(); el.innerHTML = h; el.style.display = h ? '' : 'none'; }
}
function refreshDialAudit(): void {
  fetchDialAudit().then(function (a) { if (a) { dialAuditData = a; paintDialAuditLine(); } });
}
// Real slider (Aug 26, 2026 rework; drag support added Aug 27, 2026 --
// direct report: "the aggressive slider bar doesn't slide"). Tapping a
// tick or its label still works (setDialPosition() directly), but the
// track/thumb are now genuinely draggable too -- wireDialDrag() re-runs
// after every render since dial-body's innerHTML (and so the track/thumb
// elements themselves) is fully replaced on every position change.
function renderDialCard(): void {
  var pos = getDialPosition();
  var d = DIAL_POSITIONS[pos];
  var n = DIAL_ORDER.length;
  var ticks = DIAL_ORDER.map(function (p, i) {
    var pct = n > 1 ? (i / (n - 1) * 100) : 50;
    var active = p === pos;
    return '<button type="button" class="dial-tick' + (active ? ' active' : '') + '" style="left:' + pct + '%" data-dial-pos="' + p + '" onclick="setDialPosition(\'' + p + '\')" aria-label="' + DIAL_POSITIONS[p].label.replace(' (default)', '') + '"></button>';
  }).join('');
  var activePct = n > 1 ? (DIAL_ORDER.indexOf(pos) / (n - 1) * 100) : 50;
  var labels = DIAL_ORDER.map(function (p) {
    var active = p === pos;
    return '<span class="dial-label-item' + (active ? ' active' : '') + '" onclick="setDialPosition(\'' + p + '\')">' + DIAL_POSITIONS[p].label.replace(' (default)', '') + '</span>';
  }).join('');
  var el = document.getElementById('dial-body');
  if (el) {
    el.innerHTML = '<div class="dial-track" id="dial-track"><div class="dial-thumb" id="dial-thumb" style="left:' + activePct + '%"></div>' + ticks + '</div>'
      + '<div class="dial-labels">' + labels + '</div>'
      + '<div class="track-log-title" style="margin-top:10px">' + d.label + '</div>'
      + '<div class="trigger-row"><span class="trigger-lbl">Monitoring cadence</span><span class="trigger-sub">' + d.cadence + '</span></div>'
      + '<div class="trigger-row"><span class="trigger-lbl">Entry guidance</span><span class="trigger-sub">' + d.entries + '</span></div>'
      + '<div class="trigger-row"><span class="trigger-lbl">Stop guidance</span><span class="trigger-sub">' + d.stops + '</span></div>'
      + '<div class="trigger-row"><span class="trigger-lbl">Recheck interval</span><span class="trigger-sub">' + d.recheck + '</span></div>'
      + '<div class="trigger-row"><span class="trigger-lbl">Position size</span><span class="trigger-sub">' + d.sizing + '</span></div>'
      + '<div class="dial-audit-line" id="dial-audit-line"></div>';
    paintDialAuditLine();
    wireDialDrag();
  }
}
var dialDragging = false;
// Re-queries #dial-track on every call rather than closing over the
// element captured at wireDialDrag()-call-time -- setDialPosition()
// (called mid-drag, on every snap change) re-runs renderDialCard(),
// which replaces dial-body's whole innerHTML, so a captured reference
// would go stale (detached, zero-size getBoundingClientRect) the moment
// the position changes once during a drag.
function dialPosFromClientX(clientX: number): string {
  var track = document.getElementById('dial-track');
  var n = DIAL_ORDER.length;
  if (!track || n < 2) return getDialPosition();
  var rect = track.getBoundingClientRect();
  var frac = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  var idx = Math.round(frac * (n - 1));
  return DIAL_ORDER[idx];
}
function wireDialDrag(): void {
  var track = document.getElementById('dial-track');
  var thumb = document.getElementById('dial-thumb');
  if (!track || !thumb) return;
  function onMove(e: PointerEvent): void {
    if (!dialDragging) return;
    var p = dialPosFromClientX(e.clientX);
    if (p !== getDialPosition()) setDialPosition(p);
  }
  function onUp(): void {
    dialDragging = false;
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerup', onUp);
  }
  function onDown(e: PointerEvent): void {
    dialDragging = true;
    var p = dialPosFromClientX(e.clientX);
    if (p !== getDialPosition()) setDialPosition(p);
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onUp);
    e.preventDefault();
  }
  thumb.addEventListener('pointerdown', onDown);
  track.addEventListener('pointerdown', function (e: PointerEvent) {
    if (e.target === thumb) return; // thumb's own listener already handles this
    onDown(e);
  });
}
// ── ANALYZE — real, credit-consuming /analyze call ────────────────────
// Snap the verdict card under the pill ribbon when ANALYZE is tapped and
// again when the verdict lands (Oct 20, 2026 -- the card used to stay
// wherever the page happened to be). Only for a tap on this card (the
// ANALYZE button, a pill tap, the earnings opt-in); Analyze All doesn't add
// its tickers here, or the page would jump once per ticker. The second snap
// is skipped if the user has since moved to another card.
const snapOnAnalyze = new Set<string>();
function snapIfActive(sym: string): void {
  if (cardWindow()[rolodex.getRoloCurrent()] === sym) rolodex.scrollToActiveCard();
}

async function analyzeOne(sym: string, holdThroughEarnings?: boolean): Promise<void> {
  const state = tickerState.get(sym);
  if (!state || state.analyzing) return;
  const prevResult: any = state.result;
  state.analyzing = true; state.error = null; state.progress = null; state.view = undefined;
  state.hold = !!holdThroughEarnings;
  if (state.dayTimer) { clearTimeout(state.dayTimer); state.dayTimer = null; }
  watchDayReads(sbSession && sbSession.token, onDayPush);
  const snap = snapOnAnalyze.delete(sym);
  renderRoloCard(sym);
  if (snap) snapIfActive(sym);

  const td = state.td || await fetchTickerData(sym);
  state.td = td;
  if (td) renderRoloCard(sym);

  // Session Context card retired (replaced by the Agitator Gauge) --
  // marketContext is now always empty, the same server-side state as any
  // user who simply never typed into it (Proposal 4's own corroboration
  // check already treats a blank context as informational-only, a
  // fully-supported normal case, not an error).
  var ctx = '';
  var sc: any = {
    spy: market && market.spy ? market.spy.change : '?',
    qqq: market && market.qqq ? market.qqq.change : '?',
    btc: market && market.btc ? market.btc.change : '?',
    iwm: market && market.iwm ? market.iwm.change : '?',
    soxx: market && market.soxx ? market.soxx.change : '?',
    xbi: market && market.xbi ? market.xbi.change : '?',
    ibb: market && market.ibb ? market.ibb.change : '?',
    gld: market && market.gld ? market.gld.change : '?',
    uso: market && market.uso ? market.uso.change : '?',
    tsm: market && market.tsm ? market.tsm.change : '?',
    msft: market && market.msft ? market.msft.change : '?',
    gateStatus: market ? market.gateStatus || 'GREEN' : 'GREEN',
    gateNote: market ? market.gateNote || '' : '',
    btcSignal: market ? market.btcSignal || 'neutral' : 'neutral',
  };

  try {
    var res = await fetch(addSecret(API_URL + '/analyze'), {
      method: 'POST', headers: authH(),
      body: JSON.stringify({
        ticker: sym, sectorContext: sc, marketContext: ctx,
        metricsData: td && td.metrics ? td.metrics : null,
        newsData: td && td.news ? td.news : null,
        openingBarData: td && td.openingBar ? td.openingBar : null,
        proxyRule: td && td.proxyRule ? td.proxyRule : null,
        gate1Data: td && td.gate1 ? td.gate1 : null,
        preGateData: td && td.preGate ? td.preGate : null,
        weeklyCarryoverData: td && td.weeklyCarryover ? td.weeklyCarryover : null,
        regimeData: td && td.regime ? td.regime : null,
        dialPosition: getDialPosition(),
        holdThroughEarnings: !!holdThroughEarnings,
        stream: true, // beta accounts get gate-by-gate NDJSON; others plain JSON
      }),
    });
    if (!res.ok) {
      var errData = await res.json().catch(function () { return {}; });
      if (res.status === 402 && errData.code === 'NO_CREDITS') {
        handleNoCredits(sym); fetchCreditStatus();
        state.analyzing = false; renderRoloCard(sym); renderPill(sym);
        return;
      }
      throw new Error(errData.error || 'Server error ' + res.status);
    }
    var ctype = res.headers.get('content-type') || '';
    var _r = (ctype.indexOf('ndjson') >= 0 && res.body) ? await readAnalyzeStream(res, sym, state) : await res.json();
    // A free DAY re-read (server flag): say so on the card, show DAY, flash it.
    if (_r && _r.reread) {
      const dayLabel = (d: any) => d ? d.verdict + (d.sizing && d.sizing !== 'NONE' ? ' ' + d.sizing : '') : null;
      const fromDay = dayLabel(prevResult && prevResult.window && prevResult.window.day);
      const toDay = dayLabel(_r.window && _r.window.day);
      state.reread = { at: Date.now(), from: fromDay, to: toDay, aiAt: _r.analyzedAt || null };
      state.view = 'day'; state.dayFlashUntil = Date.now() + 2700;
    } else {
      state.reread = null;
    }
    cacheVerdict(sym, _r);
    lastAnalysis[sym] = _r;
    state.result = _r; state.analyzing = false;
    vibrateResult();
    renderRoloCard(sym); renderPill(sym);
    fetchCreditStatus();
    onAnalysisSucceeded();
    if (snap) snapIfActive(sym);
    scheduleDayCheck(sym);
  } catch (e: any) {
    state.analyzing = false; state.error = e.message;
    renderRoloCard(sym); renderPill(sym);
    if (snap) snapIfActive(sym);
  }
}

// Prop 9: read the NDJSON stream from /analyze, painting each gate as the
// server actually resolves it. Returns the final result object.
async function readAnalyzeStream(res: Response, sym: string, state: TickerState): Promise<any> {
  state.progress = { gates: null, gateMissing: null, window: null };
  renderRoloCard(sym);
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.type === 'gates') { state.progress.gates = msg.gates; state.progress.gateMissing = msg.gateMissing; renderRoloCard(sym); }
      else if (msg.type === 'gate3') { state.progress.window = msg.window; renderRoloCard(sym); }
      else if (msg.type === 'final') return msg.result;
      else if (msg.type === 'error') throw new Error(msg.error || 'Analysis failed');
    }
    if (done) break;
  }
  throw new Error('Analysis was interrupted. You were not charged if no verdict came back.');
}

// Day read for an ANALYZE tapped before the 3rd bar closed. Realtime pushes
// it (onDayPush); this is the fallback ask at readyAt, free of charge.
function applyDayWindow(sym: string, win: any): void {
  const st = tickerState.get(sym);
  if (!st || !st.result || !win) return;
  st.result = Object.assign({}, st.result, { window: win }) as AnalyzeResponse;
  st.view = 'day';
  if (win.day) st.dayFlashUntil = Date.now() + 2700;
  if (st.dayTimer) { clearTimeout(st.dayTimer); st.dayTimer = null; }
  cacheVerdict(sym, st.result);
  lastAnalysis[sym] = st.result;
  vibrateResult();
  renderRoloCard(sym); renderPill(sym);
}
function onDayPush(payload: any): void {
  if (!payload || !payload.ticker || !payload.window) return;
  const st = tickerState.get(payload.ticker);
  const w = st && dayWindow(st.result);
  if (w && w.pending) applyDayWindow(payload.ticker, payload.window);
}
function scheduleDayCheck(sym: string): void {
  const st = tickerState.get(sym);
  const w = st && dayWindow(st.result);
  if (!st || !w || !w.pending) return;
  const wait = Math.max(5000, Date.parse(w.readyAt) - Date.now() + 20000);
  st.dayTimer = setTimeout(() => checkDayRead(sym, 0), wait);
}
async function checkDayRead(sym: string, attempt: number): Promise<void> {
  const st = tickerState.get(sym);
  const w = st && dayWindow(st.result);
  if (!st || !w || !w.pending) return;
  try {
    const url = API_URL + '/day/' + encodeURIComponent(sym) + '?dial=' + encodeURIComponent(getDialPosition()) + (st.hold ? '&hold=1' : '');
    const r = await fetch(addSecret(url), { headers: authH() });
    if (r.ok) {
      const d = await r.json();
      if (d.window && d.status !== 'PENDING') { applyDayWindow(sym, d.window); return; }
    }
  } catch (e) { /* retry below */ }
  if (attempt < 10) st.dayTimer = setTimeout(() => checkDayRead(sym, attempt + 1), 60000);
}

// Proposal 6 -- the "one-time opt-in toggle" itself. Re-runs analysis for
// this one ticker with holdThroughEarnings:true; the flag is never
// persisted, so a later, unrelated earnings event on the same or a
// different ticker still gets blocked and needs its own explicit tap.
function retryWithEarningsHoldThrough(sym: string): void {
  const state = tickerState.get(sym);
  if (state) state.result = null;
  snapOnAnalyze.add(sym);
  analyzeOne(sym, true);
}

function analyzeAll(): void {
  const list = cardWindow();
  if (list.length) rolodex.goRolo(0);
  list.forEach((sym) => analyzeOne(sym));
}

function handleNoCredits(sym: string): void {
  const state = tickerState.get(sym)!;
  const cached = getCachedVerdict(sym);
  if (cached) {
    state.result = cached; state.error = null;
    renderRoloCard(sym);
    return;
  }
  state.error = 'No credits remaining — buy more or upgrade to Shark.';
}

// ── PRO — Watchlist overflow accordion (tickers beyond CARD_CAP) ──────
// Price + today's %-change + a short news link, no ANALYZE button and no
// credit cost. Sortable by %-change. Swipe-to-delete only (position among
// non-card rows isn't meaningful, so no drag-reorder). Ported from the
// pre-Rolodex compact-row rendering, same gesture code shape.
var compactSortDir = 1;
export function toggleCompactSort(): void {
  compactSortDir = -compactSortDir;
  var btn = document.getElementById('compact-sort-btn');
  if (btn) btn.textContent = compactSortDir === 1 ? '▲' : '▼';
  renderOverflowList();
}

function overflowTickers(): string[] { return watchlist.slice(CARD_CAP); }

function renderOverflowListIfOpen(): void {
  var card = document.querySelector('.card[data-card="watchlist"]');
  if (card && card.classList.contains('expanded')) renderOverflowList();
  var countEl = document.getElementById('compact-count');
  if (countEl) countEl.textContent = String(overflowTickers().length);
}

var compactGesturesBound = false;
async function renderOverflowList(): Promise<void> {
  var el = document.getElementById('watchlist-compact');
  if (!el) return;
  var overflow = overflowTickers();
  var countEl = document.getElementById('compact-count');
  if (countEl) countEl.textContent = String(overflow.length);
  if (!overflow.length) { el.innerHTML = '<div class="track-empty">Everything tracked fits in the top ' + CARD_CAP + ' cards.</div>'; return; }
  el.innerHTML = '<div class="track-empty text-pulse">Loading watchlist…</div>';
  var rows = await Promise.all(overflow.map(async function (t) {
    var td = await fetchTickerData(t);
    return { ticker: t, price: td && td.metrics && td.metrics.price != null ? td.metrics.price : null, pct: td && td.metrics && typeof td.metrics.pct === 'number' ? td.metrics.pct : null, news: td && td.news };
  }));
  rows.sort(function (a, b) {
    var pa = a.pct == null ? (compactSortDir === 1 ? Infinity : -Infinity) : a.pct;
    var pb = b.pct == null ? (compactSortDir === 1 ? Infinity : -Infinity) : b.pct;
    return (pa - pb) * compactSortDir;
  });
  var ctxEl = document.getElementById('context-input') as HTMLTextAreaElement | null;
  var ctxVal = ctxEl ? ctxEl.value : '';
  el.innerHTML = rows.map(function (r) {
    var t = r.ticker;
    var hasNews = r.news && (r.news as any).ageHours <= 300;
    return '<div class="compact-row-wrap" data-ticker="' + t + '">'
      + '<div class="compact-swipe-bg"><span class="swipe-icon">&#128465;</span><span class="swipe-label">DELETE</span></div>'
      + '<div class="compact-row">'
      + '<div class="compact-row-main">'
      + '<div class="compact-row-top"><span class="compact-ticker" style="color:' + (r.pct != null ? pctColor(r.pct) : 'var(--ink)') + '"><a class="ticker-a" href="' + tickerHref(t) + '" target="_blank">' + t + '</a></span>'
      + '<span class="compact-price" style="color:' + (r.pct != null ? pctColor(r.pct) : 'var(--ink)') + '">' + (r.price != null ? '$' + r.price.toFixed(2) : '&mdash;') + '</span>'
      + '<span class="compact-pct" style="color:' + (r.pct != null ? pctColor(r.pct) : 'var(--ink-dim)') + '">' + (r.pct != null ? fmtPct(r.pct) : '&mdash;') + '</span></div>'
      + '<div class="compact-news"' + (hasNews ? '' : ' style="display:none"') + '>' + (hasNews ? wrapHeadlineLinks(t, autoLinkGlossaryTerms(highlightContextMatches((r.news as any).headline, ctxVal))) + (newsBasisHTML(r.news) ? ' <span class="age">' + newsBasisHTML(r.news).replace(/^ · /, '') + '</span>' : '') : '') + '</div>'
      + '</div>'
      + '<button type="button" class="compact-plus-btn" title="Add as card" data-promote="' + t + '">+</button>'
      + '</div></div>';
  }).join('');
  el.querySelectorAll<HTMLElement>('[data-promote]').forEach((btn) => btn.addEventListener('click', () => promoteToCard(btn.dataset.promote!)));
  bindCompactGestures();
}

// Moves an overflow ticker into the last card-window slot (index CARD_CAP-1).
// Whatever was already there shifts down to become the new top overflow row.
function promoteToCard(ticker: string): void {
  var idx = watchlist.indexOf(ticker);
  if (idx < 0 || idx < CARD_CAP) return;
  var arr = watchlist.slice();
  arr.splice(idx, 1);
  arr.splice(CARD_CAP - 1, 0, ticker);
  setWatchlist(arr);
}

var COMPACT_MOVE_THRESHOLD = 14;
var compactActive: any = null;
function bindCompactGestures(): void {
  if (compactGesturesBound) return;
  var el = document.getElementById('watchlist-compact');
  if (!el) return;
  compactGesturesBound = true;
  el.addEventListener('pointerdown', onCompactPointerDown);
}
function onCompactPointerDown(e: PointerEvent): void {
  if (compactActive) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  var wrap = (e.target as HTMLElement).closest('.compact-row-wrap') as HTMLElement | null;
  if (!wrap) return;
  var row = wrap.querySelector('.compact-row') as HTMLElement | null;
  if (!row) return;
  compactActive = { pointerId: e.pointerId, wrap: wrap, row: row, ticker: wrap.dataset.ticker, startX: e.clientX, startY: e.clientY, dragging: false, pendingDx: 0, swipeBg: wrap.querySelector('.compact-swipe-bg') as HTMLElement };
  document.addEventListener('pointermove', onCompactPointerMove, { passive: false });
  document.addEventListener('pointerup', onCompactPointerUp);
  document.addEventListener('pointercancel', onCompactPointerUp);
}
function compactDeleteThreshold(wrap: HTMLElement): number { return Math.min(120, wrap.getBoundingClientRect().width * 0.35); }
function onCompactPointerMove(e: PointerEvent): void {
  var g = compactActive; if (!g || e.pointerId !== g.pointerId) return;
  var dx = e.clientX - g.startX, dy = e.clientY - g.startY;
  if (!g.dragging) {
    if (Math.abs(dx) > COMPACT_MOVE_THRESHOLD && Math.abs(dx) > Math.abs(dy)) {
      g.dragging = true;
      try { g.wrap.setPointerCapture(e.pointerId); } catch (err) { }
      g.row.style.transition = 'none';
      g.wrap.classList.add('swiping');
    } else if (Math.abs(dy) > COMPACT_MOVE_THRESHOLD) { endCompactGesture(); return; }
    else return;
  }
  e.preventDefault();
  var clamped = Math.min(0, Math.max(dx, -g.wrap.getBoundingClientRect().width));
  g.row.style.transform = 'translateX(' + clamped + 'px)';
  var progress = Math.min(Math.abs(clamped) / compactDeleteThreshold(g.wrap), 1);
  g.swipeBg.style.opacity = String(progress);
  g.pendingDx = clamped;
}
function onCompactPointerUp(e: PointerEvent): void {
  var g = compactActive; if (!g || e.pointerId !== g.pointerId) return;
  var threshold = compactDeleteThreshold(g.wrap);
  if (g.dragging && Math.abs(g.pendingDx) >= threshold) {
    var wrap = g.wrap, ticker = g.ticker, w = wrap.getBoundingClientRect().width;
    g.row.style.transition = 'transform .18s ease-in';
    g.row.style.transform = 'translateX(-' + (w + 40) + 'px)';
    wrap.style.overflow = 'hidden';
    wrap.style.transition = 'max-height .2s ease .12s,opacity .2s ease .12s,margin .2s ease .12s';
    requestAnimationFrame(function () { wrap.style.maxHeight = '0px'; wrap.style.opacity = '0'; wrap.style.marginTop = '0px'; wrap.style.marginBottom = '0px'; });
    setTimeout(function () { removeTicker(ticker); }, 220);
  } else if (g.dragging) {
    g.row.style.transition = 'transform .18s ease';
    g.row.style.transform = 'translateX(0)';
    g.swipeBg.style.opacity = '0';
    g.wrap.classList.remove('swiping');
  }
  endCompactGesture();
}
function endCompactGesture(): void {
  var g = compactActive;
  if (g) { try { g.wrap.releasePointerCapture(g.pointerId); } catch (err) { } }
  compactActive = null;
  document.removeEventListener('pointermove', onCompactPointerMove);
  document.removeEventListener('pointerup', onCompactPointerUp);
  document.removeEventListener('pointercancel', onCompactPointerUp);
}

// ── PRO — Proxy Resolution Explorer ─────────────────────────────────
var COHERENCE_FLAT_BAND_PCT = 1.0;
var COHERENCE_DECOUPLE_PCT = 2.0;
function classifyCoherence(tickerPct: number, proxyPct: number): { label: string; color: string } {
  if (Math.abs(tickerPct) <= COHERENCE_FLAT_BAND_PCT) return { label: 'LAG RISK', color: 'var(--amber)' };
  var proxyDown = proxyPct < 0;
  var opposite = (proxyDown && tickerPct > 0) || (!proxyDown && tickerPct < 0);
  if (opposite && Math.abs(tickerPct) >= COHERENCE_DECOUPLE_PCT) return { label: 'DECOUPLING', color: 'var(--red)' };
  return { label: 'TRACKING', color: 'var(--green)' };
}
function tickerLink(symbol: string): string { return `<a href="${tickerHref(symbol)}" target="_blank" class="proxy-verify-link">${symbol}</a>`; }

var TIER_RANK: Record<string, number> = { primary: 0, candidate: 1, secondary: 2, 'fundamentals-confirmed': 3, 'fundamentals-speculative': 4 };
var COHERENCE_RANK: Record<string, number> = { TRACKING: 0, 'LAG RISK': 1, DECOUPLING: 2 };
var proxySort: { key: string | null; dir: number } = { key: null, dir: 1 };

export function setProxySort(key: string): void {
  if (proxySort.key === key) proxySort.dir = -proxySort.dir;
  else { proxySort.key = key; proxySort.dir = 1; }
  updateProxySortButtons();
  renderProxyExplorer();
}
function updateProxySortButtons(): void {
  ['level', 'coherence'].forEach(function (k) {
    var btn = document.getElementById('proxy-sort-' + k); if (!btn) return;
    var active = proxySort.key === k;
    var arrow = btn.querySelector('.sort-arrow');
    if (arrow) arrow.textContent = active ? (proxySort.dir === 1 ? '▲' : '▼') : '⇅';
    btn.classList.toggle('sort-btn-active', active);
  });
}
function sortByRank<T>(rows: T[], rankFn: (r: T) => number | null, dir: number): void {
  rows.sort(function (a, b) {
    var ra = rankFn(a), rb = rankFn(b);
    if (ra == null && rb == null) return 0;
    if (ra == null) return 1;
    if (rb == null) return -1;
    return (ra - rb) * dir;
  });
}

var proxyExplorerGen = 0;
export async function renderProxyExplorer(force?: boolean): Promise<void> {
  var body = document.getElementById('proxy-explorer-body'); if (!body) return;
  if (!watchlist.length) { body.innerHTML = '<div class="track-empty">Watchlist is empty.</div>'; return; }
  body.innerHTML = '<div class="track-empty text-pulse">Loading proxy resolutions…</div>';

  await pillHydrationDone;
  if (!watchlist.length) return;

  var myGen = ++proxyExplorerGen;
  var priority = cardWindow();
  var rest = overflowTickers();
  var resultsByTicker: Record<string, any> = {};

  async function buildRow(t: string): Promise<any> {
    var td = await fetchTickerData(t, force);
    var rule: any = td && td.proxyRule;
    var tickerPct = td && td.metrics ? td.metrics.pct : null;
    var liveSymbols = rule && rule.proxy ? (rule.proxy.symbols || []).filter((s: string) => market && market[s.toLowerCase()] && typeof market[s.toLowerCase()].pct === 'number') : [];
    var coherence = null;
    if (rule && rule.proxy && typeof tickerPct === 'number' && liveSymbols.length) {
      var proxyPcts = liveSymbols.map((s: string) => market[s.toLowerCase()].pct);
      var avgProxyPct = proxyPcts.reduce((a: number, b: number) => a + b, 0) / proxyPcts.length;
      coherence = classifyCoherence(tickerPct, avgProxyPct);
    }
    return { ticker: t, rule: rule, tickerPct: tickerPct, tier: rule ? rule.tier || 'primary' : null, liveSymbols: liveSymbols, coherence: coherence };
  }

  function paint(): void {
    if (myGen !== proxyExplorerGen) return;
    var rows = watchlist.filter((t) => resultsByTicker[t]).map((t) => resultsByTicker[t]);
    if (proxySort.key === 'level') sortByRank(rows, (r) => r.tier != null ? TIER_RANK[r.tier] : null, proxySort.dir);
    else if (proxySort.key === 'coherence') sortByRank(rows, (r) => r.coherence ? COHERENCE_RANK[r.coherence.label] : null, proxySort.dir);

    var tierColor: Record<string, string> = { primary: 'var(--green)', candidate: 'var(--purple)', secondary: 'var(--amber)', 'fundamentals-confirmed': 'var(--blue)', 'fundamentals-speculative': 'var(--red)' };
    body!.innerHTML = rows.map((r) => {
      if (!r.rule || !r.rule.proxy) return `<div class="proxy-item"><div class="proxy-item-head"><span class="proxy-ticker">${tickerLink(r.ticker)}</span><span class="analyst-val" style="color:var(--ink-dim)">unavailable</span></div></div>`;
      var tier = r.tier || 'primary';
      var tc = tierColor[tier] || 'var(--ink-dim)';
      var verifyLinks = [tickerLink(r.ticker)].concat((r.rule.proxy.symbols || []).map(tickerLink)).join(' &middot; ');

      var coherenceHtml;
      if (!r.coherence) {
        coherenceHtml = '<div class="proxy-coherence"><span class="analyst-lbl">LIVE COHERENCE</span><span class="analyst-val" style="color:var(--ink-dim)">no live feed for this proxy</span></div>';
      } else {
        var chips = r.liveSymbols.map((s: string) => { var p = market[s.toLowerCase()].pct; return `<span class="proxy-live-chip">${tickerLink(s)} <b style="color:${pctColor(p)}">${fmtPct(p)}</b></span>`; }).join('');
        coherenceHtml = '<div class="proxy-coherence">'
          + `<div class="analyst-row" style="padding:0"><span class="analyst-lbl">LIVE COHERENCE</span><span class="proxy-tier-badge" style="color:${r.coherence.color};border-color:${r.coherence.color}55;background:${r.coherence.color}11">${r.coherence.label}</span></div>`
          + `<div class="proxy-live-row"><span class="proxy-live-chip">${tickerLink(r.ticker)} <b style="color:${pctColor(r.tickerPct)}">${fmtPct(r.tickerPct)}</b></span>${chips}</div>`
          + '</div>';
      }

      return `<div class="proxy-item"><div class="proxy-item-head"><span class="proxy-ticker">${tickerLink(r.ticker)}</span>`
        + `<span class="proxy-tier-badge" style="color:${tc};border-color:${tc}55;background:${tc}11">${tier.toUpperCase().replace(/-/g, ' ')}</span></div>`
        + `<div class="proxy-detail">${r.rule.proxy.name}</div>`
        + `<div class="proxy-detail" style="color:var(--ink-dim)">${r.rule.category || ''}${r.rule.dynamicallyResolved ? ' · dynamically resolved (quarterly recompute)' : ' · fixed sector proxy'}</div>`
        + (r.rule.proxy.rationale ? `<div class="proxy-detail">${r.rule.proxy.rationale}</div>` : '')
        + `<div class="proxy-verify-row"><span class="analyst-lbl">VERIFY</span>${verifyLinks}</div>`
        + coherenceHtml
        + '</div>';
    }).join('')
      + (rest.length && rows.length < watchlist.length ? `<div class="track-empty text-pulse">Loading ${watchlist.length - rows.length} more…</div>` : '')
      + '<div class="proxy-shark-tease"><a href="../shark/coming-soon.html">&#9889; SHARK &mdash; real-time Alpaca data &amp; deeper proxy analytics &rarr;</a></div>';
  }

  await Promise.all(priority.map(async (t) => { resultsByTicker[t] = await buildRow(t); }));
  paint();
  rest.forEach((t) => { buildRow(t).then((row) => { resultsByTicker[t] = row; paint(); }); });
}
export function refreshProxyExplorer(): void { renderProxyExplorer(true); }

// "ACCURACY BY TRIGGER"/"ACCURACY BY TICKER" (renderGateAttribution/
// renderTickerAccuracy) removed in the Verdict Record merge (Sep 2026) --
// both re-sliced the same tv_accuracy_log data the pooled Scorecard
// stats above them (and each other) already covered. classifyTrigger()
// itself is untouched -- Analyst View still uses it -- this only drops
// the two aggregate breakdown views that read from getAccuracyLog().

// ── PROPOSAL 7 — Verdict Accuracy Scorecard (Aug 26, 2026) ──────────
// Real, server-graded accuracy (verdict_log, graded automatically ~3
// trading days after each verdict) -- distinct from "Your Log" below,
// rendered into #track-body (shared/track-record.ts) right underneath
// this function's own output in the same merged Verdict Record card
// (Sep 2026), which is the user's own manually-logged ✓/✗ record. Gated
// server-side
// on credits.TIERS.pro.scorecard (Pro-first rollout, per direct
// instruction) -- the endpoint itself returns 403 on any tier that
// doesn't have the flag yet, so this card degrades to a plain message
// rather than assuming access.
async function renderScorecardCard(): Promise<void> {
  var el = document.getElementById('scorecard-body'); if (!el) return;
  el.innerHTML = '<div class="track-empty text-pulse">Loading...</div>';
  try {
    var res = await fetch(addSecret(API_URL + '/scorecard'), { headers: authH() });
    if (res.status === 403) { el.innerHTML = '<div class="track-empty">Scorecard not available on this tier yet.</div>'; return; }
    var data = await res.json();
    if (data.insufficientData) {
      el.innerHTML = '<div class="track-empty">Accumulating — ' + (data.gradedCount || 0) + '/20 graded UP/DOWN verdicts so far. Check back once more verdicts have been scored.</div>';
      return;
    }
    // Rebuilt Sep 30, 2026 (Mr. T's call): Day trade and Long accuracy
    // replace directional accuracy + avg return. Every number on this card
    // is pooled across all users, so the tiles, rows and top tickers all
    // describe the same set of calls.
    var pctColor = (p: number) => p >= 65 ? 'var(--green)' : p >= 50 ? 'var(--amber)' : 'var(--red)';
    // Pro-only proof line (Sep 30, 2026): the tile's margin of error and how it
    // compares to calling UP every time on the same calls. "Beats" only when
    // the gap is bigger than the margin -- otherwise it's not proven yet.
    var proofHTML = (w: any, pf: any) => {
      if (!pf) return '';
      var out = '<div class="sc-tile-proof">&plusmn;' + pf.margin + ' pts</div>';
      // LONG (Nov 1, 2026): compared to a random pick under the same 5+14
      // rules (randomPct); DAY keeps the always-UP comparison.
      var base = pf.randomPct != null ? pf.randomPct : pf.alwaysUpPct;
      if (base == null) return out;
      var gap = w.pct - base;
      var verdict = gap > pf.margin ? ['beats it', 'var(--green)']
        : gap < -pf.margin ? ['trails it', 'var(--red)'] : ['not proven yet', 'var(--amber)'];
      return out + '<div class="sc-tile-proof">' + (pf.randomPct != null ? 'Random pick ' : 'Always-UP ') + base + '% &middot; <span style="color:' + verdict[1] + '">' + verdict[0] + '</span></div>';
    };
    var tile = (label: string, w: any, pf: any) => '<div class="sc-tile"><div class="sc-tile-lbl">' + label + '</div>'
      + (w && w.pct != null
        ? '<div class="sc-tile-val" style="color:' + pctColor(w.pct) + '">' + w.pct + '%</div><div class="sc-tile-sub">' + w.gradedCount + ' graded</div>' + proofHTML(w, pf)
        : '<div class="sc-tile-val" style="font-size:12px;color:var(--ink-dim)">' + (w ? w.gradedCount : 0) + '/20 graded</div>')
      + '</div>';
    var proof = data.proof || {};
    var html = '<div class="sc-head-row"><div class="track-log-title" style="margin:0">VERDICT ACCURACY</div><span class="sc-pooled-badge">Pooled &middot; all users</span></div>'
      + '<div class="sc-tile-grid">' + tile('DAY calls', data.day, proof.day) + tile('LONG calls (5 + 14 days)', data.long, proof.long) + '</div>';
    // Oct 27, 2026: the Day tile grades the DAY call itself (Pro, from the
    // morning bars), not the LONG call checked at the day's close. That old
    // number stays as its own line so nothing is lost.
    var lac = data.longAtClose;
    if (lac && lac.pct != null) html += '<div class="sc-tile-proof" style="margin-top:6px">LONG calls checked at that day&rsquo;s close: <span style="color:' + pctColor(lac.pct) + '">' + lac.pct + '%</span> (' + lac.gradedCount + ' graded)</div>';
    var dvl = data.dayVsLong;
    if (dvl && dvl.calls) html += '<div class="sc-tile-proof">DAY differed from LONG on ' + dvl.differed + ' of ' + dvl.calls + ' graded DAY calls.</div>';
    var cell = (w: any) => w && w.pct != null
      ? '<span class="sc-split-val" style="color:' + pctColor(w.pct) + '">' + w.pct + '%</span>'
      : '<span class="sc-split-val" style="color:var(--ink-dim)">—</span>';
    var b = data.breakdown || {};
    var splitRow = (label: string, r: any) => '<div class="sc-split"><span class="trigger-lbl">' + label + '</span>' + cell(r && r.day) + cell(r && r.long) + '</div>';
    html += '<div class="sc-split sc-split-head"><span></span><span>DAY</span><span>LONG</span></div>'
      + splitRow('UP calls', b.up) + splitRow('DOWN calls', b.down) + splitRow('FLAT calls', b.flat);
    if (data.topTickers && data.topTickers.length) {
      var topRows = data.topTickers.map((t: any) =>
        '<div class="trigger-row"><span class="trigger-lbl"><a class="ticker-a" href="' + tickerHref(t.ticker) + '" target="_blank">' + t.ticker + '</a></span><span class="trigger-val" style="color:' + pctColor(t.pct) + '">' + t.pct + '%</span><span class="trigger-sub">' + t.gradedCount + '</span></div>'
      ).join('');
      html += '<div class="track-log-title" style="margin-top:12px">TOP TICKERS (POOLED)</div>' + topRows;
    }
    el.innerHTML = html;
  } catch (e) {
    el.innerHTML = '<div class="track-empty">Scorecard unavailable right now.</div>';
  }
}

// ── PROPOSAL 5 — Agitator Gauge (Aug 26, 2026) ──────────────────────
// Standalone discovery/validation tool -- deliberately NOT wired into
// tickerHref()/the Rolodex card stack. Free (no credit cost, matches
// /ticker/:symbol), gated Pro-first via credits.TIERS.pro.agitator same
// as Scorecard. A single "Ticker or company name" input auto-resolves
// through the same searchSymbolByName() lookup Import already uses; the
// optional headline box lets a specific rumor/story override whatever
// the server would otherwise pull as the ticker's own latest headline.
// Reworked Aug 27, 2026 (direct feedback, same day as the redesign):
// plain-English 1-2 word labels instead of market jargon ("Positioning
// (fresh vs priced-in)" -> "Freshness", "Cross-Asset Exposure" ->
// "Ripple Effect", "Liquidity Sensitivity" -> "Swing Risk", "Options/IV
// Environment" -> "Expected Move") -- "Positioning" and "Exposure" were
// flagged specifically as terms that mean wildly different things
// depending on context, so both were renamed to something that only
// means one thing. Each row now carries its own (?) button (reusing the
// same rolodex.initHelpBalloons() mechanism the card headers already
// use -- it's a document-wide delegated listener on any [data-help], not
// scoped to card headers, so no new plumbing was needed) for anyone who
// wants the deeper definition without cluttering the row itself.
// Reworked again same day: the 0-10 number itself was still "a number
// next to each rating" -- direct follow-up asked for a visual gauge
// instead (three colored bands + a pointer showing where the value
// falls), not a smaller number. factorGaugeHTML() below builds that;
// this function no longer prints any digit for a real value at all. The
// real 0-100 value still drives both the pointer's position and which
// band it's rendered against -- there's no separate rounding step to
// ever disagree with the color coding.
function factorGaugeHTML(val: number): string {
  var pct = Math.max(0, Math.min(100, val));
  var label = val >= 66 ? 'High' : val >= 34 ? 'Medium' : 'Low';
  return '<div class="factor-gauge" role="img" aria-label="' + label + '">'
    + '<div class="factor-gauge-bar"><span class="fg-seg fg-green"></span><span class="fg-seg fg-amber"></span><span class="fg-seg fg-red"></span></div>'
    + '<div class="factor-gauge-arrow" style="left:' + pct + '%"></div>'
    + '</div>';
}
function agitatorFactorRow(label: string, helpKey: string, val: number | null): string {
  var helpBtn = '<button type="button" class="help-btn" data-help="' + helpKey + '" aria-label="What is this?">?</button>';
  var lblHTML = '<span class="trigger-lbl-wrap"><span class="trigger-lbl">' + label + '</span>' + helpBtn + '</span>';
  if (val == null) return '<div class="trigger-row">' + lblHTML + '<span class="trigger-sub">n/a</span></div>';
  return '<div class="trigger-row">' + lblHTML + factorGaugeHTML(val) + '</div>';
}
// A "+" that adds an already-resolved, real ticker (the Agitator's own
// primary result or one of its related companies -- both always carry a
// live quote by the time they're rendered) straight to the watchlist,
// skipping addTickers()'s text-parsing/lookup path entirely. Already-
// present tickers render as a disabled checkmark rather than a dead
// "+" so it's clear at a glance which ones are already on the list.
function addTickerBtnHTML(symbol: string): string {
  var already = watchlist.includes(symbol);
  return '<button type="button" class="compact-plus-btn" data-add-ticker="' + symbol + '"'
    + (already ? ' disabled title="Already on your watchlist">✓' : ' title="Add ' + symbol + ' to watchlist">+')
    + '</button>';
}
function wireAgitatorAddButtons(scope: HTMLElement): void {
  scope.querySelectorAll<HTMLButtonElement>('[data-add-ticker]').forEach(function (b) {
    b.addEventListener('click', function () {
      var sym = b.dataset.addTicker as string;
      addKnownTicker(sym);
      if (watchlist.includes(sym)) {
        b.disabled = true; b.textContent = '✓'; b.setAttribute('aria-label', 'Already on your watchlist');
      }
    });
  });
}
// A related company now renders as the exact same row this same file's
// own Watchlist-overflow list already uses (ticker/price/%chg + a real
// news headline, linked the same way, via the same wrapHeadlineLinks/
// autoLinkGlossaryTerms/highlightContextMatches chain as
// renderOverflowList()'s own row builder) -- direct instruction: "do the
// recommendations exactly like they are in the overflow watchlist in
// Pro, with news links all the same," after an earlier from-scratch chip
// redesign read as confusing. No swipe-to-delete here (nothing to
// delete, only to add) -- the "+" instead calls addKnownTicker() via
// wireAgitatorAddButtons() below.
function relatedRowHTML(c: { symbol: string; price: string | null; change: string | null; direction: string; news?: { headline: string; url: string | null; ageHours: number } | null }): string {
  var t = c.symbol;
  var color = c.direction === 'green' ? 'var(--green)' : c.direction === 'red' ? 'var(--red)' : 'var(--amber)';
  var hasNews = !!(c.news && c.news.ageHours <= 300);
  var ctxEl = document.getElementById('context-input') as HTMLTextAreaElement | null;
  var ctxVal = ctxEl ? ctxEl.value : '';
  return '<div class="compact-row-wrap" data-ticker="' + t + '">'
    + '<div class="compact-row">'
    + '<div class="compact-row-main">'
    + '<div class="compact-row-top"><span class="compact-ticker" style="color:' + color + '"><a class="ticker-a" href="' + tickerHref(t) + '" target="_blank">' + t + '</a></span>'
    + '<span class="compact-price" style="color:' + color + '">' + (c.price ? '$' + c.price : '&mdash;') + '</span>'
    + '<span class="compact-pct" style="color:' + color + '">' + (c.change || '&mdash;') + '</span></div>'
    + '<div class="compact-news"' + (hasNews ? '' : ' style="display:none"') + '>' + (hasNews ? wrapHeadlineLinks(t, autoLinkGlossaryTerms(highlightContextMatches(c.news!.headline, ctxVal))) : '') + '</div>'
    + '</div>'
    + addTickerBtnHTML(t)
    + '</div></div>';
}
// Fix 5 (Notion "Proposal 5 — Amendment," Sep 1 2026): a validated Path B
// company -- real symbol/name from AI extraction re-checked through the
// same exact-match gate a typed query goes through, with a real measured
// price reaction since the article's own publish time (Alpaca), not a
// live quote/news pairing the way relatedRowHTML's Path A comps are.
// Shown above the cited story when nothing recent is about the typed topic.
function offTopicNoteHTML(offTopic: boolean | undefined): string {
  return offTopic ? '<div class="agitator-offtopic" style="margin-top:8px;font-size:11px;color:var(--amber)">No recent news on this topic, closest story shown.</div>' : '';
}
function topicalCompanyRowHTML(c: { symbol: string; name: string; reactionPct: number | null }): string {
  var color = c.reactionPct == null ? 'var(--ink-dim)' : c.reactionPct > 0 ? 'var(--green)' : c.reactionPct < 0 ? 'var(--red)' : 'var(--amber)';
  var pctLabel = c.reactionPct == null ? 'no data' : (c.reactionPct > 0 ? '+' : '') + c.reactionPct.toFixed(2) + '% since publish';
  return '<div class="compact-row-wrap" data-ticker="' + c.symbol + '">'
    + '<div class="compact-row"><div class="compact-row-main">'
    + '<div class="compact-row-top"><span class="compact-ticker" style="color:' + color + '"><a class="ticker-a" href="' + tickerHref(c.symbol) + '" target="_blank">' + c.symbol + '</a></span>'
    + '<span class="compact-pct" style="color:' + color + '">' + pctLabel + '</span></div>'
    + '</div>'
    + addTickerBtnHTML(c.symbol)
    + '</div></div>';
}
async function runAgitatorCheck(): Promise<void> {
  vibrateTap(); // covers the CHECK button tap, Enter, and the "Did you mean... Yes" re-run alike
  var qEl = document.getElementById('agitator-query') as HTMLInputElement;
  var btn = document.getElementById('agitatorCheckBtn') as HTMLButtonElement;
  var out = document.getElementById('agitator-body'); if (!out) return;
  var q = qEl.value.trim();
  if (!q) { out.innerHTML = '<div class="track-empty">Type a ticker, company name, or paste a headline first.</div>'; return; }

  btn.disabled = true; btn.classList.add('btn-running'); btn.textContent = 'CHECKING…';
  out.innerHTML = '<div class="track-empty text-pulse">Loading...</div>';
  try {
    // Fix 1 (Notion "Proposal 5 — Amendment," Sep 1 2026): the known-ticker
    // shortcut is a backend optimization for every tier, including
    // anonymous Free -- send the local watchlist along so the server can
    // check it without a Finnhub round trip.
    var url = API_URL + '/agitator?q=' + encodeURIComponent(q) + '&watchlist=' + encodeURIComponent(watchlist.join(','));
    var res = await fetch(addSecret(url), { headers: authH() });
    if (res.status === 403) { out.innerHTML = '<div class="track-empty">Agitator Gauge not available on this tier yet.</div>'; return; }
    if (res.status === 429) { out.innerHTML = '<div class="track-empty">Too many checks this hour — try again later.</div>'; return; }
    var data = await res.json();
    // Commodity/currency spot codes (xau/xag) are their own distinct
    // result -- checked before the resolved/topical branches below, since
    // a commodity response also carries resolved:false but needs a
    // completely different render (a live spot price, not a company: no
    // gauge score, no comps, no Gate data, none of which apply to a metal).
    if (data.commodity) {
      var cm = data.commodity;
      // Real ticker symbol link (proxyTicker, e.g. GLD/SLV) added after a
      // live report that xau/xag showed no ticker link at all and, once
      // the forex spot-price fetch failed server-side, fell through to an
      // unrelated topical-news article instead. Both halves are now
      // independently optional -- render whichever the server actually
      // got, and only show the unavailable message if neither came back.
      var spotHTML = (typeof cm.price === 'number')
        ? '<div class="headline" style="margin-top:8px">' + cm.name + ' (' + cm.code + ') — <a href="' + cm.url + '" target="_blank">$' + cm.price.toFixed(2) + ' / ' + cm.unit + '</a></div>'
        : '';
      var proxyHTML = (cm.proxyPrice != null)
        ? '<div class="headline" style="margin-top:' + (spotHTML ? '4px' : '8px') + '">Tradable proxy: <a href="' + tickerHref(cm.proxyTicker) + '" target="_blank">' + cm.proxyTicker + '</a> $' + cm.proxyPrice + (cm.proxyChange ? ' (' + cm.proxyChange + ')' : '') + '</div>'
        : '';
      if (!spotHTML && !proxyHTML) {
        out.innerHTML = '<div class="track-empty">Live price for ' + cm.name + ' is unavailable right now.</div>';
        return;
      }
      // Mandatory rule (CLAUDE.md, Sep 5 2026): every Agitator query,
      // commodities included, gets a real news article + 2-3
      // recommendations, AND the same signal breakdown as every other
      // unresolved query -- reuses the exact gauge/factors/related shape
      // Path B (topical, below) already renders, so a commodity query
      // isn't a lesser version of an unresolved-query result, just a
      // different one with a spot price prepended.
      var cmComp = cm.composite;
      var cmGaugeColor = !cmComp ? 'var(--ink-dim)' : cmComp.level === 'HIGH' ? 'var(--red)' : cmComp.level === 'MEDIUM' ? 'var(--amber)' : 'var(--green)';
      var cmGaugeHTML = '<div class="trigger-row" style="margin-top:8px"><span class="trigger-lbl-wrap"><span class="trigger-lbl"><a href="' + tickerHref(cm.proxyTicker) + '" target="_blank">' + cm.proxyTicker + '</a></span></span>'
        + '<span class="trigger-val-wrap"><span class="trigger-val" style="color:' + cmGaugeColor + '">' + (cmComp ? cmComp.level : 'N/A') + '</span>'
        + '<button type="button" class="help-btn" data-help="agitator-score" aria-label="What is this?">?</button></span>'
        + '<span class="trigger-sub">' + (cmComp ? Math.round(cmComp.score / 10) + '/10' : 'no data') + '</span></div>';
      var cmf = cm.factors;
      var cmFactorsHTML = cmf
        ? '<div class="track-log-title" style="margin-top:10px">SIGNALS</div>'
          + agitatorFactorRow('Surprise', 'agitator-surprise', cmf.surprise ?? null)
          + agitatorFactorRow('Uncertainty', 'agitator-uncertainty', cmf.uncertainty ?? null)
          + agitatorFactorRow('Freshness', 'agitator-freshness', cmf.freshness ?? null)
          + agitatorFactorRow('Ripple Effect', 'agitator-ripple', cmf.rippleEffect ?? null)
          + agitatorFactorRow('Swing Risk', 'agitator-swing', cmf.swingRisk ?? null)
          + agitatorFactorRow('Expected Move', 'agitator-expected-move', cmf.expectedMove ?? null)
        : '';
      var cmNewsHTML = offTopicNoteHTML(cm.news && cm.news.offTopic) + '<div class="headline" style="margin-top:8px">' + (cm.news
        ? (cm.news.url ? '<a href="' + cm.news.url + '" target="_blank">' + cm.news.headline + '</a>' : cm.news.headline)
        : '<span style="opacity:.6">No recent related news found.</span>') + '</div>';
      var cmRelatedHTML = '<div class="track-log-title" style="margin-top:10px">RELATED</div>'
        + ((cm.related && cm.related.length)
            ? '<div class="compact-list">' + cm.related.map(relatedRowHTML).join('') + '</div>'
            : '<div class="track-empty">No related companies found.</div>');
      out.innerHTML = '<div class="track-log-title">SPOT PRICE</div>' + spotHTML + proxyHTML
        + '<div class="track-empty" style="margin-top:6px">' + (spotHTML ? 'Live commodity spot price.' : cm.name + ' spot price unavailable — showing its tradable proxy instead.') + '</div>'
        + cmGaugeHTML + cmNewsHTML + cmFactorsHTML + cmRelatedHTML;
      vibrateResult();
      wireAgitatorAddButtons(out);
      rolodex.snapCardUnderDock(document.getElementById('card-agitator') as HTMLElement);
      return;
    }
    if (!data.resolved) {
      // Fix 1: a 'partial' match (e.g. "Summit" vs "Summit Therapeutics")
      // is never auto-accepted -- surfaced as a one-tap "Did you mean"
      // confirm instead. Fix 5: Path B (below) always computes and ships
      // alongside it, so there's something real to look at either way,
      // whether or not the suggestion gets tapped.
      var suggestionHTML = '';
      if (data.suggestion) {
        suggestionHTML = '<div class="track-empty" id="agitatorSuggestBanner" style="margin-bottom:8px">Did you mean <strong>' + data.suggestion.company + '</strong> (' + data.suggestion.ticker + ')? '
          + '<button type="button" class="btn-compact" id="agitatorSuggestYes" data-ticker="' + data.suggestion.ticker + '">Yes</button> '
          + '<button type="button" class="btn-compact" id="agitatorSuggestNo">Cancel</button></div>';
      }
      // Fix 5 (Sep 1 2026): every check shows a real score either way --
      // Path B computes the same-style gauge off event-level signals that
      // don't depend on a single company, not just dashes+text. "---"
      // stands in for the ticker slot; the sentiment word/dot reuse the
      // same BULLISH/BEARISH/NEUTRAL-as-color language as everywhere else
      // in this app, and the one-sentence summary links straight to the
      // real article it was distilled from -- never a bare claim.
      var topical = data.topical;
      var topicalHTML = '';
      if (topical) {
        var sentColor = topical.sentiment === 'BULLISH' ? 'var(--green)' : topical.sentiment === 'BEARISH' ? 'var(--red)' : 'var(--amber)';
        var tComp = topical.composite;
        var tGaugeColor = !tComp ? 'var(--ink-dim)' : tComp.level === 'HIGH' ? 'var(--red)' : tComp.level === 'MEDIUM' ? 'var(--amber)' : 'var(--green)';
        // Same fix as the commodity gauge above: "---" only stands in when
        // there's genuinely no tradable correlation at all -- a validated
        // real company from topical.companies is what's actually being
        // scored, so show it.
        var tPrimary = (topical.companies && topical.companies.length) ? topical.companies[0] : null;
        var tTickerLabel = tPrimary ? '<a href="' + tickerHref(tPrimary.symbol) + '" target="_blank">' + tPrimary.symbol + '</a>' : '---';
        var tGaugeHTML = '<div class="trigger-row"><span class="trigger-lbl-wrap"><span style="width:8px;height:8px;border-radius:50%;flex:none;display:inline-block;background:' + sentColor + '"></span><span class="trigger-lbl">' + tTickerLabel + '</span></span>'
          + '<span class="trigger-val-wrap"><span class="trigger-val" style="color:' + tGaugeColor + '">' + (tComp ? tComp.level : 'N/A') + '</span>'
          + '<button type="button" class="help-btn" data-help="agitator-score" aria-label="What is this?">?</button></span>'
          + '<span class="trigger-sub">' + topical.sentiment + (tComp ? ' · ' + Math.round(tComp.score / 10) + '/10' : '') + '</span></div>';
        var tHeadlineHTML = offTopicNoteHTML(topical.offTopic) + '<div class="headline" style="margin-top:8px"><a href="' + topical.url + '" target="_blank">' + topical.summary + '</a></div>';
        var tf = topical.factors;
        var tFactorsHTML = tf
          ? '<div class="track-log-title" style="margin-top:10px">SIGNALS</div>'
            + agitatorFactorRow('Surprise', 'agitator-surprise', tf.surprise ?? null)
            + agitatorFactorRow('Uncertainty', 'agitator-uncertainty', tf.uncertainty ?? null)
            + agitatorFactorRow('Freshness', 'agitator-freshness', tf.freshness ?? null)
            + agitatorFactorRow('Ripple Effect', 'agitator-ripple', tf.rippleEffect ?? null)
            + agitatorFactorRow('Swing Risk', 'agitator-swing', tf.swingRisk ?? null)
            + agitatorFactorRow('Expected Move', 'agitator-expected-move', tf.expectedMove ?? null)
          : '';
        // Same consistency fix as Path A's compsHTML below -- always show
        // the RELATED row, real content or an explicit "none found" line.
        var tCompaniesHTML = '<div class="track-log-title" style="margin-top:10px">RELATED</div>'
          + ((topical.companies && topical.companies.length)
              ? '<div class="compact-list">' + topical.companies.map(topicalCompanyRowHTML).join('') + '</div>'
              : '<div class="track-empty">No related companies found.</div>');
        topicalHTML = tGaugeHTML + tHeadlineHTML + tFactorsHTML + tCompaniesHTML;
      } else {
        topicalHTML = '<div class="track-empty">Couldn’t find a company for "' + q + '".</div>';
      }
      out.innerHTML = suggestionHTML + topicalHTML;
      vibrateResult();
      var yesBtn = document.getElementById('agitatorSuggestYes');
      if (yesBtn) yesBtn.addEventListener('click', function () {
        qEl.value = (yesBtn as HTMLElement).dataset.ticker || '';
        runAgitatorCheck();
      });
      var noBtn = document.getElementById('agitatorSuggestNo');
      if (noBtn) noBtn.addEventListener('click', function () {
        var banner = document.getElementById('agitatorSuggestBanner');
        if (banner) banner.remove();
      });
      wireAgitatorAddButtons(out);
      return;
    }

    var comp = data.composite;
    var gaugeColor = !comp ? 'var(--ink-dim)' : comp.level === 'HIGH' ? 'var(--red)' : comp.level === 'MEDIUM' ? 'var(--amber)' : 'var(--green)';
    // The ticker's own real, live price move -- so a claimed rally/catalyst
    // can be checked directly against actual trading, not just an abstract
    // AI-scored signal reading (direct feedback: "it never pointed to the
    // rally today"). Sits next to the ticker symbol itself.
    var tq = data.tickerQuote;
    var tqColor = !tq ? '' : tq.direction === 'green' ? 'var(--green)' : tq.direction === 'red' ? 'var(--red)' : 'var(--amber)';
    var tqHTML = tq ? '<span class="tq-price">$' + tq.price + '</span><span class="tq-chg" style="color:' + tqColor + '">' + tq.change + '</span>' : '';
    // (?) moved off the ticker and onto the rating itself -- direct
    // feedback: "the (?) next to the ticker needs to move next to the
    // rating."
    var gaugeHTML = '<div class="trigger-row"><span class="trigger-lbl-wrap"><span class="trigger-lbl"><a href="' + tickerHref(data.symbol) + '" target="_blank">' + data.symbol + '</a></span>' + tqHTML + addTickerBtnHTML(data.symbol) + '</span>'
      + '<span class="trigger-val-wrap"><span class="trigger-val" style="color:' + gaugeColor + '">' + (comp ? comp.level : 'N/A') + '</span>'
      + '<button type="button" class="help-btn" data-help="agitator-score" aria-label="What is this?">?</button></span>'
      + '<span class="trigger-sub">' + (comp ? Math.round(comp.score / 10) + '/10 avg. of 6 signals' : 'no data') + '</span></div>';

    // data.factors is only present for "full" tiers (server-side isFull
    // gate, Aug 26 2026 Phase 0 fix) -- a simple-gauge tier gets the
    // composite level/score above with no breakdown at all, by design.
    // Past Reactions (Fix 4, Sep 1 2026) reads the real value now instead
    // of a permanently hardcoded "not tracked yet" -- a real oversight in
    // the same pass that activated it server-side; agitatorFactorRow's own
    // null-check already renders "n/a" when a ticker has too little graded
    // history.
    var f = data.factors;
    var factorsHTML = f
      ? '<div class="track-log-title" style="margin-top:10px">SIGNALS</div>'
        + agitatorFactorRow('Surprise', 'agitator-surprise', f.surprise)
        + agitatorFactorRow('Uncertainty', 'agitator-uncertainty', f.uncertainty)
        + agitatorFactorRow('Freshness', 'agitator-freshness', f.positioning)
        + agitatorFactorRow('Ripple Effect', 'agitator-ripple', f.crossAsset)
        + agitatorFactorRow('Swing Risk', 'agitator-swing', f.liquidity)
        + agitatorFactorRow('Expected Move', 'agitator-expected-move', f.ivEnvironment)
        + agitatorFactorRow('Past Reactions', 'agitator-past', f.historicalReaction)
      : '';

    // Direct feedback (Sep 1 2026): a section that sometimes appears and
    // sometimes silently vanishes reads as broken, not as "no data this
    // time." Both the headline and RELATED now always render a row --
    // real content when there is any, an explicit "none found" line when
    // there isn't -- so the card's shape never changes between checks.
    var headlineHTML = '<div class="headline" style="margin-top:8px">' + (data.headlineUsed
      ? (data.headlineUsedUrl
          ? '<a href="' + data.headlineUsedUrl + '" target="_blank">' + data.headlineUsed + '</a>'
          : data.headlineUsed)
      : '<span style="opacity:.6">No recent related news found.</span>') + '</div>';

    var compsHTML = '<div class="track-log-title" style="margin-top:10px">RELATED</div>'
      + ((data.comps && data.comps.length)
          ? '<div class="compact-list">' + data.comps.map(relatedRowHTML).join('') + '</div>'
          : '<div class="track-empty">No related companies found.</div>');

    out.innerHTML = gaugeHTML + headlineHTML + factorsHTML + compsHTML;
    vibrateResult();
    wireAgitatorAddButtons(out);
    rolodex.snapCardUnderDock(document.getElementById('card-agitator') as HTMLElement);
  } catch (e) {
    out.innerHTML = '<div class="track-empty">Agitator Gauge unavailable right now.</div>';
  } finally {
    btn.disabled = false; btn.classList.remove('btn-running'); btn.textContent = 'Check Aggression';
  }
}

// ── PRO — Sector Heat Map ───────────────────────────────────────────
var HEATMAP_SECTORS: [string, string][] = [['spy', 'SPY'], ['qqq', 'QQQ'], ['iwm', 'IWM'], ['xbi', 'XBI'], ['soxx', 'SOXX'], ['tsm', 'TSM'], ['msft', 'MSFT'], ['btc', 'BTC'], ['gld', 'GLD'], ['uso', 'USO']];
var HEATMAP_MAX_PCT = 3;
function heatTileHtml(label: string, pct: number | null, ticker?: string): string {
  var tagAttr = ticker ? ` data-ticker="${ticker}"` : '';
  if (typeof pct !== 'number') return `<div class="heat-tile heat-tile-empty"${tagAttr}><span class="heat-tile-lbl"><a class="ticker-a" href="${tickerHref(label)}" target="_blank">${label}</a></span><span class="heat-tile-val">?</span></div>`;
  var intensity = Math.min(Math.abs(pct) / HEATMAP_MAX_PCT, 1);
  var rgb = pct >= 0 ? '0,230,118' : pct < 0 ? '255,59,92' : '96,125,139';
  var bg = `rgba(${rgb},${(0.08 + intensity * 0.32).toFixed(2)})`;
  var border = `rgba(${rgb},${(0.25 + intensity * 0.5).toFixed(2)})`;
  return `<div class="heat-tile" style="background:${bg};border-color:${border}"${tagAttr}><span class="heat-tile-lbl"><a class="ticker-a" href="${tickerHref(label)}" target="_blank">${label}</a></span><span class="heat-tile-val">${fmtPct(pct)}</span></div>`;
}
var heatMapGen = 0;
export async function renderHeatMap(force?: boolean): Promise<void> {
  var sectorEl = document.getElementById('heatmap-sectors');
  var wlEl = document.getElementById('heatmap-watchlist');
  if (!sectorEl || !wlEl) return;
  sectorEl.innerHTML = HEATMAP_SECTORS.map(([key, label]) => { var d = market && market[key]; return heatTileHtml(label, d && typeof d.pct === 'number' ? d.pct : null); }).join('');
  if (!watchlist.length) { wlEl.innerHTML = '<div class="track-empty">Watchlist is empty.</div>'; return; }

  var myGen = ++heatMapGen;
  wlEl.innerHTML = watchlist.map((t) => heatTileHtml(t, null, t)).join('');

  function paintTile(t: string, pct: number | null): void {
    if (myGen !== heatMapGen) return;
    var el = wlEl!.querySelector(`[data-ticker="${t}"]`);
    if (!el) return;
    el.outerHTML = heatTileHtml(t, pct, t);
  }

  await pillHydrationDone;
  if (myGen !== heatMapGen) return;

  var priority = cardWindow();
  var rest = overflowTickers();
  await Promise.all(priority.map(async (t) => { var td = await fetchTickerData(t, force); paintTile(t, td && td.metrics ? td.metrics.pct : null); }));
  rest.forEach((t) => { fetchTickerData(t, force).then((td) => paintTile(t, td && td.metrics ? td.metrics.pct : null)); });
}
export function refreshHeatMap(): void { renderHeatMap(true); }

// ── PRO — Export watchlist + cards as one CSV ────────────────────────
export async function exportWatchlistCSV(btnEl?: HTMLButtonElement): Promise<void> {
  if (!watchlist.length) return alert('Watchlist is empty — nothing to export.');
  var old: string | null = null;
  if (btnEl) { old = btnEl.textContent; btnEl.textContent = 'EXPORTING…'; btnEl.disabled = true; }
  var rows = await Promise.all(watchlist.map(async function (t, i) {
    var td = await fetchTickerData(t);
    var price = td && td.metrics && td.metrics.price != null ? td.metrics.price : '';
    var pct = td && td.metrics && typeof td.metrics.pct === 'number' ? td.metrics.pct.toFixed(2) : '';
    var iv = td && typeof (td as any).iv === 'number' ? ((td as any).iv * 100).toFixed(1) + '%' : 'N/A';
    return [t, i < CARD_CAP ? 'CARD' : 'WATCHLIST', price, iv, pct];
  }));
  var csvEsc = function (v: any): string { var s = String(v); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  var csv = ([['Ticker', 'List', 'Price', 'IV', 'Change%']] as any[][]).concat(rows)
    .map(function (r) { return r.map(csvEsc).join(','); }).join('\r\n');
  var blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = url; a.download = 'trade-tribunal-watchlist-' + new Date().toISOString().slice(0, 10) + '.csv';
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  URL.revokeObjectURL(url);
  if (btnEl) { btnEl.textContent = old; btnEl.disabled = false; }
}


// ── Market-closed enforcement ──────────────────────────────────────
function enforceMarketState(): void {
  if (isMarketClosed()) {
    const sym = cardWindow()[rolodex.getRoloCurrent()];
    if (sym && tickerState.has(sym)) renderRoloCard(sym);
  }
}

// ── Glossary ────────────────────────────────────────────────────────
interface GlossaryTerm { cat: string; term: string; def: string; ex?: string; }
var GLOSSARY: GlossaryTerm[] = [
  {cat:'CRF FRAMEWORK',term:'CRF (Catalyst Response Framework)',def:'A step-by-step checklist this app runs on a stock before giving you a verdict. If enough of the checklist looks good, that’s a thumbs up; if enough looks bad, that’s a thumbs down.',ex:'Think of it like a pre-flight checklist for a trade — pilots don’t take off until enough boxes are checked.'},
  {cat:'CRF FRAMEWORK',term:'Confidence',def:'How strongly the verdict’s own price action agrees with the trigger driving it. HIGH means both the ticker’s own move and its sector proxy’s move confirm the call. MEDIUM means the trigger is clean but there’s no independent price data to confirm or deny it yet. LOW means real price action is actually moving against the call — and every LOW-confidence verdict always ships a real “LOOK FOR” note explaining what to watch for before acting.',ex:'A DOWN verdict where the stock itself is also selling off hard is HIGH confidence. The same DOWN verdict on a stock that’s actually holding flat or ticking up is LOW — check the LOOK FOR note before acting.'},
  {cat:'CRF FRAMEWORK',term:'Agitator Gauge',def:'A free check you can run on any stock, company name or headline. It rates how much the news could move the stock as LOW, MEDIUM or HIGH, links the article it’s based on, and suggests related companies.',ex:'Paste a rumor about a chip deal and see if it’s a big deal before you add the stock.'},
  {cat:'CRF FRAMEWORK',term:'Credit',def:'What an analysis costs. Every 3 analyses use 1 credit, and an analysis that fails doesn’t cost anything. Free gets 3 credits a week; Starter and Pro get a monthly amount.',ex:'Analyze All on 3 stocks uses 1 credit.'},
  {cat:'CRF FRAMEWORK',term:'Sector Pulse',def:'Two plain sentences in the Gate box about what the market is doing today and which groups are leading or lagging. It explains the mood; the numbers are in the grid above it. Free shows the first few words; Starter and Pro show it all.',ex:'“Risk-on: investors are willing to take chances. Biotech and chip stocks are leading.”'},
  {cat:'CRF FRAMEWORK',term:'Aggression Dial',def:'Sets how actively you plan to trade, from Aggressive to Passive. It can lower the position size a verdict suggests, but never raises it past what the gates earned.',ex:'Aggressive caps a position at Half size, even when the gates allow Full.'},
  {cat:'CRF FRAMEWORK',term:'Day / Long Call',def:'Every Pro verdict comes as two separate calls. LONG is for the next 5 to 14 trading days; its direction comes from a fixed rule, the stock\u2019s 14-day trend plus any SEC filing flag. DAY is for today only: it starts from the AI\u2019s read of today and checks it against the last three 15-minute price bars. If the bars clearly point the other way, the bars lead (QUARTER size). The whole day so far (from the 9:30 ET open) then confirms it: if the day is moving the other way, DAY drops one size. If the stock or its sector is already moving against the DAY direction, DAY says FLAT. Nothing locks the DAY call: tap \u21bb Re-read bars any time before 10:30 AM PT to update it for free. The earnings block applies to LONG, not DAY. After the close, only LONG applies.',ex:'At 7:20 AM PT the AI reads DOWN and the bars agree. At 8:05 the last three bars are green, so a re-read flips DAY to UP for the rest of the morning.'},
  {cat:'CRF FRAMEWORK',term:'Gate 0 — Sector Gate',def:'Checks how the overall stock market is doing today. If the whole market is having a bad day, that drags down the outlook for pretty much everything.',ex:'A rising tide lifts all boats — a sinking one drags them down too.'},
  {cat:'CRF FRAMEWORK',term:'Gate 1 — Bidirectional Trend Structure',def:'Looks at whether the stock has already made a big move recently, up or down. A stock that’s already run up a lot is riskier to chase, and one that’s fallen too far too fast is a red flag too.',ex:'Like being wary of a stock that already “ran” — you don’t want to be the last one to the party.'},
  {cat:'CRF FRAMEWORK',term:'Gate 2 — Catalyst Congruence',def:'Checks whether recent news about the company actually supports the direction the app is leaning.',ex:'Makes sure the story and the numbers are telling the same story.'},
  {cat:'CRF FRAMEWORK',term:'Gate 3 — Recent Price Bars',def:'Watches how the stock is trading right now. On Pro it reads the last three completed 15-minute bars to see whether buyers or sellers are in control right now, and checks them against the whole day since the open. Both feed the DAY call; a new read is possible every 15 minutes until 10:30 AM PT.',ex:'Three green bars in a row after a good headline: buyers are still pushing.'},
  {cat:'CRF FRAMEWORK',term:'Gate 4 — Phase Identification',def:'Figures out whether a stock’s big move is just getting started, already well underway, or has gone so far it might be due for a pullback.',ex:'Early innings vs. late innings of the same game.'},
  {cat:'CRF FRAMEWORK',term:'Gate 5 — Dynamic Sector Proxy',def:'Compares the stock to other companies or funds in the same industry, to see if it’s moving with its peers or acting strangely on its own.',ex:'Checking if one kid in class is sick, or if the whole class has the flu.'},
  {cat:'CRF FRAMEWORK',term:'Pre-Gate — Thesis Integrity',def:'A quick background check on the company itself, looking for red flags like financial trouble, before the app even looks at the stock’s price. A serious red flag here can override everything else.',ex:'Like checking a used car’s title for a salvage flag before you even look under the hood.'},
  {cat:'CRF FRAMEWORK',term:'Proxy',def:'The specific peer stock, ETF, or index a ticker is measured against for Gate 5 — shown on each card as PROXY. If the ticker and its proxy are moving together, that confirms the read; if they diverge, Gate 5 treats it as a warning sign. See Proxy tier (Gate 5) for how confident the app is in this specific comparison.',ex:'IREN and CIFR are both checked against TSM, since Taiwan chip-supply stress hits the whole AI/semi trade the same way.'},
  {cat:'CRF FRAMEWORK',term:'Proxy Resolution Explorer',def:'A Pro-only panel where you can see which industry comparison the app picked for each stock on your watchlist, and how strong that comparison is.',ex:'A behind-the-scenes look at the “who’s this stock compared to” decision for every ticker you’re tracking.'},
  {cat:'CRF FRAMEWORK',term:'Sector Heat Map',def:'A Pro-only panel showing how different industries are doing today at a glance, so you can quickly spot which sectors are green and which are red.',ex:'Like a weather map, but for which parts of the stock market are stormy right now.'},
  {cat:'CRF FRAMEWORK',term:'Verdict Icons — 👍 UP / 👎 DOWN / HOLD',def:'👍 means the app leans bullish (expects the stock to rise), 👎 means it leans bearish (expects it to fall), and HOLD means it’s not confident enough either way, or the market’s closed.',ex:'Simple as a thumbs up or thumbs down on a movie — just for a stock’s next move instead.'},
  {cat:'MARKET STRUCTURE',term:'Beta (β)',def:'A stock’s volatility relative to the overall market (SPY), where 1.0 = moves in line with the market, >1 amplifies market moves, <1 dampens them. Shown on each card as β. A negative beta means the stock tends to move opposite the market — treat it as effectively uncorrelated to its assigned Gate 5 proxy rather than confirming or denying that proxy read.',ex:'IREN at β2.1 is expected to move ~2.1% for every 1% SPY move. A rare β−0.3 name would be expected to drift up on a red SPY day.'},
  {cat:'MARKET STRUCTURE',term:'Circuit Breaker',def:'Automatic trading halt when market falls a specified percentage. US halts at −7%, −13%, −20%. KOSPI at −8%.',ex:'KOSPI circuit breaker → Gate 5 RED for all AI/semi names via the Korea/Taiwan proxy exception.'},
  {cat:'MARKET STRUCTURE',term:'Engulfing Candle',def:'Second candle’s body completely contains the first. Bullish engulf = buyers overwhelmed sellers. Gate 3 uses this for Monday signals.',ex:'Monday bar 1 red at $40, bar 2 opens $38 closes $41 = bullish engulf → Gate 3 GREEN.'},
  {cat:'MARKET STRUCTURE',term:'Extended Hours (Pre-Market / Post-Market)',def:'Trading outside the 9:30am-4:00pm ET regular session: pre-market (4:00-9:30am ET) and post-market (4:00-8:00pm ET) on IEX Exchange’s formal extended sessions. Real prints, but on a much thinner book than the regular consolidated tape — moves here can reverse hard once the full tape opens.',ex:'CIFR prints $24.16 pre-market on light volume, opens the regular session at $22.10 once the full tape weighs in.'},
  {cat:'MARKET STRUCTURE',term:'Gap Up / Gap Down',def:'Stock opens significantly different from prior close. CRF entry: gap ≥2% from prior close, enter at ask +1%.',ex:'SMMT closed $45, opens $47.50 = +5.5% gap. Check all gates.'},
  {cat:'MARKET STRUCTURE',term:'Intraday',def:'Within a single trading day — opened and evaluated before the next session begins, as opposed to a multi-day swing or long-term hold. This app’s entire CRF framework is built around intraday timing: the Opening Drive window, Gate 3’s same-day bar sequence, and same-day stop-loss discipline.',ex:'An intraday call on SMMT is graded against its move by that day’s close, not next week’s — Gate 3’s opening-bar sequence only exists because the framework is timing a single session.'},
  {cat:'MARKET STRUCTURE',term:'Opening Drive',def:'First 90 minutes (9:30-11:00am ET). Highest volume, highest volatility. Most institutional orders execute here. This app is built for this window.',ex:'Stock gaps up 3% with 2× average volume in bar 1 = Opening Drive setup.'},
  {cat:'MARKET STRUCTURE',term:'Relative Volume (RVOL)',def:'Current volume compared to the average volume for this point in the session. RVOL >2x on an Opening Drive gap is what separates a real institutional move from noise.',ex:'ALAB gaps up 4% on 1.1M shares in the first 5 minutes vs a normal 5-minute average of 280K → RVOL ~4x, high-conviction signal.'},
  {cat:'MARKET STRUCTURE',term:'Short Squeeze',def:'Heavily shorted stock rises sharply, forcing shorts to buy to cover, pushing price higher. Brief but explosive.',ex:'IREN 18.7% short float, <2 days to cover. Any positive catalyst could trigger a squeeze.'},
  {cat:'MARKET STRUCTURE',term:'Support / Resistance',def:'Price levels where a stock has historically reversed. Support = a floor buyers defended before. Resistance = a ceiling sellers defended before. Neither is guaranteed to hold twice.',ex:'PLUG bounced at $2.10 three times this quarter — that’s support until it isn’t; a close below it on volume is the tell it broke.'},
  {cat:'MARKET STRUCTURE',term:'VWAP (Volume-Weighted Average Price)',def:'The running average price of a stock for the session, weighted by volume at each price. Resets daily. Widely used intraday as a fair-value line — price above VWAP favors longs, below favors shorts.',ex:'Stock pops to $52 but VWAP sits at $49.80 — a lot of the day’s volume already changed hands well below the current price.'},
  {cat:'OPTIONS — CONCEPTS',term:'Call Option',def:'Right (not obligation) to buy 100 shares at the strike price before expiration. Buyers profit if the stock rises above strike + premium paid.',ex:'Buy 1 SMMT $50 call for $2.00. Stock closes $55 at expiry → intrinsic value $5.00, profit $3.00/share.'},
  {cat:'OPTIONS — CONCEPTS',term:'Cash-Secured Put',def:'Selling a put while holding cash to buy shares at strike if assigned. Generates income on names you’d want to own.',ex:'ARCC at $18.50 → sell $18 put for $0.48. Assigned = effective buy at $17.52.'},
  {cat:'OPTIONS — CONCEPTS',term:'DTE (Days to Expiration)',def:'Calendar days remaining until an option contract expires. Theta decay accelerates as DTE shrinks, especially inside the final 2 weeks.',ex:'A 30 DTE option loses value slowly. The same strike at 3 DTE bleeds premium daily even on a flat stock.'},
  {cat:'OPTIONS — CONCEPTS',term:'Expected Move',def:'Market-implied 1-sigma price range by expiration. Stock stays within this range ~68% of the time.',ex:'Stock $50, ATM IV 80%, 30 DTE → expected move ±$12.30.'},
  {cat:'OPTIONS — CONCEPTS',term:'Gamma Exposure (GEX)',def:'Aggregate dollar impact of dealer hedging. Positive GEX = dealers dampen moves. Negative GEX = dealers amplify moves. Acts as a weighting overlay on Gate 0, not a pass/fail rule.',ex:'SPX negative GEX → Opening Drive gaps extend. Momentum more reliable.'},
  {cat:'OPTIONS — CONCEPTS',term:'Implied Volatility (IV)',def:'Market’s expectation of future price movement, annualized. High IV = expensive options. Forward-looking, not historical.',ex:'ALAB IV ran 98-115% during parabolic phase. Selling premium more attractive than buying.'},
  {cat:'OPTIONS — CONCEPTS',term:'ITM / ATM / OTM',def:'In-the-money (has intrinsic value — call strike below spot, put strike above), at-the-money (strike ≈ spot), out-of-the-money (no intrinsic value yet, pure premium). Delta approximates the odds of finishing ITM.',ex:'Stock at $50: the $45 call is ITM, the $50 call is ATM, the $55 call is OTM.'},
  {cat:'OPTIONS — CONCEPTS',term:'IV Crush',def:'Sharp drop in IV immediately after a catalyst. Options lose value even on correct direction.',ex:'Buy put pre-earnings $3.00. Stock drops 5% but IV collapses 55pts → put now $1.80.'},
  {cat:'OPTIONS — CONCEPTS',term:'IV Rank (IVR)',def:'Where current IV sits vs past 52 weeks as a percentile. IVR >80 = Phase 3 signal in CRF.',ex:'IVR 85 = IV higher than 85% of readings this year → Gate 4 RED lean.'},
  {cat:'OPTIONS — CONCEPTS',term:'Put Option',def:'Right (not obligation) to sell 100 shares at the strike price before expiration. Buyers profit if the stock falls below strike − premium paid.',ex:'Buy 1 IREN $35 put for $1.50. Stock drops to $30 at expiry → intrinsic value $5.00, profit $3.50/share.'},
  {cat:'OPTIONS — CONCEPTS',term:'Put/Call Skew',def:'Difference between put IV and call IV at equal distance from current price. Positive skew = bearish institutional hedging.',ex:'CHAT showed consistent +4pt put skew → Gate 2 bearish lean.'},
  {cat:'OPTIONS — CONCEPTS',term:'Strike Price',def:'The fixed price at which an option’s owner can buy (call) or sell (put) the underlying. Set when the contract is created and never changes.',ex:'A $45 call and a $50 call on the same expiry are different contracts — the $45 strike is already in-the-money at a $47 stock price, the $50 strike is not.'},
  {cat:'OPTIONS — GREEKS',term:'Delta (Δ)',def:'How much an option moves per $1 move in the stock. ATM options ~0.50. Also approximates probability of expiring in-the-money.',ex:'Delta 0.50 call gains $0.50 when stock rises $1.'},
  {cat:'OPTIONS — GREEKS',term:'Gamma (Γ)',def:'Rate of change of delta. High gamma = delta shifts rapidly. Options near expiry and ATM have highest gamma.',ex:'High-gamma option: $1 stock move shifts delta from 0.50 to 0.65.'},
  {cat:'OPTIONS — GREEKS',term:'Rho (ρ)',def:'Sensitivity to a 1% change in interest rates. Smallest of the four Greeks for short-dated options — matters on LEAPS-length duration, negligible for the Opening Drive holds this app is built around.',ex:'A 6-month call with Rho 0.15 gains ~$0.15 per 1% rate hike — a rounding error next to a same-day 3% move driven by Delta/Gamma.'},
  {cat:'OPTIONS — GREEKS',term:'Theta (Θ)',def:'Time decay per day. Sellers’ friend, buyers’ enemy. Accelerates in final 2 weeks before expiry.',ex:'$2.00 option with theta −0.05 loses $0.50 over 10 days even if stock flat.'},
  {cat:'OPTIONS — GREEKS',term:'Vega (ν)',def:'Sensitivity to implied volatility. Buying pre-earnings buys vega, but IV collapses after the event (IV crush).',ex:'Buy $3.00 pre-earnings, stock moves your way, IV drops 45pts → option now $1.80.'},
  {cat:'PRICE & VALUATION LANGUAGE',term:'52-Week High',def:'The highest price a stock has traded at over the trailing 52 weeks — shown on each card as 52W.',ex:'A stock making a new 52-week high is trading at its best price in a full year.'},
  {cat:'PRICE & VALUATION LANGUAGE',term:'52-Week Low',def:'The lowest price a stock has traded at over the trailing 52 weeks.',ex:'A stock making a new 52-week low is trading at its worst price in a full year — worth investigating, not automatically a bargain.'},
  {cat:'PRICE & VALUATION LANGUAGE',term:'All-Time High (ATH)',def:'The highest price a stock has ever traded at since it started trading — not just the trailing year.',ex:'A stock can sit well below its 52-week high while still trading near its all-time high, if that high was set more than a year ago.'},
  {cat:'PRICE & VALUATION LANGUAGE',term:'All-Time Low (ATL)',def:'The lowest price a stock has ever traded at, since it started trading.',ex:'A stock hitting a fresh all-time low has never been cheaper in its public trading history.'},
  {cat:'PRICE & VALUATION LANGUAGE',term:'Bearish',def:'Expecting the price to fall. This app’s 👎 DOWN verdict is a bearish call.',ex:'“Bearish on the sector” means expecting it to fall broadly, not just one name.'},
  {cat:'PRICE & VALUATION LANGUAGE',term:'Breakdown',def:'Price moves decisively below a support level it had been holding, often on above-average volume — the bearish mirror of a breakout.',ex:'A stock that held $40 for weeks finally closes at $37 on heavy volume — a breakdown.'},
  {cat:'PRICE & VALUATION LANGUAGE',term:'Breakout',def:'Price moves decisively above a resistance level it had been struggling to clear, often on above-average volume.',ex:'A stock that failed at $50 three times finally closes at $52 on 3× average volume — a breakout.'},
  {cat:'PRICE & VALUATION LANGUAGE',term:'Bullish',def:'Expecting the price to rise. This app’s 👍 UP verdict is a bullish call.',ex:'“Bullish on IREN” means expecting it to rise.'},
  {cat:'PRICE & VALUATION LANGUAGE',term:'Discount',def:'Trading below par, fair value, or intrinsic worth — the opposite of Premium.',ex:'A closed-end fund trading at a 10% discount to net asset value is priced below what its holdings are actually worth.'},
  {cat:'PRICE & VALUATION LANGUAGE',term:'Fairly Priced',def:'Trading roughly in line with what a company’s fundamentals justify — neither a bargain nor stretched.',ex:'A stock at 18× earnings growing 18% a year, in line with its sector, is fairly priced.'},
  {cat:'PRICE & VALUATION LANGUAGE',term:'Floating',def:'Drifting with little conviction in either direction — not trending, not volatile, just idling near its current price.',ex:'A stock ticking between $29.80 and $30.20 all session on thin volume is floating, not making a real move.'},
  {cat:'PRICE & VALUATION LANGUAGE',term:'Frozen',def:'Essentially motionless — flat price, thin or no volume, nothing fresh to read from it.',ex:'A halted or extremely illiquid stock showing the same last-trade price for hours is frozen.'},
  {cat:'PRICE & VALUATION LANGUAGE',term:'Gapping Down',def:'Opens the session noticeably below where it closed the prior day, leaving a visible gap on the chart — the bearish mirror of gapping up.',ex:'Closes Monday at $45, opens Tuesday at $41 — gapping down 8.9% overnight.'},
  {cat:'PRICE & VALUATION LANGUAGE',term:'Gapping Up',def:'Opens the session noticeably above where it closed the prior day, leaving a visible gap on the chart.',ex:'Closes Monday at $45, opens Tuesday at $48 — gapping up 6.7% overnight.'},
  {cat:'PRICE & VALUATION LANGUAGE',term:'Overbought',def:'Pushed up too far, too fast — often flagged by momentum indicators like RSI above 70 — and considered due for a pullback.',ex:'A stock up 40% in two weeks with RSI at 85 is overbought, even if the underlying story is still good.'},
  {cat:'PRICE & VALUATION LANGUAGE',term:'Oversold',def:'Pushed down too far, too fast — RSI below 30 is the common threshold — and considered due for a bounce.',ex:'A stock down 30% in a broad market flush with RSI at 18 is oversold, even though nothing changed about the company itself.'},
  {cat:'PRICE & VALUATION LANGUAGE',term:'Overvalued',def:'Trading above what a company’s fundamentals justify — often used to flag Phase 3-style names priced for perfection.',ex:'A stock at 80× forward earnings with slowing growth gets called overvalued even if the chart still looks strong.'},
  {cat:'PRICE & VALUATION LANGUAGE',term:'Overweight',def:'An analyst or portfolio call to hold more of a stock than its normal weighting in a benchmark, because it’s expected to outperform. Opposite of Underweight.',ex:'A fund rating MU “Overweight” means holding more of it than its ~0.3% weight in the index it tracks.'},
  {cat:'PRICE & VALUATION LANGUAGE',term:'Par',def:'A security’s original face value — 100% of what it was issued at. Mostly a bond term; “at par” means trading exactly at that value.',ex:'A $1,000 bond trading at par sells for $1,000, no more, no less.'},
  {cat:'PRICE & VALUATION LANGUAGE',term:'Premium',def:'Trading above par, fair value, or intrinsic worth. On options, the premium is simply the price paid for the contract.',ex:'A closed-end fund trading at a 5% premium to net asset value costs more than the assets it actually holds.'},
  {cat:'PRICE & VALUATION LANGUAGE',term:'Rallying',def:'In the middle of a sustained upward move, usually over several sessions.',ex:'A stock up 15% over five straight green days is rallying.'},
  {cat:'PRICE & VALUATION LANGUAGE',term:'Range-bound',def:'Trading between a fairly consistent floor and ceiling with no clear trend, bouncing between support and resistance.',ex:'A stock stuck between $18 and $22 for a month, testing each edge without breaking through, is range-bound.'},
  {cat:'PRICE & VALUATION LANGUAGE',term:'Sideways',def:'Moving with no clear up or down trend over a stretch of time — the everyday term for range-bound, consolidating price action.',ex:'A stock unchanged on net over three weeks, chopping in both directions, is trading sideways.'},
  {cat:'PRICE & VALUATION LANGUAGE',term:'Undervalued',def:'Trading below what a company’s fundamentals (earnings, growth, assets) suggest it’s actually worth — a value case, not a momentum one.',ex:'A stock at 8× earnings when peers trade at 15×, with no clear reason for the gap, gets called undervalued.'},
  {cat:'PRICE & VALUATION LANGUAGE',term:'Volatile',def:'Moving in large, rapid swings in either direction — high uncertainty about where price settles next, regardless of the underlying trend.',ex:'A stock swinging ±8% in a single session on light news is volatile, whichever direction it ends up.'},
  {cat:'SECTOR TERMS',term:'BDC (Business Development Company)',def:'Fund making loans to mid-sized businesses, required to distribute 90%+ of income as dividends.',ex:'ARCC is the largest publicly traded BDC. Income from loan interest, not appreciation.'},
  {cat:'SECTOR TERMS',term:'HBM (High Bandwidth Memory)',def:'RAM designed for AI training. Only Micron, Samsung, SK Hynix make it. Core of MU’s AI thesis.',ex:'Hyperscaler capex slowdown = HBM demand slowdown = MU pressure.'},
  {cat:'SECTOR TERMS',term:'KOSPI',def:'Korea Composite Stock Price Index. Leading indicator for US AI/semi names. US names lag KOSPI crashes by 1-3 sessions.',ex:'KOSPI −6% Tuesday → NVDA/MU/ALAB pressure Thursday-Friday.'},
  {cat:'SECTOR TERMS',term:'Neocloud',def:'Companies renting GPU compute to AI developers. Borrow billions to buy Nvidia GPUs, rent at premium.',ex:'IREN, CoreWeave. Revenue real; profitability theoretical for most.'},
  {cat:'SECTOR TERMS',term:'SOXX',def:'iShares Semiconductor ETF. Tracks 30 largest US-listed semiconductor companies. Best sector indicator for AI/chip trades.',ex:'SOXX −3% while SPY flat = semiconductor-specific stress.'},
  {cat:'SECTOR TERMS',term:'TSM (Taiwan Semiconductor)',def:'World’s largest contract chip manufacturer. Single best proxy for global semiconductor health. TSM drop >3% = Gate 5 RED for all AI/semi names (Korea/Taiwan proxy exception — takes priority over the dynamic algorithm for this group).',ex:'TSM −4% → Taiwan semi stress → risk-off on AI/semi entries.'},
  {cat:'SECTOR TERMS',term:'XBI / IBB',def:'Biotech ETFs. XBI equal-weighted (smaller companies more impact). XBI is Gate 5’s fixed proxy for biotech/medical names.',ex:'XBI −2% → biotech risk-off → Gate 5 YELLOW or RED for SMMT/VCYT/IMVT.'},
  {cat:'TICKER CLASSIFICATIONS',term:'Canary',def:'European or institutional base that prices macro risk early. When canaries fall while sentiment names rise, reversal is coming.',ex:'ASML fell before MU/ALAB. Warned 10-21 days early.'},
  {cat:'TICKER CLASSIFICATIONS',term:'Flow',def:'Moves on mechanical buying events. Institutions distribute at the opening bar on positive catalyst days.',ex:'ALAB opened $315 on Computex day, flushed to $292 in 30 min on 1.1M shares.'},
  {cat:'TICKER CLASSIFICATIONS',term:'Proxy tier (Gate 5)',def:'A label showing how confident the app is in the industry comparison it picked for this stock — some comparisons are well-tested, others are more of an educated guess.',ex:'Like the difference between a doctor’s confirmed diagnosis and an educated guess based on symptoms.'},
  {cat:'TICKER CLASSIFICATIONS',term:'Sentiment',def:'Moves most directly with AI capex or sector confidence, ignoring macro until it breaks.',ex:'MU, NVDA, AMD. Ran +47% into Broadcom miss then crashed 12.8%.'},
  {cat:'TRADING TERMINOLOGY',term:'14-Day Pre-Window',def:'14 trading days before a catalyst. Over +20% move in this window = Gate 1 RED (uptrend exhaustion branch).',ex:'MU ran +35% in 14 days before record earnings. Gate 1 RED. Sold off on the print.'},
  {cat:'TRADING TERMINOLOGY',term:'Bid / Ask (Bid-Ask Spread)',def:'Bid = highest price a buyer will pay right now. Ask = lowest price a seller will accept. The spread between them is a real, invisible cost — wider on illiquid names and thin extended-hours books.',ex:'IREN bid $39.98 / ask $40.05 — a market order to buy fills near $40.05, not the $40.00 last-trade price shown on the card.'},
  {cat:'TRADING TERMINOLOGY',term:'Defined Risk',def:'Position where max loss is fixed at entry. Buying options or spreads. Cannot lose more than premium paid.',ex:'Buy 1 put for $200. Stock rallies. Max loss = $200.'},
  {cat:'TRADING TERMINOLOGY',term:'GTC (Good Till Cancelled)',def:'Order that stays active until manually cancelled. Use for stop losses on multi-day holds.',ex:'GTC stop at $43.65 on SMMT triggers automatically even if it gaps down overnight.'},
  {cat:'TRADING TERMINOLOGY',term:'Ladder / Laddering',def:'Splitting one order into several smaller limit orders staggered across a price range instead of one order at one price. Improves average fill price on size that would otherwise move a thin book.',ex:'Instead of one 500-share market buy, ladder 100 shares each at $45.00/$45.10/$45.20/$45.30/$45.40.'},
  {cat:'TRADING TERMINOLOGY',term:'Limit Order',def:'An order that only fills at your specified price or better. Guarantees price, not execution — can go unfilled if the stock never trades there.',ex:'Limit buy SMMT at $45.00 while it’s trading $45.20 — sits unfilled until the price comes down to you (or never).'},
  {cat:'TRADING TERMINOLOGY',term:'Long',def:'Buying and owning shares expecting price to rise.',ex:'Buy 100 SMMT at $45. Sell at $50. $500 profit.'},
  {cat:'TRADING TERMINOLOGY',term:'Market Order',def:'An order that fills immediately at the best available price. Guarantees execution, not price — on a fast-moving or thin name you can pay meaningfully more than the last quote.',ex:'A market buy during a gap-up Opening Drive can fill 1-2% above the price you saw when you clicked.'},
  {cat:'TRADING TERMINOLOGY',term:'Pyramiding',def:'Adding to a winning position in smaller increments as it moves in your favor.',ex:'100 shares at $45. Rises to $47 → add 50. Hits $49 → add 25.'},
  {cat:'TRADING TERMINOLOGY',term:'Sector Rotation',def:'Money moving from one sector to another. Sector pulse blurb tracks this daily.',ex:'AI fears → money rotates from NVDA into GLD and USO.'},
  {cat:'TRADING TERMINOLOGY',term:'Sell the News',def:'Stock falls after a positive catalyst because good news was already priced in. Phase 3 behavior.',ex:'ALAB beats Q1 by 12%. Stock drops 13% next day. Beat was priced in.'},
  {cat:'TRADING TERMINOLOGY',term:'Short / Short Selling',def:'Borrowing shares, selling immediately, buying back later. Profit if price falls. Loss if rises — theoretically unlimited.',ex:'Short 100 IREN at $40. Falls to $32 → $800 profit.'},
  {cat:'TRADING TERMINOLOGY',term:'Stop Loss',def:'Pre-set price at which you automatically exit to limit losses. Set before entry. CRF: −3% for high-conviction names.',ex:'Enter SMMT at $45. Stop at $43.65 (−3%). Hit $43.65 → exit immediately.'},
  {cat:'TRADING TERMINOLOGY',term:'Ticker',def:'The short letter code (usually 1-5 letters) that identifies one specific stock or fund on an exchange, like IREN or SPY. What you type into Import to add a name to your watchlist.',ex:'MU, ALAB, and TSM are all tickers — three different companies, three different symbols.'},
];

// Auto-links a curated set of market-language glossary terms wherever they
// appear in generated text (news headlines, gate notes) -- reuses the
// existing .help-glossary-link mechanism (shared/rolodex.ts's
// initHelpBalloons already wires a delegated click listener for it to
// jumpToGlossaryTerm) rather than inventing a second click path. Scoped to
// the terms most likely to actually appear in AI-written market
// commentary, not the full GLOSSARY -- linking every occurrence of a
// common word like "Long" would be noisy and low-value.
interface GlossaryLinkTerm { re: RegExp; key: string; }
var GLOSSARY_LINK_TERMS: GlossaryLinkTerm[] = [
  { re: /\b52-Week High\b/gi, key: '52-week high' },
  { re: /\b52-Week Low\b/gi, key: '52-week low' },
  { re: /\bAll-Time High\b/gi, key: 'all-time high' },
  { re: /\bATH\b/g, key: 'all-time high' },
  { re: /\bAll-Time Low\b/gi, key: 'all-time low' },
  { re: /\bATL\b/g, key: 'all-time low' },
  { re: /\bFairly Priced\b/gi, key: 'fairly priced' },
  { re: /\bRange-bound\b/gi, key: 'range-bound' },
  { re: /\bGapping Up\b/gi, key: 'gapping up' },
  { re: /\bGapping Down\b/gi, key: 'gapping down' },
  { re: /\bOverweight\b/gi, key: 'overweight' },
  { re: /\bUndervalued\b/gi, key: 'undervalued' },
  { re: /\bOvervalued\b/gi, key: 'overvalued' },
  { re: /\bat par\b/gi, key: 'par' },
  { re: /\bPremium\b/gi, key: 'premium' },
  { re: /\bDiscount\b/gi, key: 'discount' },
  { re: /\bBullish\b/gi, key: 'bullish' },
  { re: /\bBearish\b/gi, key: 'bearish' },
  { re: /\bOverbought\b/gi, key: 'overbought' },
  { re: /\bOversold\b/gi, key: 'oversold' },
  { re: /\bBreakout\b/gi, key: 'breakout' },
  { re: /\bBreakdown\b/gi, key: 'breakdown' },
  { re: /\bSideways\b/gi, key: 'sideways' },
  { re: /\bVolatile\b/gi, key: 'volatile' },
  { re: /\bRallying\b/gi, key: 'rallying' },
  { re: /\bFloating\b/gi, key: 'floating' },
  { re: /\bFrozen\b/gi, key: 'frozen' },
];
// Wraps every non-overlapping glossary-term match in one plain-text run
// with a clickable link -- matches are found against the ORIGINAL text
// (not built up via sequential per-term replaces) so an inserted <a> tag
// from one term can never be re-scanned and corrupted by the next term's
// regex. Overlaps resolve to the earliest-starting, then longest, match.
function linkTextSegment(text: string): string {
  if (!text) return text;
  interface Hit { start: number; end: number; text: string; key: string; }
  var hits: Hit[] = [];
  GLOSSARY_LINK_TERMS.forEach(function (lt) {
    lt.re.lastIndex = 0;
    var mm: RegExpExecArray | null;
    while ((mm = lt.re.exec(text))) {
      hits.push({ start: mm.index, end: mm.index + mm[0].length, text: mm[0], key: lt.key });
      if (mm[0].length === 0) lt.re.lastIndex++;
    }
  });
  if (!hits.length) return text;
  hits.sort(function (a, b) { return a.start - b.start || (b.end - b.start) - (a.end - a.start); });
  var kept: Hit[] = [];
  var lastEnd = -1;
  hits.forEach(function (h) { if (h.start >= lastEnd) { kept.push(h); lastEnd = h.end; } });
  var out = '', pos = 0;
  kept.forEach(function (h) {
    out += text.slice(pos, h.start);
    out += '<a href="#" class="help-glossary-link term-link" data-term="' + h.key + '">' + h.text + '</a>';
    pos = h.end;
  });
  out += text.slice(pos);
  return out;
}
// Applies linkTextSegment only to plain-text runs, never inside an
// existing HTML tag (e.g. a <mark class="ctx-match"> from Session Context
// highlighting) -- splits the string on tag boundaries first so a term
// match can never land inside an attribute value.
function autoLinkGlossaryTerms(html: string): string {
  if (!html) return html;
  var TAG_RE = /<[^>]*>/g;
  var out = '', lastIndex = 0, m: RegExpExecArray | null;
  while ((m = TAG_RE.exec(html))) {
    out += linkTextSegment(html.slice(lastIndex, m.index));
    out += m[0];
    lastIndex = m.index + m[0].length;
  }
  out += linkTextSegment(html.slice(lastIndex));
  return out;
}
// The headline's own outer <a> already links the whole line to the news
// article -- nesting a second <a> (the glossary term link) inside it would
// be invalid HTML (browsers silently break/reparent nested anchors). This
// keeps the news-article link and any glossary term link as SIBLING <a>
// tags instead: everything that isn't one of our own inline glossary
// anchors gets wrapped in its own news-link <a>, so the whole line still
// reads as fully clickable, just via multiple adjacent anchors rather than
// one that wraps everything.
function wrapHeadlineLinks(sym: string, html: string): string {
  var href = newsHref(sym);
  var parts = html.split(/(<a\b[^>]*\bclass="[^"]*\bterm-link\b[^"]*"[^>]*>.*?<\/a>)/g);
  return parts.map(function (p) {
    if (!p) return p;
    if (p.indexOf('help-glossary-link') !== -1) return p;
    return '<a href="' + href + '" target="_blank">' + p + '</a>';
  }).join('');
}

var glossaryBuilt = false;
function buildGlossary(): void {
  if (glossaryBuilt) return; glossaryBuilt = true;
  var body = document.getElementById('glossary-body'); if (!body) return;
  var cats: Record<string, GlossaryTerm[]> = {};
  GLOSSARY.forEach(function (g) { if (!cats[g.cat]) cats[g.cat] = []; cats[g.cat].push(g); });
  var html = '';
  Object.entries(cats).forEach(function (entry) {
    var cat = entry[0], terms = entry[1];
    html += '<div class="glossary-cat" data-cat="' + cat + '">' + cat + '</div>';
    terms.forEach(function (t) {
      html += '<div class="glossary-term visible" data-term="' + t.term.toLowerCase() + '" data-def="' + t.def.toLowerCase() + '">'
        + '<div class="glossary-term-name">' + t.term + '</div>'
        + '<div class="glossary-term-def">' + t.def + '</div>'
        + (t.ex ? '<div class="glossary-term-example">e.g. ' + t.ex + '</div>' : '')
        + '</div>';
    });
  });
  body.innerHTML = html;
}
// Ensures the Glossary card is expanded and snapped into view -- idempotent,
// safe to call even when it's already open (still re-snaps, since the
// caller is explicitly asking to jump there). The Glossary card is now a
// plain .card[data-card="glossary"], wired through the same
// expandCard()/wireAccordionHead() mechanism as every other accordion card
// (see above) -- this is just the "ensure open" entry point for callers
// that don't have a click event to work from (help balloons, the About
// profile-menu link, below).
function ensureGlossaryOpen(): void {
  var card = document.getElementById('card-glossary') as HTMLElement | null;
  if (!card) return;
  if (!card.classList.contains('expanded')) expandCard(card);
  else rolodex.snapCardUnderDock(card);
}
// Profile-menu "ABOUT" link -- the Glossary's first category (CRF
// FRAMEWORK) is a plain-English walkthrough of the whole app (CRF,
// Pre-Gate, Gate 0-5), so jumping there IS the About page; no separate
// content to maintain. Clears any active search filter (so CRF FRAMEWORK
// isn't hidden behind a leftover query) before snapping the card into view.
function jumpToAbout(): void {
  var m = document.getElementById('profile-menu'); if (m) m.classList.remove('open');
  var search = document.getElementById('glossary-search') as HTMLInputElement | null;
  if (search) search.value = '';
  filterGlossary('');
  ensureGlossaryOpen();
}
// Opens the Glossary (if closed), clears any active search filter so the
// term can't be hidden by it, then scrolls the matching entry into view
// and flashes it -- the "screen jump" a help-balloon glossary link
// triggers. Matches by substring against the same lowercase data-term
// text filterGlossary() already searches, so no separate id/slug needs
// keeping in sync with the GLOSSARY array above.
function jumpToGlossaryTerm(key: string): void {
  ensureGlossaryOpen();
  var search = document.getElementById('glossary-search') as HTMLInputElement | null;
  if (search) search.value = '';
  filterGlossary('');
  var k = key.toLowerCase();
  // Exact name first, then a name that starts with the key, then any name
  // containing it -- a plain "proxy" link used to land on "Gate 5 — Dynamic
  // Sector Proxy" because that entry comes first on the page.
  var terms = Array.from(document.querySelectorAll<HTMLElement>('.glossary-term'));
  var termOf = function (el: HTMLElement): string { return el.dataset.term || ''; };
  var target: HTMLElement | null = terms.find(function (el) { return termOf(el) === k; })
    || terms.find(function (el) { return termOf(el).indexOf(k) === 0; })
    || terms.find(function (el) { return termOf(el).indexOf(k) !== -1; }) || null;
  if (target) {
    var hit = target as HTMLElement;
    hit.scrollIntoView({ behavior: 'smooth', block: 'center' });
    hit.classList.add('glossary-flash');
    setTimeout(function () { hit.classList.remove('glossary-flash'); }, 1600);
  }
}
function filterGlossary(query: string): void {
  buildGlossary();
  var q = query.toLowerCase().trim();
  var terms = document.querySelectorAll<HTMLElement>('.glossary-term');
  var anyVisible = false;
  terms.forEach(function (el) {
    var match = !q || el.dataset.term!.includes(q) || el.dataset.def!.includes(q);
    el.classList.toggle('visible', match); if (match) anyVisible = true;
  });
  document.querySelectorAll<HTMLElement>('.glossary-cat').forEach(function (catEl) {
    var next = catEl.nextElementSibling as HTMLElement | null, hasVisible = false;
    while (next && !next.classList.contains('glossary-cat')) { if (next.classList.contains('visible')) hasVisible = true; next = next.nextElementSibling as HTMLElement | null; }
    catEl.style.display = hasVisible || !q ? 'block' : 'none';
  });
  var nr = document.getElementById('glossary-no-results');
  if (nr) (nr as HTMLElement).style.display = (!anyVisible && q) ? 'block' : 'none';
}
document.getElementById('glossary-search')!.addEventListener('input', (e) => filterGlossary((e.target as HTMLInputElement).value));

// ── Card-header help balloons ──────────────────────────────────────────
// Short, keep-it-to-a-glance copy per "(?)" button (keyed by its
// data-help id in pro/index.html). Heavy terminology inside links
// straight to the matching Glossary entry via jumpToGlossaryTerm() above.
// Audited Sep 2026 -- simplified language throughout (heaviest on
// Agitator, per direct request), a dead `context` entry removed (Session
// Context was retired by the Agitator Gauge itself, Aug 26-27 2026 --
// there's no data-help="context" button left anywhere to open this), and
// a stale claim fixed: the old agitator text said Past Reactions "is
// shown but never scored," which stopped being true once it was actually
// activated (Sep 1 2026) -- its own sub-entry below already says the
// accurate thing ("shows n/a until enough graded history exists"), so
// the main entry no longer duplicates (and contradicts) it. The Analyze
// All credit-cost note that used to live in the dead `context` entry
// moved to `io`, where the real Analyze All button lives now.
const HELP_CONTENT: Record<string, string> = {
  pills: 'Tap a pill to open that stock’s card, then tap ANALYZE. The app runs it through every <a class="help-glossary-link" href="#" data-term="crf">gate</a> and gives a <a class="help-glossary-link" href="#" data-term="verdict icons">verdict</a>: UP, DOWN or FLAT. Swipe a card left to remove it, or right to jump to the next stock and analyze it.',
  gate: 'The overall market right now: SPY (the S&P 500), QQQ (the Nasdaq) and a few key sectors. This is <a class="help-glossary-link" href="#" data-term="gate 0">Gate 0</a> on every card, so a falling market makes UP calls harder to earn. Every verdict also shows a <a class="help-glossary-link" href="#" data-term="confidence">Confidence</a> level. When this bar is docked at the top, tap it to jump back up. Before 9:30am and after 4pm ET, prices come from a smaller data feed (<a class="help-glossary-link" href="#" data-term="extended hours">extended hours</a>) and can be slightly off.',
  pulse: 'A plain-English read of what the market is doing today and which <a class="help-glossary-link" href="#" data-term="sector rotation">sectors</a> are leading or lagging. The numbers are in the grid above, so the Pulse doesn’t repeat them. It’s for context only and never changes a gate or a verdict.',
  io: 'Add stocks by <a class="help-glossary-link" href="#" data-term="ticker">ticker</a> or company name, one per line or separated by commas. A ticker in capitals (AAPL) is added as is; any other spelling (Tesla) is looked up by company name. Pro has no limit. Analyze All runs your top 15 cards for up to 5 <a class="help-glossary-link" href="#" data-term="credit">credits</a> (every 3 analyses = 1 credit).',
  watchlist: 'Every stock beyond your top 15 cards. Tap + on a row to move it up into your cards.',
  proxy: 'Each stock is compared against a related stock or fund, its <a class="help-glossary-link" href="#" data-term="proxy">proxy</a>, for <a class="help-glossary-link" href="#" data-term="gate 5">Gate 5</a>. This shows which one and whether the two are still moving together. Purple means a new proxy that’s still being tested.',
  heatmap: 'A color-coded snapshot of major sectors and every ticker in your watchlist, sorted by today’s % change.',
  scorecard: 'How often UP and DOWN calls were right, across every user.<br>• <b>DAY</b> = the <a class="help-glossary-link" href="#" data-term="day / long call">DAY call</a> from the morning price bars, right by that day’s close. <b>LONG</b> = the LONG call, checked 5 and 14 trading days later: UP needs more than +2% at 5 days and +3% at 14; DOWN needs under +1% at both; FLAT has to stay inside the stock’s normal range at both.<br>• Only calls made while the market is open count.<br>• DAY gets half credit if it hit its target but closed the wrong way.<br>• <b>±</b> is the margin of error. <b>Always-UP</b> (DAY) is what calling UP every time would score; <b>Random pick</b> (LONG) is what random stocks would score under the same rules. “Beats it” means the calls did better.<br>• <b>Your Log</b> is your own ✓/✗ record.',
  agitator: 'Check a stock, a company name or a headline before you add it. It’s free and uses no <a class="help-glossary-link" href="#" data-term="credit">credit</a>. You get a LOW / MEDIUM / HIGH read on how much the news could move the stock, a linked article, and a few related companies you can add with +.',
  'agitator-score': 'The average of the 6 signals, from 0 to 10. Higher means the news is more likely to move the stock. A quick read, not an exact measurement.',
  'agitator-surprise': 'How unexpected this is for this company. A routine, expected update scores low; something out of the blue scores high.',
  'agitator-uncertainty': 'How unclear it still is to everyone how big a deal this actually is. High means the market hasn’t figured out how to react yet.',
  'agitator-freshness': 'Is this brand-new information nobody has reacted to yet (high), or something already known and priced in days ago (low)?',
  'agitator-ripple': 'How likely this is to also move other related stocks, the sector, or the broader market — not just this one company.',
  'agitator-swing': 'How easily this stock’s price can be pushed around. Smaller, thinly-traded stocks swing more on the same amount of buying or selling.',
  'agitator-expected-move': 'How big a move the options market is already betting on for this stock right now. See <a class="help-glossary-link" href="#" data-term="expected move">Expected Move</a>.',
  'agitator-past': 'How often this app’s past calls on this stock turned out right. Shows n/a until there are enough graded calls.',
  dial: 'How actively you plan to trade, from Aggressive (watching all day) to Passive (checking in now and then). CRF Default is the standard setting every tier uses. Aggressive caps a position at Half size, and no setting ever goes bigger than the gates earned. An upcoming earnings report blocks new entries unless you choose to hold through it. Timing and <a class="help-glossary-link" href="#" data-term="stop loss">stop</a> ideas are guidance only; the app doesn’t place orders or send reminders. The line at the bottom shows your last dial change and how your calls did since vs before it. It only watches; it never blocks a change.',
};

// ── New-user tutorial walkthrough (Sep 2026) ────────────────────────────
// Fires once automatically on a brand-new Pro session, and stays reachable
// afterward via the "Run Tutorial" entry at the top of the Glossary card.
// Centers on ticker analysis (tap a pill, hit ANALYZE) as the actual point
// of the app, per direct instruction, then frames every other card as
// supporting that one action -- not an equally-weighted feature tour.
//
// Mechanics (sticky balloon, advance-on-any-tap, Escape-to-exit) live in
// shared/rolodex.ts; this step list, and which card to expand for each
// one, is tier-owned, same "mechanics shared / content+sequencing here"
// split the rest of this module already uses for card-header help.
interface TutorialStep {
  html: string;
  getAnchor: () => HTMLElement | null;
  // Navigates to/reveals the step's anchor -- expands its accordion card
  // (which also handles the real snap-to-HUD dock via expandCard()'s own
  // existing rolodex.snapCardUnderDock() call), jumps to top for the
  // Gate, or scrolls the active ticker card into view for the pill/demo
  // steps. Async so a step can await a demo animation before its own
  // balloon opens.
  before?: () => void | Promise<void>;
}

// Time to let expandCard()'s accordion-open transition + scroll-into-view
// settle before measuring the anchor's real position -- matches this
// module's own .32s/.28s card transition timings elsewhere in the file;
// there's no promise/callback from expandCard() itself to await instead.
const TUTORIAL_STEP_SETTLE_MS = 250;

function tutorialCard(id: string): HTMLElement {
  return document.getElementById(id) as HTMLElement;
}
function tutorialExpand(id: string): void {
  const card = tutorialCard(id);
  if (!card) return;
  rolodex.resetSwipeDemoCard();
  // One card open at a time: close the previous step's card first.
  rolodex.collapseUtilityCards(card);
  if (!card.classList.contains('expanded')) expandCard(card);
  else if (!rolodex.isLandscapeMode()) rolodex.snapCardUnderDock(card);
  if (rolodex.isLandscapeMode()) rolodex.selectLandscapeCard(card);
}
// Gate and Pulse steps: everything closed, page at the top.
function tutorialTop(): void {
  rolodex.resetSwipeDemoCard();
  rolodex.collapseUtilityCards();
  rolodex.jumpToTop();
}
// Ticker-card steps: utility cards closed, active card under the pill ribbon.
function tutorialTickerCard(): void {
  rolodex.resetSwipeDemoCard();
  rolodex.collapseUtilityCards();
  rolodex.scrollToActiveCard();
}
function tutorialActiveCardEl(): HTMLElement | null {
  const cards = Array.from(roloStage.querySelectorAll<HTMLElement>('.rolo-card'));
  return cards[rolodex.getRoloCurrent()] || null;
}
// A utility card's own (?) button lives inside its .card-head -- and
// .card-head is unconditionally display:none while landscape mode is
// active (the ribbon replaces it as the navigation, see
// shared/rolodex.ts's activateLandscape()/its CSS), so every one of
// those anchors resolves to a real, present-in-the-DOM element with a
// permanent 0x0 rect there -- confirmed real (Sep 7, 2026 report): the
// balloon has nowhere sensible to point. Falls back to the card's own
// ribbon button (genuinely visible, and exactly what the user just
// tapped/sees highlighted) whenever landscape is active.
function tutorialAnchor(cardKind: string, helpId: string): HTMLElement | null {
  if (rolodex.isLandscapeMode()) return document.querySelector<HTMLElement>(`.ribbon-item[data-card="${cardKind}"]`);
  return document.querySelector<HTMLElement>(`[data-help="${helpId}"]`);
}
// Same reasoning as tutorialAnchor() above -- #glossary-header IS the
// Glossary's own .card-head element, so it's the hidden one in landscape,
// not just a child of it.
function tutorialGlossaryAnchor(): HTMLElement | null {
  if (rolodex.isLandscapeMode()) return document.querySelector<HTMLElement>('.ribbon-item[data-card="glossary"]');
  return document.getElementById('glossary-header');
}

const TUTORIAL_STEPS: TutorialStep[] = [
  {
    // Starts at the very top with every card closed (see startTutorial()).
    html: HELP_CONTENT.gate,
    getAnchor: () => document.querySelector<HTMLElement>('[data-help="gate"]'),
    before: () => tutorialTop(),
  },
  {
    html: HELP_CONTENT.pulse,
    getAnchor: () => document.querySelector<HTMLElement>('[data-help="pulse"]'),
    before: () => tutorialTop(),
  },
  {
    html: 'Set your Aggression Dial before you analyze. It decides how big a position your verdicts can suggest.',
    getAnchor: () => tutorialAnchor('dial', 'dial'),
    before: () => tutorialExpand('card-dial'),
  },
  {
    html: HELP_CONTENT.agitator,
    getAnchor: () => tutorialAnchor('agitator', 'agitator'),
    before: () => tutorialExpand('card-agitator'),
  },
  {
    html: HELP_CONTENT.io,
    getAnchor: () => tutorialAnchor('io', 'io'),
    before: () => tutorialExpand('card-io'),
  },
  {
    html: HELP_CONTENT.pills,
    getAnchor: () => document.querySelector<HTMLElement>('[data-help="pills"]'),
    before: () => tutorialTickerCard(),
  },
  {
    html: 'This is <b>swipe-to-delete</b> — swipe any card left anytime to remove that ticker from your watchlist.',
    getAnchor: () => tutorialActiveCardEl(),
    before: () => rolodex.simulateSwipeDemo('left'),
  },
  {
    html: 'Swipe right to jump to the <b>next ticker</b> in your watchlist and analyze it automatically.',
    getAnchor: () => tutorialActiveCardEl(),
    before: () => { rolodex.resetSwipeDemoCard(); return rolodex.simulateSwipeDemo('right'); },
  },
  {
    // DAY/LONG switch (Oct 20, 2026). It only exists on an analyzed card, so
    // the balloon falls back to the card itself before the first ANALYZE.
    html: 'After you ANALYZE, every card gets a <b><a class="help-glossary-link" href="#" data-term="day / long call">DAY / LONG</a></b> switch. <b>LONG</b> is the call for the next 5 to 14 trading days. <b>DAY</b> is the call for today only, read from the last three price bars (5, 15 or 30 minutes, depending on how big a day the options market expects). Before the third bar closes, DAY glows while it waits and flashes when it’s ready — no extra credit. After the market closes, DAY is greyed out.',
    getAnchor: () => tutorialActiveCardEl()?.querySelector<HTMLElement>('[data-tutorial="daylong"]') || tutorialActiveCardEl(),
    before: () => tutorialTickerCard(),
  },
  {
    html: HELP_CONTENT.watchlist,
    getAnchor: () => tutorialAnchor('watchlist', 'watchlist'),
    before: () => tutorialExpand('card-watchlist'),
  },
  {
    html: HELP_CONTENT.proxy,
    getAnchor: () => tutorialAnchor('proxy', 'proxy'),
    before: () => tutorialExpand('card-proxy'),
  },
  {
    html: HELP_CONTENT.heatmap,
    getAnchor: () => tutorialAnchor('heatmap', 'heatmap'),
    before: () => tutorialExpand('card-heatmap'),
  },
  {
    html: HELP_CONTENT.scorecard,
    getAnchor: () => tutorialAnchor('scorecard', 'scorecard'),
    before: () => tutorialExpand('card-scorecard'),
  },
  {
    html: 'That’s the app. Tap a pill, hit ANALYZE, and let the gates do the work — everything else here just supports that call. Come back to <b>▶ Run Tutorial</b>, right here in the Glossary, anytime you want to see this again.',
    getAnchor: () => tutorialGlossaryAnchor(),
    before: () => tutorialExpand('card-glossary'),
  },
];

async function runTutorialStep(index: number): Promise<void> {
  if (index >= TUTORIAL_STEPS.length) { rolodex.endTutorial(); return; }
  rolodex.setTutorialBusy(true);
  const step = TUTORIAL_STEPS[index];
  if (step.before) await step.before();
  // Measure only after the page has stopped moving -- a fixed delay was
  // too short on a real phone and left balloons where the card used to be.
  await new Promise((r) => setTimeout(r, TUTORIAL_STEP_SETTLE_MS));
  await rolodex.waitForScrollSettle();
  const anchor = step.getAnchor();
  if (!anchor || anchor.getBoundingClientRect().height === 0) { runTutorialStep(index + 1); return; } // skip a step whose anchor isn't on screen
  await rolodex.revealForTutorial(anchor);
  rolodex.openTutorialBalloon(
    anchor,
    step.html,
    () => { runTutorialStep(index + 1); },
    () => { rolodex.resetSwipeDemoCard(); },
  );
}
async function startTutorial(): Promise<void> {
  localStorage.setItem('tv_tutorial_seen_pro', '1');
  // From the Glossary button or the first run alike: close everything,
  // go to the top, then start at the Gate.
  await rolodex.resetForTutorial();
  runTutorialStep(0);
}
(window as any).startTutorial = startTutorial;

// ── init ────────────────────────────────────────────────────────────
function initApp(): void {
  cleanLS();
  document.getElementById('ticker-count')!.textContent = 'CRF · ' + watchlist.length + ' TICKERS';
  onPrefsChange(function () {
    refreshRoloCards(); renderMarketTs();
    refreshTickerLinks(document.getElementById('gateGrid'));
    refreshTickerLinks(gateMarquee);
  });
  fetchMarket();
  rolodex.sizeGateSpacer();
  renderRolodexFromWatchlist();
  renderTrackRecord();
  initDialAudit({ API_URL: API_URL, authH: authH, addSecret: addSecret,
    isSignedIn: function () { return !!(sbSession && sbSession.token); },
    isDragging: function () { return dialDragging; } }, refreshDialAudit);
  renderDialCard();
  refreshDialAudit();
  setTimeout(fetchCreditStatus, 2000);
  // New-user tutorial -- fires once per browser (a tier-scoped flag, so a
  // Starter user who upgrades to Pro still sees Pro's own walkthrough even
  // if they already saw Starter's). Delayed to give the initial card/gate
  // render a moment to settle before anchoring the first balloon.
  setTimeout(function () { if (!localStorage.getItem('tv_tutorial_seen_pro')) startTutorial(); }, 900);
  setInterval(function () {
    fetchMarket();
    var proxyCard = document.querySelector('.card[data-card="proxy"]');
    if (proxyCard && proxyCard.classList.contains('expanded')) renderProxyExplorer();
    var heatCard = document.querySelector('.card[data-card="heatmap"]');
    if (heatCard && heatCard.classList.contains('expanded')) renderHeatMap();
  }, 4 * 60 * 1000);
  enforceMarketState();
  setInterval(enforceMarketState, 60 * 1000);
  startLiveRefresh({
    API_URL, authH, addSecret, isMarketClosed,
    getSymbols: () => watchlist.slice(),
    applyPrices: applyLivePrices,
    fullRefresh: liveFullRefresh,
    fullRefreshMs: 1 * 60 * 1000,
  });
  if (sbSession && sbSession.email) {
    var pb = document.getElementById('profile-btn'); if (pb) pb.textContent = sbSession.email.charAt(0).toUpperCase();
    var pme = document.getElementById('profile-menu-email-text'); if (pme) pme.textContent = sbSession.email;
  }
}

async function checkTierAccess(session: any): Promise<boolean> {
  var expectedTier = 'pro';
  var err = document.getElementById('auth-error');
  if (session.tier !== expectedTier) {
    if (err) {
      (err as HTMLElement).style.color = 'var(--amber)';
      if (session.tier === 'free') {
        err.textContent = session.hasSubscribed
          ? 'Your PRO subscription is no longer active. Redirecting to free tier...'
          : 'No active PRO subscription. Redirecting to free tier...';
      } else {
        err.textContent = 'Redirecting to your ' + session.tier.toUpperCase() + ' tier...';
      }
    }
    setTimeout(function () {
      if (session.redirectUrl) { window.location.href = session.redirectUrl; }
      else { window.location.href = 'https://tradetribunal.app/'; }
    }, 1500);
    return false;
  }
  initWatchlistSync({ API_URL: API_URL, authH: authH, addSecret: addSecret });
  onWatchlistSave(function () { schedulePushWatchlist(); renderRolodexFromWatchlist(); });
  onTickersAdded(function () { rolodex.goRolo(0); });
  await pullWatchlistFromServer();
  initTrackRecordSync({ API_URL: API_URL, authH: authH, addSecret: addSecret });
  await pullTrackRecordFromServer();
  showScreen('app-root'); initApp();
  return true;
}

async function checkAuth(): Promise<void> {
  // Renews an expired access token via the stored refresh token, so one
  // sign-in lasts 24h instead of Supabase's 1h token lifetime.
  var stored = await ensureFreshSession(API_URL);
  if (!stored) { showScreen('auth-screen'); bindAuthEvents(); return; }
  sbSession = stored;
  startSessionKeepAlive(API_URL, function (s) { if (s) sbSession = s; });
  try {
    var r = await fetch(API_URL + '/auth/me?supabase_token=' + encodeURIComponent(stored.token));
    if (r.ok) {
      var fresh = await r.json();
      if (fresh.tier) {
        stored.tier = fresh.tier;
        stored.hasSubscribed = !!fresh.hasSubscribed;
        var URLS: Record<string, string> = { free: 'https://tradetribunal.app/', starter: 'https://tradetribunal.app/starter/', pro: 'https://tradetribunal.app/pro/', shark: 'https://tradetribunal.app/shark/' };
        stored.redirectUrl = URLS[fresh.tier] || URLS.free;
        storeSession(stored);
        sbSession = stored;
      }
    }
  } catch (e) { }
  checkTierAccess(stored);
  bindAuthEvents();
  // sbSession is guaranteed set here (the early-return above covers the
  // no-session/invalid-session case) -- ping only once we have a real
  // token, so device_visits.user_email is always populated for a
  // returning signed-in visitor instead of racing ahead of checkAuth()
  // and going out with no credential at all (Starter/Pro ship no
  // fallback tier secret the way Free does -- there is no legitimate
  // anonymous ping to send here).
  pingDeviceVisit({ API_URL: API_URL, authH: authH, addSecret: addSecret });
}

initWatchlist({ defaultTickers: ['SMMT', 'VCYT', 'TWST', 'IMVT', 'IREN', 'ALAB', 'MU'], maxTickers: 999, upgradeMessage: 'Pro supports unlimited tickers already — this cap should never be hit.' });
initTickerCache({ API_URL: API_URL, authH: authH, addSecret: addSecret });

rolodex.initRolodex({
  scroller: scroller,
  gateCard: document.getElementById('gateCard') as HTMLElement,
  gateFullOverlay: document.getElementById('gateFullOverlay') as HTMLElement,
  gateSpacer: document.getElementById('gateSpacer') as HTMLElement,
  gateMarquee: gateMarquee,
  listHead: document.getElementById('listHead') as HTMLElement,
  roloIndex: roloIndex,
  roloStage: roloStage,
}, {
  getWatchlist: cardWindow,
  onActivate: (sym) => {
    const state = tickerState.get(sym);
    if (state && !state.result && !state.analyzing) { snapOnAnalyze.add(sym); analyzeOne(sym); }
  },
  onDeleteConfirmed: deleteActiveTicker,
  // Landscape-only: collapse the header once the Gate docks, to reclaim
  // vertical space on a short landscape viewport. See shared/rolodex.ts's
  // own comment on onGateDockChange for why this is a different, safer
  // mechanism than the Aug 16, 2026 scroll-hide header this app already
  // tried and reverted.
  onGateDockChange: (docked) => {
    if (rolodex.isLandscapeMode()) document.body.classList.toggle('header-collapsed', docked);
  },
});
rolodex.initHelpBalloons(HELP_CONTENT, jumpToGlossaryTerm);
rolodex.initLandscapeMode({
  hud: document.getElementById('landscapeHud') as HTMLElement,
  ribbon: document.getElementById('utilityRibbon') as HTMLElement,
  pane: document.getElementById('utilityPane') as HTMLElement,
  empty: document.getElementById('utilityEmpty') as HTMLElement,
}, expandCard);

checkAuth();

document.getElementById('analyzeAllBtn')!.addEventListener('click', analyzeAll);
initRatePrompt();
document.getElementById('importBtn')!.addEventListener('click', addTickers);
document.getElementById('exportCsvBtn')!.addEventListener('click', () => exportWatchlistCSV(document.getElementById('exportCsvBtn') as HTMLButtonElement));
document.getElementById('clearTrackBtn')!.addEventListener('click', () => { clearLog(); });
document.getElementById('agitatorCheckBtn')!.addEventListener('click', runAgitatorCheck);
document.getElementById('agitator-clear')!.addEventListener('click', () => {
  var qEl = document.getElementById('agitator-query') as HTMLInputElement;
  qEl.value = '';
  qEl.focus();
});
document.getElementById('agitator-query')!.addEventListener('keydown', (e: KeyboardEvent) => {
  if (e.key === 'Enter') { e.preventDefault(); runAgitatorCheck(); }
});
document.getElementById('compact-sort-btn')!.addEventListener('click', toggleCompactSort);
document.getElementById('proxy-sort-level')!.addEventListener('click', () => setProxySort('level'));
document.getElementById('proxy-sort-coherence')!.addEventListener('click', () => setProxySort('coherence'));
document.getElementById('proxy-refresh-btn')!.addEventListener('click', (e) => { e.stopPropagation(); refreshProxyExplorer(); });
document.getElementById('heatmap-refresh-btn')!.addEventListener('click', (e) => { e.stopPropagation(); refreshHeatMap(); });

declare global {
  interface Window {
    authLogout: typeof authLogout;
    toggleProfileMenu: typeof toggleProfileMenu;
    jumpToAbout: typeof jumpToAbout;
    setDialPosition: typeof setDialPosition;
    retryWithEarningsHoldThrough: typeof retryWithEarningsHoldThrough;
  }
}
window.authLogout = authLogout;
window.toggleProfileMenu = toggleProfileMenu;
window.jumpToAbout = jumpToAbout;
window.setDialPosition = setDialPosition;
window.retryWithEarningsHoldThrough = retryWithEarningsHoldThrough;
