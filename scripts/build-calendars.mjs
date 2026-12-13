// Builds the subscribable calendar files (calendars/*.ics) from the events inside index.html,
// and puts the whole website, with those files, into _site/ ready for GitHub Pages.
// GitHub runs this automatically on every upload. Nothing to run by hand.
import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const OUT = join(ROOT, '_site');
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');

// ---------- Read the data out of index.html ----------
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
const CHAMPIONSHIPS = block('CHAMPIONSHIPS');
const CHAMP_URLS = block('CHAMP_URLS');
const CHAMP_YEAR_URLS = block('CHAMP_YEAR_URLS');
const TIMING_URLS = block('TIMING_URLS');
const SERIES_TZ = block('SERIES_TZ');
const m = html.match(/const BUILT_IN = (\[.*?\]);\n/s);
if (!m) throw new Error("Couldn't find the events (BUILT_IN) in index.html");
const EVENTS = JSON.parse(m[1]);

// ---------- Check every event before anything is published ----------
const realDate = s => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;   // 2027-13-01 or 2027-02-31 fail here, without crashing
};
function prevDay(iso) { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); }
const problems = [], firstSeen = new Map();
EVENTS.forEach((e, i) => {
  const name = `${e.label || '(no name)'} [${e.id || 'no id'}]`;
  if (!e.id || !/^[a-z0-9-]{3,120}$/.test(e.id)) problems.push(`${name}: missing or badly formed id`);
  else if (firstSeen.has(e.id)) problems.push(`${name}: same id as event ${firstSeen.get(e.id) + 1}`);
  else firstSeen.set(e.id, i);
  if (!CHAMPIONSHIPS[e.catCode]) problems.push(`${name}: unknown championship "${e.catCode}"`);
  if (!e.label) problems.push(`${name}: no event name`);
  if (!realDate(e.startDate)) problems.push(`${name}: start date "${e.startDate}" isn't a real date`);
  if (e.endDate && !realDate(e.endDate)) problems.push(`${name}: end date "${e.endDate}" isn't a real date`);
  if (realDate(e.startDate) && realDate(e.endDate) && e.endDate < e.startDate) problems.push(`${name}: end date is before the start date`);
  if (!['confirmed', 'provisional', 'unconfirmed'].includes(e.status || 'confirmed')) problems.push(`${name}: unknown status "${e.status}"`);
  if (e.stages) {
    const tz = e.tz || SERIES_TZ[e.catCode];
    let tzOk = !!tz;
    try { if (tz) new Intl.DateTimeFormat('en-GB', { timeZone: tz }); } catch { tzOk = false; }
    if (!tzOk) problems.push(`${name}: timetable needs a valid time zone (tz), such as Europe/Paris`);
    let prev = '';
    for (const part of String(e.stages).split(';').map(s => s.trim().replace(/\s+/g, ' ')).filter(Boolean)) {
      const mm = part.match(/^(\d{4}-\d{2}-\d{2}) (\d{2}):(\d{2})(?:-(\d{2}):(\d{2}))? ([A-Za-z0-9][A-Za-z0-9 ]{0,23})$/);
      if (!mm || !realDate(mm[1]) || +mm[2] > 23 || +mm[3] > 59 || (mm[4] && (+mm[4] > 23 || +mm[5] > 59))) { problems.push(`${name}: timetable entry "${part}" should look like 2027-02-13 08:32 SS1, or 2027-03-13 15:00-16:00 Qualifying`); continue; }
      if (/^finish$/i.test(mm[6].trim()) && mm[4]) problems.push(`${name}: timetable entry "${part}": Finish takes one time, not a range`);
      if (mm[1] < prevDay(e.startDate) || mm[1] > nextDay(e.endDate || e.startDate)) problems.push(`${name}: timetable entry "${part}" is outside the event's dates`);
      const at = `${mm[1]} ${mm[2]}:${mm[3]}`;
      if (at < prev) problems.push(`${name}: timetable entries must be in time order ("${part}")`);
      prev = at;
    }
  }
  for (const k of ['url', 'info', 'timing']) if (e[k] && !/^https?:\/\/[^\s"<>]+$/i.test(e[k])) problems.push(`${name}: ${k} "${e[k]}" isn't a web address`);
});
if (problems.length) {
  console.error(`Not published: ${problems.length} event problem(s) in index.html. The live site keeps its previous version until these are fixed.\n  ` + problems.join('\n  '));
  process.exit(1);
}

// ---------- iCalendar helpers ----------
const STATUS = { confirmed: 'Confirmed', provisional: 'Provisional', unconfirmed: 'Unconfirmed' };
const esc = s => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const dateOnly = iso => iso.replace(/-/g, '');
function nextDay(iso) { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); }
// Lines longer than 75 bytes are folded, as the calendar standard requires
function fold(line) {
  const out = []; let cur = '', bytes = 0;
  for (const ch of line) {
    const b = Buffer.byteLength(ch);
    if (bytes + b > (out.length ? 74 : 75)) { out.push(cur); cur = ''; bytes = 0; }
    cur += ch; bytes += b;
  }
  out.push(cur);
  return out.join('\r\n ');
}
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const champUrl = e => (CHAMP_YEAR_URLS[e.catCode] || {})[e.startDate.slice(0, 4)] || CHAMP_URLS[e.catCode];

function vevent(e) {
  const c = CHAMPIONSHIPS[e.catCode];
  const status = e.status || 'confirmed';
  const summary = e.label + (status !== 'confirmed' ? ` (${status})` : '');
  const desc = [c.standalone ? 'Standalone event' : c.name, `Status: ${STATUS[status] || status}`];
  if (status === 'provisional') desc.push('On the championship’s provisional calendar, so the date could still change.');
  if (status === 'unconfirmed') desc.push('The date is announced, but no championship has confirmed it as a round yet.');
  if (e.note) desc.push(e.note);
  const timing = e.timing || TIMING_URLS[e.catCode];
  if (timing) desc.push(`Live timing: ${timing}`);
  if (e.url) desc.push(`Event website: ${e.url}`);
  if (e.info) desc.push(`More information: ${e.info}`);
  const link = e.url || e.info || champUrl(e);
  return [
    'BEGIN:VEVENT',
    `UID:${e.id}@motorsport-calendar`,
    `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${dateOnly(e.startDate)}`,
    `DTEND;VALUE=DATE:${dateOnly(nextDay(e.endDate || e.startDate))}`,
    `SUMMARY:${esc(summary)}`,
    `DESCRIPTION:${esc(desc.join('\n'))}`,
    ...(link ? [`URL:${link}`] : []),
    `CATEGORIES:${esc(c.name)}`,
    `STATUS:${status === 'confirmed' ? 'CONFIRMED' : 'TENTATIVE'}`,
    'TRANSP:TRANSPARENT',
    'END:VEVENT',
  ];
}
function calendar(name, colour, events) {
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Motorsport Calendar//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${esc(name)}`,
    `X-WR-CALDESC:${esc('From Motorsport Calendar. Updates automatically when dates change.')}`,
    ...(colour ? [`X-APPLE-CALENDAR-COLOR:${colour}`] : []),
    'REFRESH-INTERVAL;VALUE=DURATION:PT6H', 'X-PUBLISHED-TTL:PT6H',
    ...events.flatMap(vevent),
    'END:VCALENDAR',
  ];
  return lines.map(fold).join('\r\n') + '\r\n';
}

// ---------- Build the site ----------
rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, 'calendars'), { recursive: true });
const SKIP = new Set(['.git', '.github', 'scripts', '_site', 'node_modules']);
for (const f of readdirSync(ROOT)) if (!SKIP.has(f)) cpSync(join(ROOT, f), join(OUT, f), { recursive: true });

const sorted = [...EVENTS].sort((a, b) => a.startDate.localeCompare(b.startDate));
writeFileSync(join(OUT, 'calendars', 'all.ics'), calendar('Motorsport Calendar: all championships', null, sorted));
const summary = [`all.ics: ${sorted.length} events`];
for (const [code, c] of Object.entries(CHAMPIONSHIPS)) {
  const list = sorted.filter(e => e.catCode === code);
  writeFileSync(join(OUT, 'calendars', `${code.toLowerCase()}.ics`), calendar(c.name, c.colour, list));
  summary.push(`${code.toLowerCase()}.ics: ${list.length} events`);
}
console.log('Calendar files built:\n  ' + summary.join('\n  '));
