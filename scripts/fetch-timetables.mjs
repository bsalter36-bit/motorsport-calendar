// Fetches published timetables for events starting in the next few days, so the live badge
// ("SS4 Live", "Qualifying in 12 min") works without anyone typing times in.
// GitHub runs this after building the site, twice a day and on every upload. It writes _site/timetables.json,
// which the app loads. It never stops the site publishing: anything it can't fetch is listed in the log.
//
// Sources: formula1.com, fiaformula2.com and fiaformula3.com (official session times). eWRC itinerary pages for
// rallies are supported but switched off, because eWRC turns automatic requests away (see EWRC_ENABLED). Only times a page visibly publishes are used: anything shown as TBC is skipped,
// and every timetable passes the same checks as hand-entered ones. Hand-entered timetables in index.html always win.
import { readFileSync, writeFileSync, mkdirSync, existsSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const OUT = join(ROOT, '_site');
const DAYS_AHEAD = 10;   // look for timetables of events starting within this many days
// eWRC's bot protection turned these requests away (HTTP 403, 5 December 2026), so rallies aren't fetched:
// their timetables are added by hand. Set to true only if eWRC starts allowing it.
const EWRC_ENABLED = process.env.TT_EWRC === '1';
const UA = 'MotorsportCalendarTimetables/1.0 (+https://github.com/bsalter36-bit/motorsport-calendar)';
// The test suite points these at saved pages; GitHub uses the real sites
const BASE = {
  F1: process.env.TT_F1_BASE || 'https://www.formula1.com',
  F2: process.env.TT_F2_BASE || 'https://www.fiaformula2.com',
  F3: process.env.TT_F3_BASE || 'https://www.fiaformula3.com',
  EWRC: process.env.TT_EWRC_BASE || 'https://ewrc-results.com',
};
const repo = (process.env.GITHUB_REPOSITORY || 'bsalter36-bit/motorsport-calendar').split('/');
const PREVIOUS = process.env.TT_PREVIOUS_URL || `https://${repo[0]}.github.io/${repo[1]}/timetables.json`;
// GitHub keeps the last good file between runs (see publish.yml), so a fallback doesn't depend on the live site
const PREVIOUS_FILE = process.env.TT_PREVIOUS_FILE || join(ROOT, '.timetables-cache', 'timetables.json');
// The whole fetch stops after this long; anything not reached keeps its earlier copy
const BUDGET = Number(process.env.TT_BUDGET_SECONDS ?? 240);
const DEADLINE = Date.now() + (Number.isFinite(BUDGET) && BUDGET >= 0 ? BUDGET : 240) * 1000;
const outOfTime = () => Date.now() > DEADLINE;
const TODAY = process.env.TT_TODAY || new Date().toISOString().slice(0, 10);

// ---------- Read the events out of index.html (same approach as build-calendars.mjs) ----------
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
function block(name) {
  const start = html.indexOf(`const ${name} = `);
  if (start < 0) throw new Error(`Couldn't find ${name} in index.html`);
  let i = html.indexOf('{', start), depth = 0, inStr = null;
  for (let j = i; j < html.length; j++) {
    const ch = html[j];
    if (inStr) { if (ch === '\\') j++; else if (ch === inStr) inStr = null; continue; }
    if (ch === '"' || ch === "'" || ch === '`') inStr = ch;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return new Function(`return (${html.slice(i, j + 1)});`)();
  }
  throw new Error(`Couldn't read ${name}`);
}
const SERIES_TZ = block('SERIES_TZ');
const EVENTS = JSON.parse(html.match(/const BUILT_IN = (\[.*?\]);\n/s)[1]);

// ---------- Small helpers ----------
const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const realDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
const validTz = tz => { try { new Intl.DateTimeFormat('en-GB', { timeZone: tz }); return true; } catch { return false; } };
const hhmm = iso => iso.slice(11, 16);
const decode = s => s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (m, n) => String.fromCharCode(+n));
const pageCache = new Map();
async function getPage(url) {
  if (pageCache.has(url)) return pageCache.get(url);
  const p = (async () => {
    const r = await fetch(url, { headers: { 'user-agent': UA, accept: 'text/html,application/json' }, signal: AbortSignal.timeout(20000) });
    const text = await r.text();
    if (r.status === 403 || r.status === 429 || /<title>Just a moment|cf-chl-|challenge-platform/i.test(text)) throw new Error(`blocked by the site (HTTP ${r.status})`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return text;
  })();
  pageCache.set(url, p);
  return p;
}

// The same rules the app and the build use for a timetable
const ENTRY = /^(\d{4}-\d{2}-\d{2}) (\d{2}):(\d{2})(?:-(\d{2}):(\d{2}))? ([A-Za-z0-9][A-Za-z0-9 ]{0,23})$/;
function checkTimetable(text, tz, e) {
  if (!tz || !validTz(tz)) return `no valid time zone (${tz || 'none'})`;
  const parts = text.split(';').map(s => s.trim()).filter(Boolean);
  if (!parts.length) return 'no entries';
  let prev = '';
  for (const p of parts) {
    const m = p.match(ENTRY);
    if (!m || !realDate(m[1]) || +m[2] > 23 || +m[3] > 59 || (m[4] && (+m[4] > 23 || +m[5] > 59))) return `entry "${p}" isn't valid`;
    if (m[1] < addDays(e.startDate, -1) || m[1] > addDays(e.endDate || e.startDate, 1)) return `entry "${p}" is outside the event's dates`;
    if (/^finish$/i.test(m[6].trim()) && m[4]) return `entry "${p}": Finish takes one time`;
    const at = `${m[1]} ${m[2]}:${m[3]}`;
    if (at < prev) return `entries aren't in time order ("${p}")`;
    prev = at;
  }
  return null;
}

// ---------- F1, F2 and F3: official round pages ----------
// Each round page carries the sessions twice: in its structured data (exact UTC times, but placeholders while
// the times are unpublished) and in the visible schedule (times, or "TBC"). A session is only used when the
// visible schedule shows its time and that time matches the structured data.
function weekendData(page) {
  const lds = [...page.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => { try { return JSON.parse(m[1]); } catch { return null; } });
  return lds.flatMap(j => (Array.isArray(j) ? j : [j])).find(j => j && Array.isArray(j.subEvent)) || null;
}
function sessionsFromPage(page) {
  const ev = weekendData(page);
  if (!ev) return { error: 'no session list on the page' };
  const subs = ev.subEvent.map(s => ({ name: String(s.name || '').split(' - ')[0].trim(), start: s.startDate, end: s.endDate }));
  const shown = [];
  for (const m of page.matchAll(/>([^<>]{1,40})<\/span><span class="min-w-\[150px\] flex">/g)) {
    const close = page.indexOf('</li>', m.index), rest = page.slice(m.index, close < 0 ? undefined : close);
    shown.push({ name: decode(m[1]).trim(), times: [...rest.matchAll(/<time[^>]*>\s*(\d{2}:\d{2})\s*<\/time>/g)].map(t => t[1]), tbc: />\s*TBC\s*</i.test(rest) });
  }
  if (!subs.length) return { error: 'no sessions listed' };
  if (shown.length !== subs.length) return { error: `the page layout looks different (${shown.length} sessions shown, ${subs.length} listed)` };
  const entries = [];
  for (let i = 0; i < subs.length; i++) {
    const s = subs[i], v = shown[i];
    if (v.tbc || !v.times.length) return { notYet: `${v.name || s.name} is still TBC` };
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s.start || '') || v.times[0] !== hhmm(s.start)) return { error: `${v.name} time doesn't match the page's own data` };
    const endOk = v.times.length >= 2 && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s.end || '') && v.times[1] === hhmm(s.end);
    const name = (v.name || s.name).replace(/^Sprint Race$/i, 'Sprint').replace(/^Feature Race$/i, 'Feature').replace(/[^A-Za-z0-9 ]/g, '').trim().slice(0, 24);
    entries.push(`${s.start.slice(0, 10)} ${hhmm(s.start)}${endOk ? '-' + hhmm(s.end) : ''} ${name}`);
  }
  return { stages: entries.join('; '), tz: 'UTC' };
}
async function circuitTimetable(e) {
  const base = BASE[e.catCode], year = e.startDate.slice(0, 4);
  let season;
  try { season = await getPage(`${base}/en/racing/${year}`); }
  catch (err) { if (/HTTP 404/.test(err.message)) return { notYet: `no ${year} season page yet` }; throw err; }
  const links = [...new Set([...season.matchAll(new RegExp(`href="(/en/racing/${year}/[a-z0-9-]+)"`, 'g'))].map(m => m[1]))];
  if (!links.length) return { error: 'no round pages listed for the season' };
  let failed = 0;
  for (const link of links) {
    if (outOfTime()) return { error: 'ran out of time before reaching this round' };
    let page;
    try { page = await getPage(base + link); } catch { failed++; continue; }
    const ev = weekendData(page);
    const first = ev && ev.subEvent.map(s => String(s.startDate || '').slice(0, 10)).filter(realDate).sort()[0];
    if (!first || first < addDays(e.startDate, -1) || first > e.endDate) continue;
    return { ...sessionsFromPage(page), source: base + link };
  }
  // Round pages that wouldn't load could include this one, so don't call it unpublished
  if (failed) return { error: `${failed} of ${links.length} round pages couldn’t be read` };
  return { notYet: /\btest\b/i.test(e.label) ? 'test days aren’t on the round pages' : 'no round page for these dates yet' };
}

// ---------- Rallies: eWRC itinerary pages ----------
// The page's text, one item per line, like it reads on screen
function pageLines(page) {
  let s = page.replace(/<(script|style|svg|noscript|template)\b[\s\S]*?<\/\1>/gi, ' ');
  s = s.replace(/<[^>]+>/g, '\n');
  const raw = decode(s).split('\n').map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const lines = [];
  for (const x of raw) {   // put back together what the markup splits: "SS" + "4", "Saturday" + "5. 12."
    const last = lines[lines.length - 1];
    if (last === 'SS' && /^\d{1,2}[A-Z]?$/.test(x)) lines[lines.length - 1] = 'SS' + x;
    else if (/^(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day$/i.test(last || '') && /^\d{1,2}\. ?\d{1,2}\.$/.test(x)) lines[lines.length - 1] = `${last} ${x}`;
    else lines.push(x);
  }
  return lines;
}
const ITEM = /^(SS\d{1,2}[A-Z]?|lg_\w+|Shakedown\b|Start\b|Finish\b|Service\b|Regroup\b|Podium\b)/i;
const DAY = /^(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day (\d{1,2})\. ?(\d{1,2})\.$/i;
const TIME = /^\d{2}:\d{2}$/;
function itinerary(page, year) {
  const lines = pageLines(page);
  const first = lines.findIndex(l => DAY.test(l));
  if (first < 0) return { notYet: 'no itinerary on the page yet' };
  const from = Math.max(0, first - 12);   // a day's heading can sit just after its first item
  const to = lines.findIndex((l, i) => i > first && /^event total/i.test(l));
  let date = null, pending = null;
  const out = [];
  for (const t of lines.slice(from, to > first ? to : undefined)) {
    const d = t.match(DAY);
    if (d) { date = `${year}-${String(d[3]).padStart(2, '0')}-${String(d[2]).padStart(2, '0')}`; continue; }
    if (ITEM.test(t)) { pending = t; continue; }
    if (TIME.test(t) && pending) {   // each item's time follows it; the first time is rally (local) time
      if (date && /^SS\d/i.test(pending)) out.push(`${date} ${t} ${pending.toUpperCase().match(/^SS\d{1,2}[A-Z]?/)[0]}`);
      else if (date && /^(lg_harm_finish|Finish\b)/i.test(pending)) out.push(`${date} ${t} Finish`);
      pending = null;
    }
  }
  if (!out.some(x => /SS\d/.test(x))) return { notYet: 'no stage times published yet' };
  return { stages: out.join('; ') };
}
async function rallyTimetable(e) {
  if (!EWRC_ENABLED) return { skip: 'rally timetables are added by hand (eWRC blocks automatic requests)' };
  const m = String(e.timing || '').match(/ewrc-results\.com\/event\/([^/?#]+)/);
  if (!m) return { skip: 'no eWRC page linked' };
  const tz = e.tz || SERIES_TZ[e.catCode];
  if (!tz) return { error: 'needs a time zone (tz) in index.html' };
  const url = `${BASE.EWRC}/event/${m[1]}/itinerary`;
  return { ...itinerary(await getPage(url), e.startDate.slice(0, 4)), tz, source: url };
}

// An earlier copy is reused only if it is still well-formed and passes today's checks
const usable = (p, e) => !!p && typeof p.stages === 'string' && typeof p.tz === 'string' && !checkTimetable(p.stages, p.tz, e);

// ---------- Run ----------
const horizon = addDays(TODAY, DAYS_AHEAD);
const targets = EVENTS.filter(e => !e.stages && (e.endDate || e.startDate) >= TODAY && e.startDate <= horizon);

// The previous run's timetables: GitHub's saved copy first, then the live site (tried twice)
let previous = {}, previousFrom = 'none (first run, or both copies unavailable)';
try {
  if (existsSync(PREVIOUS_FILE)) { previous = JSON.parse(readFileSync(PREVIOUS_FILE, 'utf8')).items || {}; if (typeof previous !== 'object') previous = {}; previousFrom = 'GitHub’s saved copy'; }
} catch { previous = {}; }
if (previousFrom.startsWith('none')) {
  for (let attempt = 1; attempt <= 2 && previousFrom.startsWith('none'); attempt++) {
    try {
      const r = await fetch(PREVIOUS, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      previous = (await r.json()).items || {}; if (typeof previous !== 'object') previous = {};
      previousFrom = 'the live site';
    } catch { if (attempt === 1) await new Promise(ok => setTimeout(ok, 5000)); }
  }
}

const items = {}, log = [], counts = { added: 0, kept: 0, notYet: 0, skipped: 0, problem: 0 };
const reach = {};
let crashed = null;
try {
  for (const e of targets) {
    let res;
    try {
      res = outOfTime() ? { error: 'ran out of time before reaching this event' }
        : ['F1', 'F2', 'F3'].includes(e.catCode) ? await circuitTimetable(e)
        : e.catCode === 'BF2' ? { skip: 'BriSCA has no live timing' }
        : ['GB3', 'GB4', 'F4GB'].includes(e.catCode) ? { skip: 'no automatic timetable source for this series yet' }
        : await rallyTimetable(e);
    } catch (err) { res = { error: err.message }; }
    if (res.stages) {
      const bad = checkTimetable(res.stages, res.tz, e);
      if (bad) res = { error: `failed the timetable checks: ${bad}` };
    }
    if (res.stages) { items[e.id] = { stages: res.stages, tz: res.tz, source: res.source, fetched: new Date().toISOString() }; counts.added++; log.push(`ADDED    ${e.label}: ${res.stages.split(';').length} entries from ${res.source}`); continue; }
    const kept = usable(previous[e.id], e);
    if (kept) { items[e.id] = previous[e.id]; counts.kept++; }   // a hiccup today shouldn't lose a timetable found yesterday
    if (res.skip) counts.skipped++; else if (res.notYet) counts.notYet++; else counts.problem++;
    const status = res.skip ? 'SKIPPED ' : res.notYet ? 'NOT YET ' : 'PROBLEM ';
    log.push(`${status} ${e.label}: ${res.skip || res.notYet || res.error}${kept ? ' (kept the copy found earlier)' : ''}`);
  }
  // One light check per source, so it's clear whether each site lets GitHub in, even in weeks with nothing to fetch
  const firstRally = EVENTS.find(e => (e.endDate || e.startDate) >= TODAY && /ewrc-results\.com\/event\//.test(e.timing || ''));
  const probes = { F1: `${BASE.F1}/en/racing/${TODAY.slice(0, 4)}`, F2: `${BASE.F2}/en/racing/${TODAY.slice(0, 4)}`, F3: `${BASE.F3}/en/racing/${TODAY.slice(0, 4)}` };
  if (firstRally && EWRC_ENABLED) probes.eWRC = `${BASE.EWRC}/event/${firstRally.timing.match(/ewrc-results\.com\/event\/([^/?#]+)/)[1]}/itinerary`;
  for (const [name, url] of Object.entries(probes)) {
    if (outOfTime()) { reach[name] = 'not checked (out of time)'; continue; }
    try { await getPage(url); reach[name] = 'ok'; } catch (err) { reach[name] = err.message; }
  }
} catch (err) {
  // Something unexpected: still publish a valid file, holding every earlier timetable that still passes the checks
  crashed = err;
  for (const e of targets) { try { if (!items[e.id] && usable(previous[e.id], e)) items[e.id] = previous[e.id]; } catch { /* skip a copy that can't be checked */ } }
  log.push(`PROBLEM  the fetch stopped unexpectedly (${err.message}); earlier timetables were kept`);
  process.exitCode = 1;
}

mkdirSync(OUT, { recursive: true });
// The report goes in the file too, so what each run found (or couldn't) can be checked from the live site
writeFileSync(join(OUT, 'timetables.json'), JSON.stringify({ generated: new Date().toISOString(), from: TODAY, to: horizon, previousFrom, reach, counts, items, report: log.map(l => l.replace(/\s+/g, ' ')) }, null, 1) + '\n');
console.log(`Timetables for events between ${TODAY} and ${horizon}: ${Object.keys(items).length} of ${targets.length} found.`);
console.log('Earlier timetables came from: ' + previousFrom);
console.log('Sources reachable: ' + Object.entries(reach).map(([k, v]) => `${k} ${v}`).join(', '));
if (log.length) console.log('  ' + log.join('\n  '));

// A short table on the Actions run page, so a green tick with missing timetables is easy to spot
if (process.env.GITHUB_STEP_SUMMARY) {
  const row = (a, b) => `| ${a} | ${b} |`;
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, [
    `### Timetables for ${TODAY} to ${horizon}`,
    crashed ? `**The fetch stopped unexpectedly:** ${crashed.message}. Earlier timetables were kept.\n` : '',
    '| | |', '|---|---|',
    row('Events in range', targets.length),
    row('Fetched new', counts.added),
    row('Kept from earlier', counts.kept),
    row('Not published yet', counts.notYet),
    row('Skipped (no source)', counts.skipped),
    row('Problems', counts.problem),
    row('Earlier copy from', previousFrom),
    row('Sources reachable', Object.entries(reach).map(([k, v]) => `${k} ${v}`).join(', ') || 'not checked'),
    '', log.length ? '<details><summary>Every event</summary>\n\n' + log.map(l => '- ' + l.replace(/\s+/g, ' ')).join('\n') + '\n\n</details>' : '',
  ].join('\n') + '\n');
}
