// @ts-check
/**
 * Evaluation & Benchmarking: wertet Batch-Simulationen objektiv aus
 * (Win-Rate mit proportionaler Gleichstandswertung, Ø-Punkte, Abschluss- & Verdopplungsrate).
 */

import { CLASSIC_RULES } from "../rules/classic.js";
import { runBatch } from "../simulation/runner.js";

/**
 * @typedef {import("../rules/base.js").RuleSet} RuleSet
 * @typedef {import("../simulation/runner.js").MatchRecord} MatchRecord
 */

/**
 * @typedef {Object} BotMetrics
 * @property {string} botId
 * @property {string} botType
 * @property {number} matches
 * @property {number} soleWins
 * @property {number} sharedWins
 * @property {number} effectiveWins
 * @property {number} winRate
 * @property {number} avgFinalScore
 * @property {number} avgRoundScore
 * @property {number} minFinalScore
 * @property {number} maxFinalScore
 * @property {number} finishes
 * @property {number} doubledFinishes
 * @property {number} finishSuccessRate
 * @property {number} avgColumnsClearedPerMatch
 */

/**
 * @typedef {Object} EvaluationSummary
 * @property {number} numMatches
 * @property {number} numPlayers
 * @property {number} avgRoundsPerMatch
 * @property {number} avgActionsPerMatch
 * @property {BotMetrics[]} standings
 */

/**
 * Aggregiert objektive Leistungsmetriken aus einer Liste von `MatchRecord`s.
 * @param {MatchRecord[]} records
 * @returns {EvaluationSummary}
 */
export function aggregateMetrics(records) {
  if (records.length === 0) {
    throw new RangeError("records darf nicht leer sein.");
  }

  /** @type {Map<string, {
   *   botId: string,
   *   botType: string,
   *   matches: number,
   *   soleWins: number,
   *   sharedWins: number,
   *   effectiveWins: number,
   *   totalScoreSum: number,
   *   roundScoreSum: number,
   *   roundCount: number,
   *   minFinalScore: number,
   *   maxFinalScore: number,
   *   finishes: number,
   *   doubledFinishes: number,
   *   columnsCleared: number,
   * }>} */
  const buckets = new Map();

  let totalRounds = 0;
  let totalActions = 0;

  for (const record of records) {
    totalRounds += record.rounds;
    totalActions += record.totalActions;
    const winnerSet = new Set(record.winners);
    const isShared = record.winners.length > 1;

    for (let seat = 0; seat < record.numPlayers; seat += 1) {
      const botId = record.botIds[seat];
      let bucket = buckets.get(botId);
      if (!bucket) {
        bucket = {
          botId,
          botType: record.botTypes[seat],
          matches: 0,
          soleWins: 0,
          sharedWins: 0,
          effectiveWins: 0,
          totalScoreSum: 0,
          roundScoreSum: 0,
          roundCount: 0,
          minFinalScore: Infinity,
          maxFinalScore: -Infinity,
          finishes: 0,
          doubledFinishes: 0,
          columnsCleared: 0,
        };
        buckets.set(botId, bucket);
      }

      const finalScore = record.totalScores[seat];
      bucket.matches += 1;
      bucket.totalScoreSum += finalScore;
      if (finalScore < bucket.minFinalScore) bucket.minFinalScore = finalScore;
      if (finalScore > bucket.maxFinalScore) bucket.maxFinalScore = finalScore;

      if (winnerSet.has(seat)) {
        if (isShared) {
          bucket.sharedWins += 1;
        } else {
          bucket.soleWins += 1;
        }
        bucket.effectiveWins += 1 / record.winners.length;
      }

      for (const rr of record.roundResults) {
        bucket.roundScoreSum += rr.finalScores[seat];
        bucket.roundCount += 1;
      }

      const ps = record.playerStats[seat];
      bucket.finishes += ps.finishes;
      bucket.doubledFinishes += ps.doubledFinishes;
      bucket.columnsCleared += ps.columnsCleared;
    }
  }

  /** @type {BotMetrics[]} */
  const standings = Array.from(buckets.values()).map((b) => ({
    botId: b.botId,
    botType: b.botType,
    matches: b.matches,
    soleWins: b.soleWins,
    sharedWins: b.sharedWins,
    effectiveWins: b.effectiveWins,
    winRate: b.effectiveWins / b.matches,
    avgFinalScore: b.totalScoreSum / b.matches,
    avgRoundScore: b.roundCount > 0 ? b.roundScoreSum / b.roundCount : 0,
    minFinalScore: b.minFinalScore,
    maxFinalScore: b.maxFinalScore,
    finishes: b.finishes,
    doubledFinishes: b.doubledFinishes,
    finishSuccessRate: b.finishes > 0 ? (b.finishes - b.doubledFinishes) / b.finishes : 0,
    avgColumnsClearedPerMatch: b.columnsCleared / b.matches,
  }));

  standings.sort((a, b) => b.winRate - a.winRate || a.avgFinalScore - b.avgFinalScore);

  return {
    numMatches: records.length,
    numPlayers: records[0].numPlayers,
    avgRoundsPerMatch: totalRounds / records.length,
    avgActionsPerMatch: totalActions / records.length,
    standings,
  };
}

/**
 * Führt ein reproduzierbares Bot-Turnier mit Sitzplatz-Rotation aus und wertet es aus.
 * @param {{
 *   botTypes: string[],
 *   numMatches: number,
 *   baseSeed?: number | string,
 *   ruleSet?: Readonly<RuleSet>,
 *   rotateSeats?: boolean,
 * }} options
 * @returns {EvaluationSummary}
 */
export function evaluateBots(options) {
  const records = runBatch({
    botTypes: options.botTypes,
    numMatches: options.numMatches,
    baseSeed: options.baseSeed ?? "eval",
    ruleSet: options.ruleSet ?? CLASSIC_RULES,
    rotateSeats: options.rotateSeats ?? true,
  });
  return aggregateMetrics(records);
}

/**
 * Formatiert ein Evaluationsergebnis als lesbare Markdown-Tabelle.
 * @param {EvaluationSummary} summary
 * @returns {string}
 */
export function formatEvaluationReport(summary) {
  const lines = [
    `Partien: ${summary.numMatches} | Spieler: ${summary.numPlayers} | Ø Runden: ${summary.avgRoundsPerMatch.toFixed(2)} | Ø Aktionen: ${summary.avgActionsPerMatch.toFixed(1)}`,
    "",
    "| Bot | Win-Rate | Ø Endpunkte | Ø Runde | Abschlüsse (Erfolg) | Ø Spalten |",
    "| :--- | ---: | ---: | ---: | ---: | ---: |",
  ];

  for (const m of summary.standings) {
    lines.push(
      `| ${m.botId} | ${(m.winRate * 100).toFixed(1)}% | ${m.avgFinalScore.toFixed(1)} | ${m.avgRoundScore.toFixed(1)} | ${m.finishes} (${(m.finishSuccessRate * 100).toFixed(1)}%) | ${m.avgColumnsClearedPerMatch.toFixed(2)} |`,
    );
  }
  return lines.join("\n");
}
