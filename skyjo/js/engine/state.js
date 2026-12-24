// @ts-check
/**
 * Vollständiger, interner GameState (inkl. verdeckter Karten, Stapel und RNG-Zustand).
 * Darf niemals direkt an Bots oder Netzwerk-Clients weitergereicht werden —
 * dazu dient ausschließlich `observations/builder.js`.
 */

/**
 * @typedef {import("../types.js").CardSlot} CardSlot
 * @typedef {import("../types.js").PlayerSlots} PlayerSlots
 * @typedef {import("../types.js").RoundScoreResult} RoundScoreResult
 */

/**
 * @typedef {Object} GameState
 * @property {string} ruleSetId
 * @property {number} numPlayers
 * @property {number} boardCols
 * @property {number} boardRows
 * @property {number | string} seed
 * @property {number} rngState
 * @property {number} roundNumber
 * @property {string} phase
 * @property {string} turnSubPhase
 * @property {number} currentPlayer
 * @property {number | null} startingPlayer
 * @property {number | null} finisherIndex
 * @property {number[]} finalTurnsRemaining
 * @property {number | null} pendingDrawnCard
 * @property {number[]} drawPile
 * @property {number[]} discardPile
 * @property {PlayerSlots[]} boards
 * @property {number[]} initialRevealedCounts
 * @property {number[]} totalScores
 * @property {RoundScoreResult | null} lastRoundResult
 * @property {number[]} winners
 * @property {number} actionCount
 */

/**
 * Erstellt eine tiefe, unabhängige Kopie eines `GameState`.
 * @param {GameState} state
 * @returns {GameState}
 */
export function cloneState(state) {
  return {
    ruleSetId: state.ruleSetId,
    numPlayers: state.numPlayers,
    boardCols: state.boardCols,
    boardRows: state.boardRows,
    seed: state.seed,
    rngState: state.rngState,
    roundNumber: state.roundNumber,
    phase: state.phase,
    turnSubPhase: state.turnSubPhase,
    currentPlayer: state.currentPlayer,
    startingPlayer: state.startingPlayer,
    finisherIndex: state.finisherIndex,
    finalTurnsRemaining: state.finalTurnsRemaining.slice(),
    pendingDrawnCard: state.pendingDrawnCard,
    drawPile: state.drawPile.slice(),
    discardPile: state.discardPile.slice(),
    boards: state.boards.map((slots) =>
      slots.map((slot) => (slot === null ? null : { value: slot.value, revealed: slot.revealed })),
    ),
    initialRevealedCounts: state.initialRevealedCounts.slice(),
    totalScores: state.totalScores.slice(),
    lastRoundResult:
      state.lastRoundResult === null
        ? null
        : {
            rawScores: state.lastRoundResult.rawScores.slice(),
            finalScores: state.lastRoundResult.finalScores.slice(),
            finisherIndex: state.lastRoundResult.finisherIndex,
            finisherWasStrictlyLowest: state.lastRoundResult.finisherWasStrictlyLowest,
            finisherDoubled: state.lastRoundResult.finisherDoubled,
          },
    winners: state.winners.slice(),
    actionCount: state.actionCount,
  };
}

/**
 * Zählt die noch verdeckten Karten einer Spielerauslage.
 * @param {PlayerSlots} slots
 * @returns {number}
 */
export function countHiddenCards(slots) {
  let count = 0;
  for (const slot of slots) {
    if (slot !== null && !slot.revealed) {
      count += 1;
    }
  }
  return count;
}

/**
 * Summiert die aktuell offenen Karten einer Spielerauslage.
 * @param {PlayerSlots} slots
 * @returns {number}
 */
export function sumRevealedCards(slots) {
  let sum = 0;
  for (const slot of slots) {
    if (slot !== null && slot.revealed) {
      sum += slot.value;
    }
  }
  return sum;
}
