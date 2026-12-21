// Dec 19: checks for the Current Week grid's background odds, swing games, per-pick impact and late-week wording.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
const grab = name => {
  const start = html.search(new RegExp(`\\n(?:async )?function ${name}\\(`));
  assert.ok(start >= 0, `${name} exists`);
  const rest = html.slice(start + 1);
  const end = rest.slice(1).search(/\n(?:async )?function |\n(?:const|let|var) [A-Za-z_]/) + 1;
  return rest.slice(0, end);
};
const constant = name => html.match(new RegExp(`const ${name} = [^;]+;`))[0];
const context = vm.createContext({});
vm.runInContext(['WEBSITE_SIMULATION_LIMIT', 'WEBSITE_EXACT_CALCULATION_LIMIT', 'WEBSITE_TIEBREAK_MIN', 'WEBSITE_TIEBREAK_MAX', 'WEBSITE_TIEBREAK_MEAN', 'WEBSITE_TIEBREAK_DEVIATION'].map(constant).join('\n') + '\nvar websiteScenarioMode = "current";', context);
for (const name of ['websiteGameStatus', 'websiteGameWinner', 'websiteNormalCdf', 'websiteGameOutcomeProbabilities', 'websiteAnalysisData', 'websiteScenarioOutcomes', 'websiteTiebreakDistribution', 'websiteScenarioShares', 'websiteSampleScenarioIndexes', 'websiteCalculationScenarioIndexes', 'websiteConditionalProbabilities', 'canonicalGameTeam', 'sameGameTeam', 'websiteWeekInsights', 'websiteFinishedOrder', 'websiteHistoryState', 'websiteHistoryImpacts', 'websiteNeedsText']) vm.runInContext(grab(name), context);

// A small week: 4 games, the first final (BUF covered), 4 players.
const week = {
  games: [0, 1, 2, 3].map(index => ({ espnStatus: index === 0 ? 'POST' : 'PRE', kickoff: `2026-12-1${index + 4}T18:00:00Z`, favorite: ['BUF', 'KC', 'PHI', 'DET'][index], underdog: ['mia', 'ne', 'dal', 'min'][index], home: '', away: '' })),
  favorites: ['BUF', 'KC', 'PHI', 'DET'], underdogs: ['mia', 'ne', 'dal', 'min'], spreads: ['3.5', '6.5', '2.5', '1.5'],
  favoriteScores: ['30', '', '', ''], underdogScores: ['10', '', '', ''], actualTiebreaker: '',
  players: [
    { name: 'A', picks: ['BUF', 'KC', 'PHI', 'DET'], bestBet: 'BUF', tiebreaker: '450' },
    { name: 'B', picks: ['mia', 'ne', 'dal', 'min'], bestBet: 'ne', tiebreaker: '400' },
    { name: 'C', picks: ['BUF', 'ne', 'PHI', 'min'], bestBet: 'PHI', tiebreaker: '500' },
    { name: 'D', picks: ['mia', 'KC', 'dal', 'DET'], bestBet: 'DET', tiebreaker: '420' },
  ],
};
const odds = context.websiteConditionalProbabilities(week, {}, context.WEBSITE_EXACT_CALCULATION_LIMIT);
assert.ok(Math.abs(odds.reduce((total, value) => total + value, 0) - 100) < 1e-6, 'Odds add up to 100%');
assert.equal(odds.scenariosEvaluated, odds.scenariosTotal, 'Small weeks are worked out exactly');

const insights = context.websiteWeekInsights(week);
assert.ok(insights.swing.length >= 1 && insights.swing.filter(item => item.top).length <= 3, 'At most 3 games are tagged SWING');
assert.ok(insights.swing.every(item => item.index > 0), 'Finished games are never swing games');
assert.equal(insights.impacts.A[0], null, 'Remaining-game impacts skip finished games');
assert.ok(insights.impacts.A.slice(1).every(value => typeof value === 'number'), 'Every remaining pick has an impact');

const history = context.websiteHistoryImpacts(week);
const start = context.websiteConditionalProbabilities(context.websiteHistoryState(week, new Set()), {}, context.WEBSITE_EXACT_CALCULATION_LIMIT);
const now = context.websiteConditionalProbabilities(context.websiteHistoryState(week, new Set([0])), {}, context.WEBSITE_EXACT_CALCULATION_LIMIT);
week.players.forEach((player, index) => {
  assert.ok(Math.abs(history.impacts[player.name][0] - (now[index] - start[index]) / 100) < 1e-9, 'A finished game scores the change in chance when it went final');
});
assert.ok(history.impacts.B[0] < 0 && history.impacts.A[0] > 0, 'The BUF cover helped A (picked BUF) and hurt B (picked mia)');
const cached = context.websiteHistoryImpacts(week, history.states);
assert.deepEqual(cached.impacts, history.impacts, 'Remembered states give the same answer');

assert.equal(context.websiteNeedsText({ out: true }), 'No winning paths left this week.');
assert.match(context.websiteNeedsText({ must: [{ winner: 'det' }], bestBet: { team: 'DET', lift: 0.095 }, helps: [] }), /^Needs DET\. Best Bet DET \+9\.5%$/);

assert.match(html, /notes\[contender\.player\.name\] = `Needs \$\{teams\.length \? teams\.join\(" \+ "\)/, 'Late-week routes use the short "Needs X + Y, tiebreak N" form');
assert.match(html, /leave out games that don't change this player's result/, 'Games that do not matter to a player are left out of the needs line');
assert.doesNotMatch(html, /title="Best Bet"/, 'No Best Bet pop-up on outlined picks');
assert.doesNotMatch(html, /pg-pool-cell" title=/, 'No pop-ups on Pool picks cells');
console.log('Current week odds, swing games, per-pick impact (finished and remaining), and wording checks passed.');
