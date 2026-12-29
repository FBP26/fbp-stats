import assert from "node:assert/strict";
import test from "node:test";

import { buildWinnerEmail, rankArchive, seasonPlaces, winnerStandingLines, type SettlementReport, type WeekArchive } from "../src/payouts.ts";

// Each week has one game (PIT covers); right = 1-0, wrong = 0-1 (no Best Bet).
const week = (number: number, right: string[], wrong: string[]): WeekArchive => ({
  seasonStart: 2026,
  week: number,
  actualTiebreaker: 400,
  games: [{ favorite: "PIT", underdog: "BAL", spread: 3, state: "FINAL", favoriteScore: 24, underdogScore: 10 }],
  submissions: [...right.map((name) => [name, "PIT"]), ...wrong.map((name) => [name, "BAL"])].map(([name, pick]) => ({ name, weekName: "", picks: [pick], bestBet: "", tiebreaker: 400 })),
} as unknown as WeekArchive);

test("winner standings show the place before the week and now, with ties", () => {
  const archives = [week(1, ["Ann", "Bob"], ["Cy"]), week(2, ["Cy", "Ann"], ["Bob"])];
  assert.deepEqual(winnerStandingLines(archives, 2, ["Cy"]), [
    "Season standing before Week 2: 3rd of 3 (0-1, 0.0%)",
    "Season standing now: tied for 2nd of 3 (1-1, 50.0%)",
  ]);
  assert.deepEqual(winnerStandingLines([...archives, week(3, ["Bob"], ["Cy"])], 2, ["Cy"]).length, 2, "later weeks are ignored");
  assert.deepEqual(winnerStandingLines(archives, 1, ["Ann"]), ["Season standing now: tied for 1st of 3 (1-0, 100.0%)"], "Week 1 has no earlier standing");
  assert.equal(winnerStandingLines(archives, 2, ["Ann", "Cy"])[0], "Ann's season standing before Week 2: tied for 1st of 3 (1-0, 100.0%)");
});

test("a winner who missed more than 3 weeks is not given a place", () => {
  const archives = [1, 2, 3, 4].map((number) => week(number, ["Ann"], [])).concat(week(5, ["Ann", "Dee"], []));
  assert.deepEqual(winnerStandingLines(archives, 5, ["Dee"]), ["Season standing now: not eligible for the season title, missed more than 3 weeks (1-0, 100.0%)"]);
});

test("the standings lines go in the message to the winner", () => {
  const player = { name: "Cy", weekName: "x", wins: 1, losses: 0, tiebreaker: 400, tiebreakDifference: 0 };
  const report = { season: 2026, week: 2, entries: 3, entryCents: 3000, reserveCents: 0, prizeCents: 3000, shareCents: 3000, winners: [player], ranked: [player], breakdown: [], changes: [], addedPlayers: [], alreadySettled: false } as unknown as SettlementReport;
  const email = buildWinnerEmail(report, "https://example.com/", 400, ["Season standing now: 2nd of 3 (1-1, 50.0%)"]);
  assert.match(email.body, /week=2\n\nSeason standing now: 2nd of 3 \(1-1, 50\.0%\)\n\nPayout details/);
  assert.match(email.htmlBody, /Season standing now: 2nd of 3/);
  assert.doesNotMatch(buildWinnerEmail(report, "https://example.com/", 400).body, /Season standing/);
});

test("a pushed Best Bet counts as one loss", () => {
  const archive = week(1, ["Ann"], []);
  Object.assign(archive.games[0], { favoriteScore: 23, underdogScore: 20 });
  archive.submissions[0].bestBet = "PIT";
  assert.deepEqual(rankArchive(archive).map((row) => [row.wins, row.losses]), [[0, 1]]);
});

test("season places go by win %, not total wins", () => {
  // Ann: 3 of 4 (one week missed is fine); Bob: 3 of 5. Same wins, better win % is ahead.
  const archives = [week(1, ["Ann", "Bob"], []), week(2, ["Ann", "Bob"], []), week(3, ["Ann", "Bob"], []), week(4, [], ["Ann", "Bob"]), week(5, [], ["Bob"])];
  assert.deepEqual(seasonPlaces(archives).map((row) => [row.rank, row.name, row.wins, row.losses]), [[1, "Ann", 3, 1], [2, "Bob", 3, 2]]);
});
