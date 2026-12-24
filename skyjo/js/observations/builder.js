// @ts-check
/**
 * Projektion GameState + viewerId -> tief eingefrorene, unveränderliche PlayerObservation.
 * Garantiert strikte Informationstrennung:
 * - keine verdeckten Kartenwerte (auch nicht eigene)
 * - keine Nachziehstapel-Reihenfolge
 * - nur die oberste Ablagekarte (ADR 0003)
 * - `pendingDrawnCard` nur für den aktuell aktiven Spieler
 * - kein Seed / kein interner RNG-Zustand
 */

import { CLASSIC_RULES } from "../rules/classic.js";
import { getLegalActions } from "../engine/engine.js";

/**
 * @typedef {import("../engine/state.js").GameState} GameState
 * @typedef {import("../rules/base.js").RuleSet} RuleSet
 * @typedef {import("../types.js").Action} Action
 * @typedef {import("../types.js").RoundScoreResult} RoundScoreResult
 */

/**
 * @typedef {Object} ObservedSlot
 * @property {"cleared" | "revealed" | "hidden"} status
 * @property {number | null} value
 */

/**
 * @typedef {Object} ObservedPlayer
 * @property {number} playerId
 * @property {boolean} isSelf
 * @property {number} totalScore
 * @property {number} revealedCount
 * @property {number} hiddenCount
 * @property {number} clearedCount
 * @property {number} visibleSum
 * @property {ReadonlyArray<Readonly<ObservedSlot>>} slots
 */

/**
 * @typedef {Object} PlayerObservation
 * @property {number} viewerId
 * @property {number} roundNumber
 * @property {string} phase
 * @property {string} turnSubPhase
 * @property {number} numPlayers
 * @property {number} boardCols
 * @property {number} boardRows
 * @property {number} currentPlayer
 * @property {boolean} isMyTurn
 * @property {number | null} startingPlayer
 * @property {number | null} finisherIndex
 * @property {number | null} topDiscardCard
 * @property {number} drawPileCount
 * @property {number | null} pendingDrawnCard
 * @property {ReadonlyArray<Readonly<ObservedPlayer>>} players
 * @property {ReadonlyArray<Readonly<Action>>} legalActions
 * @property {Readonly<RoundScoreResult> | null} lastRoundResult
 * @property {ReadonlyArray<number>} winners
 */

/**
 * Erzeugt die unveränderliche Spieleransicht aus dem vollständigen `GameState`.
 * @param {GameState} state
 * @param {number} viewerId
 * @param {Readonly<RuleSet>} [ruleSet]
 * @returns {Readonly<PlayerObservation>}
 */
export function buildObservation(state, viewerId, ruleSet = CLASSIC_RULES) {
  if (!Number.isInteger(viewerId) || viewerId < 0 || viewerId >= state.numPlayers) {
    throw new RangeError(
      `Ungültige viewerId: ${viewerId} (erlaubt: 0..${state.numPlayers - 1}).`,
    );
  }

  const isMyTurn = state.currentPlayer === viewerId;
  const topDiscardCard =
    state.discardPile.length > 0 ? state.discardPile[state.discardPile.length - 1] : null;

  const players = Object.freeze(
    state.boards.map((board, playerId) => {
      let revealedCount = 0;
      let hiddenCount = 0;
      let clearedCount = 0;
      let visibleSum = 0;

      /** @type {Readonly<ObservedSlot>[]} */
      const observedSlots = board.map((slot) => {
        if (slot === null) {
          clearedCount += 1;
          return Object.freeze({ status: "cleared", value: null });
        }
        if (slot.revealed) {
          revealedCount += 1;
          visibleSum += slot.value;
          return Object.freeze({ status: "revealed", value: slot.value });
        }
        hiddenCount += 1;
        return Object.freeze({ status: "hidden", value: null });
      });

      return Object.freeze({
        playerId,
        isSelf: playerId === viewerId,
        totalScore: state.totalScores[playerId],
        revealedCount,
        hiddenCount,
        clearedCount,
        visibleSum,
        slots: Object.freeze(observedSlots),
      });
    }),
  );

  const legalActions = isMyTurn
    ? Object.freeze(getLegalActions(state, ruleSet).map((action) => Object.freeze({ ...action })))
    : Object.freeze([]);

  const lastRoundResult =
    state.lastRoundResult === null
      ? null
      : Object.freeze({
          rawScores: Object.freeze(state.lastRoundResult.rawScores.slice()),
          finalScores: Object.freeze(state.lastRoundResult.finalScores.slice()),
          finisherIndex: state.lastRoundResult.finisherIndex,
          finisherWasStrictlyLowest: state.lastRoundResult.finisherWasStrictlyLowest,
          finisherDoubled: state.lastRoundResult.finisherDoubled,
        });

  return Object.freeze({
    viewerId,
    roundNumber: state.roundNumber,
    phase: state.phase,
    turnSubPhase: state.turnSubPhase,
    numPlayers: state.numPlayers,
    boardCols: state.boardCols,
    boardRows: state.boardRows,
    currentPlayer: state.currentPlayer,
    isMyTurn,
    startingPlayer: state.startingPlayer,
    finisherIndex: state.finisherIndex,
    topDiscardCard,
    drawPileCount: state.drawPile.length,
    pendingDrawnCard: isMyTurn ? state.pendingDrawnCard : null,
    players,
    legalActions,
    lastRoundResult,
    winners: Object.freeze(state.winners.slice()),
  });
}
