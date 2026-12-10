// Builds data/game-details/<season>.json: extra details for each pool game, shown on the game page.
// Sources: nflverse games.csv (rest days, starting QBs, closing lines, OT, records going in),
// ESPN game summary + odds (quarter scores, team stats, leaders, officials, TV, opening/closing lines),
// Open-Meteo archive (weather in words at kickoff).
// Incremental: games already in the output with quarter scores are skipped. Pass --all to rebuild everything.
// Usage: node scripts/build-game-details.mjs [--all] [--cache <dir>]
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const OUT_DIR = path.join(ROOT, "data", "game-details");
const args = process.argv.slice(2);
const ALL = args.includes("--all");
const CACHE = args.includes("--cache") ? args[args.indexOf("--cache") + 1] : null;
if (CACHE) fs.mkdirSync(CACHE, { recursive: true });

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function getJson(url, cacheKey) {
  const file = CACHE && cacheKey ? path.join(CACHE, cacheKey.replace(/[^\w.-]/g, "_") + ".json") : null;
  if (file && fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8"));
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(url, { headers: { "user-agent": "fbp-stats game details" } });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`${res.status}`);
      const data = await res.json();
      if (file) fs.writeFileSync(file, JSON.stringify(data));
      return data;
    } catch (error) { if (attempt === 3) { console.warn("fetch failed", url, error.message); return null; } await sleep(1000 * (attempt + 1)); }
  }
}
async function getText(url) { const res = await fetch(url); if (!res.ok) throw new Error(`${res.status} ${url}`); return res.text(); }
async function pool(items, size, fn) { let i = 0; await Promise.all(Array.from({ length: size }, async () => { while (i < items.length) { const item = items[i++]; await fn(item); } })); }

// ---------- nflverse ----------
function parseCsv(text) {
  const lines = text.trim().split(/\r?\n/), head = lines[0].split(",");
  return lines.slice(1).map(line => { const cells = []; let cur = "", q = false; for (const ch of line) { if (ch === '"') q = !q; else if (ch === "," && !q) { cells.push(cur); cur = ""; } else cur += ch; } cells.push(cur); return Object.fromEntries(head.map((h, k) => [h, cells[k] ?? ""])); });
}
const nfl = parseCsv(await getText("https://raw.githubusercontent.com/nflverse/nfldata/master/data/games.csv"));
const nflById = new Map(nfl.map(g => [g.game_id, g]));
// Team record going into each game (regular season record; playoff games also get the playoff record so far)
const recordBefore = new Map();
{
  const bySeason = new Map();
  nfl.forEach(g => { if (!bySeason.has(g.season)) bySeason.set(g.season, []); bySeason.get(g.season).push(g); });
  bySeason.forEach(games => {
    games.sort((a, b) => (a.gameday + a.gametime).localeCompare(b.gameday + b.gametime));
    const rec = new Map(); const r = (t, ph) => { const key = `${t}|${ph}`; if (!rec.has(key)) rec.set(key, [0, 0, 0]); return rec.get(key); };
    const fmt = x => `${x[0]}-${x[1]}${x[2] ? `-${x[2]}` : ""}`;
    games.forEach(g => {
      const ph = g.game_type === "REG" ? "reg" : "post";
      const show = t => ph === "reg" ? fmt(r(t, "reg")) : `${fmt(r(t, "reg"))}${r(t, "post").some(Boolean) ? `, ${fmt(r(t, "post"))} playoffs` : ""}`;
      recordBefore.set(g.game_id, { away: show(g.away_team), home: show(g.home_team) });
      if (g.away_score === "" || g.home_score === "") return;
      const a = Number(g.away_score), h = Number(g.home_score);
      const ra = r(g.away_team, ph), rh = r(g.home_team, ph);
      if (a > h) { ra[0]++; rh[1]++; } else if (h > a) { rh[0]++; ra[1]++; } else { ra[2]++; rh[2]++; }
    });
  });
}

// ---------- weather ----------
const WMO = { 0: "Clear", 1: "Mostly clear", 2: "Partly cloudy", 3: "Overcast", 45: "Fog", 48: "Freezing fog", 51: "Light drizzle", 53: "Drizzle", 55: "Heavy drizzle", 56: "Freezing drizzle", 57: "Freezing drizzle", 61: "Light rain", 63: "Rain", 65: "Heavy rain", 66: "Freezing rain", 67: "Freezing rain", 71: "Light snow", 73: "Snow", 75: "Heavy snow", 77: "Snow grains", 80: "Rain showers", 81: "Rain showers", 82: "Heavy rain showers", 85: "Snow showers", 86: "Heavy snow showers", 95: "Thunderstorms", 96: "Thunderstorms with hail", 99: "Thunderstorms with hail" };
const STATES = { AL: "Alabama", AZ: "Arizona", CA: "California", CO: "Colorado", FL: "Florida", GA: "Georgia", IL: "Illinois", IN: "Indiana", LA: "Louisiana", MA: "Massachusetts", MD: "Maryland", MI: "Michigan", MN: "Minnesota", MO: "Missouri", NC: "North Carolina", NJ: "New Jersey", NV: "Nevada", NY: "New York", OH: "Ohio", PA: "Pennsylvania", TN: "Tennessee", TX: "Texas", WA: "Washington", WI: "Wisconsin", DC: "District of Columbia" };
const geoCache = new Map();
async function geocode(city, state, country) {
  const key = `${city}|${state}|${country}`;
  if (geoCache.has(key)) return geoCache.get(key);
  const data = await getJson(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=20&language=en`, `geo_${key}`);
  const results = data?.results || [];
  const want = STATES[state] || state;
  const usa = !country || /usa|united states/i.test(country);
  const hit = results.find(r => usa ? r.country_code === "US" && (!want || r.admin1 === want) : (r.country || "").toLowerCase() === String(country).toLowerCase() || r.admin1 === state) || results.find(r => usa ? r.country_code === "US" : true);
  const loc = hit ? { lat: hit.latitude, lon: hit.longitude } : null;
  geoCache.set(key, loc);
  return loc;
}
const wxCache = new Map();
async function weatherWords(loc, kickoffUtc) {
  if (!loc || !kickoffUtc) return "";
  const day = kickoffUtc.slice(0, 10), end = new Date(Date.parse(kickoffUtc) + 5 * 3600e3).toISOString().slice(0, 10);
  const key = `${loc.lat},${loc.lon}|${day}|${end}`;
  if (!wxCache.has(key)) wxCache.set(key, getJson(`https://archive-api.open-meteo.com/v1/archive?latitude=${loc.lat}&longitude=${loc.lon}&start_date=${day}&end_date=${end}&hourly=weather_code,precipitation&timezone=GMT`, `wx_${key}`));
  const data = await wxCache.get(key);
  const times = data?.hourly?.time || [], codes = data?.hourly?.weather_code || [];
  const start = times.indexOf(kickoffUtc.slice(0, 13) + ":00");
  if (start < 0 || codes[start] == null) return "";
  const window = codes.slice(start, start + 4).filter(c => c != null);
  const first = WMO[codes[start]] || "";
  const wet = window.filter(c => c >= 51).sort((a, b) => b - a)[0];
  return wet != null && codes[start] < 51 ? `${first}, ${(WMO[wet] || "").toLowerCase()} during the game` : first;
}

// ---------- ESPN ----------
const etTime = iso => new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " ET";
const statOf = (team, name) => team?.statistics?.find(s => s.name === name)?.displayValue ?? "";
function leaderOf(block, name) { const x = block?.leaders?.find(l => l.name === name)?.leaders?.[0]; return x ? { n: x.athlete?.displayName || "", v: x.displayValue || "" } : null; }
function oddsLine(side) { return side?.pointSpread?.american ?? ""; }

async function details(game) {
  const out = {};
  const nv = nflById.get(game.sourceGameId);
  const awayAbbr = game.officialAway || game.away, homeAbbr = game.officialHome || game.home;
  if (nv) {
    if (nv.away_rest) out.rest = { away: Number(nv.away_rest), home: Number(nv.home_rest) };
    if (nv.away_qb_name || nv.home_qb_name) out.qb = { away: nv.away_qb_name, home: nv.home_qb_name };
    out.ot = nv.overtime === "1";
    const rec = recordBefore.get(nv.game_id); if (rec) out.rec = rec;
    if (nv.total_line || nv.away_moneyline) out.nfl = { spread: nv.spread_line !== "" ? Number(nv.spread_line) : null, total: nv.total_line !== "" ? Number(nv.total_line) : null, mlAway: nv.away_moneyline !== "" ? Number(nv.away_moneyline) : null, mlHome: nv.home_moneyline !== "" ? Number(nv.home_moneyline) : null };
  }
  const id = game.espnEventId;
  if (id) {
    const s = await getJson(`https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event=${id}`, `sum_${id}`);
    const comp = s?.header?.competitions?.[0];
    if (comp) {
      const side = ha => comp.competitors.find(c => c.homeAway === ha);
      const qa = side("away")?.linescores?.map(l => Number(l.displayValue ?? l.value)), qh = side("home")?.linescores?.map(l => Number(l.displayValue ?? l.value));
      if (qa?.length) out.q = { away: qa, home: qh };
      if (qa?.length > 4) out.ot = true;
      if (comp.date) { out.ko = etTime(comp.date); out.koUtc = comp.date; }
      const tv = (comp.broadcasts || []).map(b => b.media?.shortName).filter(Boolean);
      if (tv.length) out.tv = [...new Set(tv)].join(" · ");
    }
    const crew = (s?.gameInfo?.officials || []).sort((a, b) => (a.order || 0) - (b.order || 0)).map(o => [o.position?.displayName || "", o.displayName || o.fullName || ""]);
    const ORDER = ["Referee", "Umpire", "Down Judge", "Head Linesman", "Line Judge", "Field Judge", "Side Judge", "Back Judge", "Replay Official"];
    crew.sort((a, b) => (ORDER.indexOf(a[0]) + 1 || 99) - (ORDER.indexOf(b[0]) + 1 || 99));
    if (crew.length) out.crew = crew;
    const box = s?.boxscore?.teams || [];
    const ts = abbr => { const t = box.find(x => x.team?.abbreviation === abbr) || null; return t && { yds: statOf(t, "totalYards"), pass: statOf(t, "netPassingYards"), rush: statOf(t, "rushingYards"), to: statOf(t, "turnovers"), top: statOf(t, "possessionTime"), pen: statOf(t, "totalPenaltiesYards"), fd: statOf(t, "firstDowns"), third: statOf(t, "thirdDownEff") }; };
    const espnAbbr = ha => comp?.competitors?.find(c => c.homeAway === ha)?.team?.abbreviation;
    const ea = espnAbbr("away"), eh = espnAbbr("home");
    if (box.length) out.ts = { away: ts(ea), home: ts(eh) };
    const lb = abbr => (s?.leaders || []).find(l => l.team?.abbreviation === abbr);
    if (s?.leaders?.length) out.lead = Object.fromEntries([["away", ea], ["home", eh]].map(([k, abbr]) => [k, { pass: leaderOf(lb(abbr), "passingYards"), rush: leaderOf(lb(abbr), "rushingYards"), rec: leaderOf(lb(abbr), "receivingYards") }]));
    const pc = s?.pickcenter?.[0];
    const odds = await getJson(`https://sports.core.api.espn.com/v2/sports/football/leagues/nfl/events/${id}/competitions/${id}/odds`, `odds_${id}`);
    const it = (odds?.items || []).find(x => x.awayTeamOdds?.open || x.awayTeamOdds?.close) || null;
    if (it) {
      const ml = (o, k) => o?.[k]?.moneyLine?.american ?? null;
      const tot = (k) => it[k]?.total?.american ?? it[k]?.total?.alternateDisplayValue ?? null;
      const fav = k => { const a = oddsLine(it.awayTeamOdds?.[k]); const h = oddsLine(it.homeTeamOdds?.[k]); if (!a && !h) return ""; if (String(a).startsWith("-")) return `${ea} ${a}`; if (String(h).startsWith("-")) return `${eh} ${h}`; return "Pick'em"; };
      out.odds = { by: it.provider?.name || "", open: { spread: fav("open"), total: String(tot("open") ?? "").replace(/^[ou]/, ""), mlAway: ml(it.awayTeamOdds, "open"), mlHome: ml(it.homeTeamOdds, "open") }, close: { spread: fav("close"), total: String(tot("close") ?? "").replace(/^[ou]/, ""), mlAway: ml(it.awayTeamOdds, "close"), mlHome: ml(it.homeTeamOdds, "close") } };
    } else if (pc) {
      out.odds = { by: pc.provider?.name || "", close: { spread: pc.details || "", total: pc.overUnder ?? "", mlAway: pc.awayTeamOdds?.moneyLine ?? null, mlHome: pc.homeTeamOdds?.moneyLine ?? null } };
    }
    out.teams = { away: ea || awayAbbr, home: eh || homeAbbr };
  }
  // weather in words
  const indoor = /dome|closed/i.test(nv?.roof || game.roof || "");
  const loc = game.city ? await geocode(game.city, game.state, game.country) : null;
  const words = await weatherWords(loc, out.koUtc || (nv ? null : null));
  if (words) out.w = indoor ? `${/closed/i.test(nv?.roof || game.roof || "") ? "Roof closed" : "Dome"} (outside: ${words.toLowerCase()})` : words;
  else if (indoor) out.w = /closed/i.test(nv?.roof || game.roof || "") ? "Roof closed" : "Dome";
  delete out.koUtc;
  return out;
}

// ---------- main ----------
const games = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "games.json"), "utf8")).filter(g => g.gameStatus !== "canceled" && g.homeScore != null);
fs.mkdirSync(OUT_DIR, { recursive: true });
const bySeason = new Map();
games.forEach(g => { if (!bySeason.has(g.season)) bySeason.set(g.season, []); bySeason.get(g.season).push(g); });
let done = 0, fetched = 0;
const ONLY = args.includes("--season") ? args[args.indexOf("--season") + 1] : null;
for (const [season, list] of [...bySeason].sort()) {
  if (ONLY && season !== ONLY) continue;
  const file = path.join(OUT_DIR, `${season}.json`);
  const existing = !ALL && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  const todo = list.filter(g => ALL || !existing[g.gameId]?.q);
  if (!todo.length) continue;
  await pool(todo, 8, async g => { existing[g.gameId] = await details(g); fetched++; if (++done % 100 === 0) console.log(`${done} games…`); });
  const sorted = Object.fromEntries(Object.keys(existing).sort().map(k => [k, existing[k]]));
  fs.writeFileSync(file, JSON.stringify(sorted));
  console.log(`${season}: ${todo.length} updated, ${Object.keys(sorted).length} total`);
}
console.log(`done, ${fetched} games fetched`);
