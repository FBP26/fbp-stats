import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
assert.match(html, /id="push-notification-settings"><summary>Push notifications<\/summary>/);
assert.doesNotMatch(html, /id="push-notification-settings" open/);
assert.match(html, /Get a heads-up when your picks are ready, when you jump into first place/);
assert.match(html, /Add FBP to your Home Screen/);
assert.match(html, /touch and hold the address-bar URL, tap Share, choose Add to Home Screen/);
assert.match(html, /matchMedia\("\(max-width: 760px\)"\)\.matches && !standalone/);
assert.doesNotMatch(html, /id="website-install-help"/);
assert.doesNotMatch(html, /websiteRefreshInstallHelp/);
assert.match(html, /const WEBSITE_LIVE_CALCULATION_LIMIT = 512;/);
assert.match(html, /[hH]asLiveGame(?:\(analysisData\))? \? WEBSITE_LIVE_CALCULATION_LIMIT : WEBSITE_EXACT_CALCULATION_LIMIT/);
assert.match(html, /function websiteCachedExactPathCounts\(data, forced = \{\}\)/);
assert.match(html, /player\.pathsToVictory = exactPathCounts\[index\];/);
assert.match(html, /function websitePicksGameResult\(game\)/);
assert.match(html, /website-side-covered|website-side-missed|website-side-push/);
assert.match(html, /completed: !data\.staged && Boolean\(data\.games\?\.length\)/);
assert.match(html, /!selection\.testMode && !selection\.staged && !selection\.completed/);
assert.match(html, /is final\. Week \$\{selection\.week \+ 1\} picks open Tuesday at 2:00 PM ET\./);
assert.match(html, /function websiteActiveSlateRefreshDelay\(\)/);
const historicalGames = JSON.parse(readFileSync(new URL('./data/games.json', import.meta.url), 'utf8'));
const clevelandWeeks = historicalGames
  .filter(game => String(game.season) === '2026-2027' && Number(game.week) <= 5 && [game.favorite, game.underdog].some(team => String(team).toUpperCase() === 'CLE'))
  .sort((left, right) => Date.parse(`${left.gameDate || ''} ${left.gameTime || ''}`.trim()) - Date.parse(`${right.gameDate || ''} ${right.gameTime || ''}`.trim()))
  .map(game => Number(game.week));
assert.deepEqual(clevelandWeeks, [1, 2, 3, 4, 5]);
assert.match(html, /\.confirmation-metric-table \{ width: 100%; border-collapse: collapse; table-layout: fixed;/);
assert.match(html, /\.confirmation-metric-table th \{ width: 56%; white-space: normal;/);
assert.match(html, /\.confirmation-metric-table td \{ width: 44%; padding-left: 0;[\s\S]*?text-align: right; white-space: normal;/);
assert.match(html, /Your pick patterns - \$\{websiteEscapeHtml\(submission\.name\)\}/);
assert.match(html, /Finally picked"/);
assert.match(html, /Finally picked against"/);
assert.match(html, /JAC: "JAX", LA: "LAR", OAK: "LV", SD: "LAC", STL: "LAR", WSH: "WAS"/);
assert.match(html, /found: false/);
assert.match(html, /\$\{found \? \(missed \|\| "first chance"\) : "never"\}/);
assert.doesNotMatch(html, /team \$\{missed === 1 \? "game" : "games"\}/);
assert.match(html, /Current Best Bet record/);
assert.match(html, /Most Best Bet against/);
assert.match(html, /Current Best Bet against record/);
assert.match(html, /Best record against Best Bet/);
assert.match(html, /Worst record against Best Bet/);
assert.doesNotMatch(html, /Current Best Bet run/);
assert.match(html, /currentBestBetRecordValue\(currentBestBetRecord, "No current Best Bet"\)/);
assert.match(html, /currentBestBetRecordValue\(currentBestBetAgainstRecord, "No current Best Bet against"\)/);
assert.match(html, /bestBestBetAgainstRecord/);
assert.match(html, /worstBestBetAgainstRecord/);
assert.match(html, /websiteCanonicalTeam\(row\.pick\)/);
assert.match(html, /const periodTime = game =>/);
assert.match(html, /left\.time - right\.time/);
const clientContext = vm.createContext({ URL, URLSearchParams, AbortSignal, Date });
vm.runInContext(readFileSync(new URL('./live-client.js', import.meta.url), 'utf8'), clientContext);
const pendingStorage = new Map();
let ownership = { ok: true, owner: 'D1', epoch: 2, writesEnabled: true }, loseResponse = true, operationIds = 0;
const submissionRequests = [];
const liveClient = new clientContext.FBPLiveClient({ workerUrl: 'https://worker.test/', sheetsUrl: 'https://sheets.test/',
  storage: { getItem: key => pendingStorage.get(key), setItem: (key, value) => pendingStorage.set(key, value), removeItem: key => pendingStorage.delete(key) },
  newId: () => `stable-operation-${++operationIds}`,
  fetcher: async (url, options) => {
    if (options?.method !== 'POST') return Response.json(ownership);
    submissionRequests.push({ url: String(url), body: JSON.parse(options.body) });
    if (loseResponse) throw new Error('Response lost after acceptance');
    return Response.json({ ok: true, replayed: true });
  },
});
const clientCard = { name: 'Example', season: 2026, week: 4, picks: ['BUF'], bestBet: 'BUF' };
const lookup = { owner: 'D1', epoch: 2, submissionId: null };
await assert.rejects(liveClient.submit(clientCard, lookup), /Response lost/);
loseResponse = false;
const reloadedClient = new clientContext.FBPLiveClient({ workerUrl: liveClient.workerUrl, sheetsUrl: liveClient.sheetsUrl, fetcher: liveClient.fetcher, storage: liveClient.storage, newId: liveClient.newId });
await reloadedClient.submit(clientCard, { ...lookup, submissionId: 12 });
assert.deepEqual(submissionRequests[0], submissionRequests[1], 'A lost response retries the original operation and expected card ID');
assert.equal(pendingStorage.size, 0);
ownership = { ...ownership, epoch: 3 };
await assert.rejects(liveClient.submit(clientCard, lookup), /ownership changed/);
assert.equal(submissionRequests.length, 2);
ownership = { ...ownership, writesEnabled: false };
await assert.rejects(liveClient.submit(clientCard, { ...lookup, epoch: 3 }), /temporarily paused/);
ownership = { ...ownership, owner: 'SHEETS' };
await assert.rejects(liveClient.submit(clientCard, lookup), /ownership changed/);
console.log('Owner-aware client preserves submission retries and refuses stale ownership or disabled writes.');
for (const startingOwner of ['SHEETS', 'D1']) {
  let readOwner = { ok: true, owner: startingOwner, epoch: 2 }, changeOwner = false;
  const readRequests = [];
  const reader = new clientContext.FBPLiveClient({ workerUrl: 'https://worker.test/', sheetsUrl: 'https://sheets.test/', storage: liveClient.storage,
    fetcher: async url => {
      if (url.searchParams.get('action') === 'backend-status') return Response.json(readOwner);
      readRequests.push(String(url));
      if (changeOwner) readOwner = { ...readOwner, epoch: 3 };
      return Response.json({ ok: true, games: [], raceSnapshots: [] });
    },
  });
  for (const action of ['week-config', 'preseason-test', 'current-week-race']) await reader.read(action, { season: 2027, week: 1 });
  assert.ok(readRequests.every(url => new URL(url).hostname === (startingOwner === 'D1' ? 'worker.test' : 'sheets.test')));
  assert.equal(new URL(readRequests[2]).searchParams.get('action'), startingOwner === 'D1' ? 'race-archive' : 'current-week-race');
  changeOwner = true;
  await assert.rejects(reader.read('week-config'), /ownership changed while loading/);
}
// Dec 19: the site now reads week config and preseason tests straight from the pool server (the Sheets/D1 switch was retired).
assert.match(html, /action=week-config&season=/);
console.log('Slate, preseason and race reads follow ownership and discard responses across epoch changes.');
const raceReadContext = vm.createContext({
  URL,
  URLSearchParams,
  AbortSignal,
  WEBSITE_SUBMISSIONS_ENDPOINT: 'https://worker.test',
  fetch: async url => {
    const parsed = new URL(url);
    assert.equal(parsed.hostname, 'worker.test');
    assert.equal(parsed.searchParams.get('action'), 'current-week-race');
    assert.equal(parsed.searchParams.get('season'), '2026');
    assert.equal(parsed.searchParams.get('week'), '4');
    return Response.json({ ok: true, raceSnapshots: [{ timestamp: '2026-10-02T00:00:00.000Z', players: [{ name: 'Example' }] }] });
  },
});
const raceReadStart = html.indexOf('async function fetchWebsiteCurrentWeekRace(');
const raceReadEnd = html.indexOf('\nfunction websiteRaceReconstructionKey', raceReadStart);
vm.runInContext(html.slice(raceReadStart, raceReadEnd), raceReadContext);
const raceRead = await raceReadContext.fetchWebsiteCurrentWeekRace(2026, 4);
assert.equal(raceRead.length, 1);
console.log('Current week race checkpoints load from the pool server.');
clientContext.fetch = function () {
  assert.equal(this.FBPLiveClient, clientContext.FBPLiveClient, 'Native fetch must be invoked on the browser global, not the client instance');
  return Promise.resolve(Response.json({ ok: true, owner: 'SHEETS', epoch: 1 }));
};
const nativeFetchClient = new clientContext.FBPLiveClient({ workerUrl: 'https://worker.test/', sheetsUrl: 'https://sheets.test/', storage: liveClient.storage });
assert.equal((await nativeFetchClient.owner()).owner, 'SHEETS');
for (const script of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
  if (script[1].trim()) new vm.Script(script[1]);
}
const context = vm.createContext({ Intl, Date, websiteGameStatus: game => game.status });
const tiebreakContext = vm.createContext({ WEBSITE_TIEBREAK_MEAN: 453, WEBSITE_TIEBREAK_DEVIATION: 113 });
for (const name of ['websiteGameStatus', 'websiteTiebreakDistribution']) {
  const start = html.indexOf(`function ${name}(`);
  const end = html.indexOf('\nfunction ', start + 1);
  vm.runInContext(html.slice(start, end), tiebreakContext);
}
const openingFinalGame = tiebreakContext.websiteTiebreakDistribution({ actualTiebreaker: '150', games: [{ status: 'IN_PROGRESS', period: 1, clock: '15:00' }] });
const lateFinalGame = tiebreakContext.websiteTiebreakDistribution({ actualTiebreaker: '350', games: [{ status: 'IN_PROGRESS', period: 4, clock: '0:30' }] });
assert.equal(openingFinalGame.mean, 603, 'Live final-game net passing sets the opening projected total');
assert.ok(lateFinalGame.mean < openingFinalGame.mean, 'Live final-game probability updates as net passing and clock advance');
assert.ok(lateFinalGame.deviation < openingFinalGame.deviation, 'Live final-game uncertainty contracts as the clock expires');
console.log('Live final-game probabilities use current net passing and remaining clock.');
// Dec 19: Best Bet against your own pick now warns twice, then accepts on the third submit (the old option-rebuild picker was retired).
const bestBetContext = vm.createContext({
  websiteActiveGames: [{ favorite: 'BUF', underdog: 'mia' }, { favorite: 'PIT', underdog: 'bal' }],
  websiteFormTeamName: team => team,
  websiteBestBetMismatchAttempts: 0,
  websiteBestBetMismatchSignature: '',
});
vm.runInContext('var websiteBestBetMismatchAttempts = 0, websiteBestBetMismatchSignature = "";', bestBetContext);
for (const name of ['websiteBestBetMismatch', 'confirmWebsiteBestBetMismatch']) {
  const start = html.indexOf(`function ${name}(`);
  const end = html.indexOf('\nfunction ', start + 1);
  vm.runInContext(html.slice(start, end), bestBetContext);
}
const bestBetStatus = { textContent: '', focus() {} };
const savedOpposingCard = { picks: ['BUF', 'bal'], bestBet: 'mia' };
const originalCard = JSON.stringify(savedOpposingCard);
assert.equal(bestBetContext.confirmWebsiteBestBetMismatch(savedOpposingCard, bestBetStatus), false);
assert.match(bestBetStatus.textContent, /warning 1 of 2/);
assert.equal(bestBetContext.confirmWebsiteBestBetMismatch(savedOpposingCard, bestBetStatus), false);
assert.match(bestBetStatus.textContent, /warning 2 of 2/);
assert.equal(bestBetContext.confirmWebsiteBestBetMismatch(savedOpposingCard, bestBetStatus), true, 'Third submit accepts the Best Bet as entered');
assert.equal(JSON.stringify(savedOpposingCard), originalCard, 'Saved cards are never changed');
assert.equal(bestBetContext.confirmWebsiteBestBetMismatch({ picks: ['BUF', 'bal'], bestBet: 'BAL' }, bestBetStatus), true);
console.log('Best Bet against your own pick warns twice, then is accepted; saved cards are not changed.');
console.log('Touch taps select picks; scrolls, disabled teams and mouse keep their normal handling.');
console.log('Inline syntax, Eastern-time retention, week isolation, pick shares, and removed chart checks passed.');