// @ts-check
/**
 * Simulations-Framework für reproduzierbare Einzel- und Batch-Partien (2–8 Spieler).
 * Steuert den vollständigen Zug-Loop: Engine -> PlayerObservation -> Bot -> Engine.
 */

import { assertLegalChoice } from "../bots/base.js";
import { createBot } from "../bots/registry.js";
import { applyAction, createGame, startNextRound } from "../engine/engine.js";
import { buildObservation } from "../observations/builder.js";
import { CLASSIC_RULES } from "../rules/classic.js";
import { EventType, GamePhase } from "../types.js";

/**
 * @typedef {import("../bots/base.js").Bot} Bot
 * @typedef {import("../rules/base.js").RuleSet} RuleSet
 * @typedef {import("../types.js").Action} Action
 * @typedef {import("../types.js").GameEvent} GameEvent
 * @typedef {import("../types.js").RoundScoreResult} RoundScoreResult
 */

/**
 * @typedef {Object} MatchPlayerStats
 * @property {number} finishes
 * @property {number} doubledFinishes
 * @property {number} columnsCleared
 * @property {number} actionsTaken
 */

/**
 * @typedef {Object} MatchRecord
 * @property {number | string} seed
 * @property {string} ruleSetId
 * @property {number} numPlayers
 * @property {string[]} botIds
 * @property {string[]} botTypes
 * @property {number} rounds
 * @property {number} totalActions
 * @property {number[]} totalScores
 * @property {number[]} winners
 * @property {RoundScoreResult[]} roundResults
 * @property {MatchPlayerStats[]} playerStats
 * @property {Action[]} [actions]
 * @property {GameEvent[]} [events]
 */

/**
 * Führt eine einzelne, deterministische Partie aus.
 * @param {{
 *   bots: Bot[],
 *   botTypes?: string[],
 *   seed: number | string,
 *   ruleSet?: Readonly<RuleSet>,
 *   recordActions?: boolean,
 *   recordEvents?: boolean,
 *   maxActions?: number,
 * }} options
 * @returns {MatchRecord}
 */
export function runMatch(options) {
  const {
    bots,
    seed,
    ruleSet = CLASSIC_RULES,
    recordActions = false,
    recordEvents = false,
    maxActions = 20000,
  } = options;

  const numPlayers = bots.length;
  ruleSet.validatePlayerCount(numPlayers);

  for (let p = 0; p < numPlayers; p += 1) {
    bots[p].reset?.(p, seed);
  }

  let { state, events } = createGame({ numPlayers, seed, ruleSet });
  /** @type {Action[] | undefined} */
  const actionLog = recordActions ? [] : undefined;
  /** @type {GameEvent[] | undefined} */
  const eventLog = recordEvents ? [...events] : undefined;
  /** @type {RoundScoreResult[]} */
  const roundResults = [];
  /** @type {MatchPlayerStats[]} */
  const playerStats = Array.from({ length: numPlayers }, () => ({
    finishes: 0,
    doubledFinishes: 0,
    columnsCleared: 0,
    actionsTaken: 0,
  }));

  /** @param {GameEvent[]} stepEvents */
  const trackEvents = (stepEvents) => {
    for (const event of stepEvents) {
      if (event.type === EventType.COLUMN_CLEARED) {
        const pid = /** @type {number} */ (event.payload.playerId);
        playerStats[pid].columnsCleared += 1;
      } else if (event.type === EventType.ROUND_ENDED && state.lastRoundResult !== null) {
        const rr = state.lastRoundResult;
        roundResults.push(rr);
        playerStats[rr.finisherIndex].finishes += 1;
        if (rr.finisherDoubled) {
          playerStats[rr.finisherIndex].doubledFinishes += 1;
        }
      }
    }
  };

  trackEvents(events);

  let actionCount = 0;
  while (state.phase !== GamePhase.GAME_END) {
    if (actionCount >= maxActions) {
      throw new Error(
        `Partie mit Seed "${seed}" hat Sicherheitsgrenze von ${maxActions} Aktionen überschritten.`,
      );
    }

    if (state.phase === GamePhase.ROUND_END) {
      const next = startNextRound(state, ruleSet);
      state = next.state;
      if (eventLog) eventLog.push(...next.events);
      trackEvents(next.events);
      continue;
    }

    const activePlayer = state.currentPlayer;
    const activeBot = bots[activePlayer];
    const observation = buildObservation(state, activePlayer, ruleSet);
    const chosen = activeBot.chooseAction(observation, observation.legalActions);
    const verifiedAction = assertLegalChoice(chosen, observation.legalActions, activeBot.id);

    const step = applyAction(state, verifiedAction, ruleSet);
    state = step.state;
    actionCount += 1;
    playerStats[activePlayer].actionsTaken += 1;

    if (actionLog) actionLog.push({ ...verifiedAction });
    if (eventLog) eventLog.push(...step.events);
    trackEvents(step.events);
  }

  /** @type {MatchRecord} */
  const record = {
    seed,
    ruleSetId: ruleSet.id,
    numPlayers,
    botIds: bots.map((b) => b.id),
    botTypes: options.botTypes ? options.botTypes.slice() : bots.map((b) => b.id),
    rounds: state.roundNumber,
    totalActions: actionCount,
    totalScores: state.totalScores.slice(),
    winners: state.winners.slice(),
    roundResults,
    playerStats,
  };

  if (actionLog) record.actions = actionLog;
  if (eventLog) record.events = eventLog;

  return record;
}

/**
 * Führt eine reproduzierbare Batch-Simulation mit optionaler Sitzplatz-Rotation aus.
 * @param {{
 *   botTypes: string[],
 *   numMatches: number,
 *   baseSeed?: number | string,
 *   ruleSet?: Readonly<RuleSet>,
 *   rotateSeats?: boolean,
 * }} options
 * @returns {MatchRecord[]}
 */
export function runBatch(options) {
  const {
    botTypes,
    numMatches,
    baseSeed = "batch",
    ruleSet = CLASSIC_RULES,
    rotateSeats = true,
  } = options;

  ruleSet.validatePlayerCount(botTypes.length);
  if (!Number.isInteger(numMatches) || numMatches <= 0) {
    throw new RangeError(`numMatches muss eine Ganzzahl > 0 sein (erhalten: ${numMatches}).`);
  }

  const numPlayers = botTypes.length;
  /** @type {MatchRecord[]} */
  const records = [];

  for (let i = 0; i < numMatches; i += 1) {
    const offset = rotateSeats ? i % numPlayers : 0;
    /** @type {string[]} */
    const seatedTypes = [];
    /** @type {Bot[]} */
    const seatedBots = [];
    for (let seat = 0; seat < numPlayers; seat += 1) {
      const sourceIndex = (seat + offset) % numPlayers;
      const type = botTypes[sourceIndex];
      seatedTypes.push(type);
      seatedBots.push(createBot(type, { id: `${type}#${sourceIndex}`, seed: `${baseSeed}:${i}:${seat}` }));
    }

    records.push(
      runMatch({
        bots: seatedBots,
        botTypes: seatedTypes,
        seed: `${baseSeed}:match-${i}`,
        ruleSet,
      }),
    );
  }

  return records;
}
