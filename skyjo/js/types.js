// @ts-check
/**
 * Gemeinsame Konstanten, JSDoc-Typen, Aktionen und Events (ohne Spiellogik).
 */

export const DEFAULT_BOARD_COLS = 4;
export const DEFAULT_BOARD_ROWS = 3;
export const DEFAULT_BOARD_SIZE = DEFAULT_BOARD_COLS * DEFAULT_BOARD_ROWS;

/** @enum {string} */
export const GamePhase = Object.freeze({
  INITIAL_REVEAL: "initial_reveal",
  PLAYING: "playing",
  FINAL_TURNS: "final_turns",
  ROUND_END: "round_end",
  GAME_END: "game_end",
});

/** @enum {string} */
export const TurnSubPhase = Object.freeze({
  CHOOSE_SOURCE: "choose_source",
  RESOLVE_DRAWN: "resolve_drawn",
});

/** @enum {string} */
export const ActionType = Object.freeze({
  REVEAL_INITIAL: "reveal_initial",
  TAKE_DISCARD: "take_discard",
  DRAW_DECK: "draw_deck",
  SWAP_DRAWN: "swap_drawn",
  DISCARD_DRAWN_AND_REVEAL: "discard_drawn_and_reveal",
});

/** @enum {string} */
export const EventType = Object.freeze({
  ROUND_STARTED: "round_started",
  INITIAL_CARD_REVEALED: "initial_card_revealed",
  STARTING_PLAYER_SELECTED: "starting_player_selected",
  DISCARD_TAKEN: "discard_taken",
  DECK_DRAWN: "deck_drawn",
  DRAWN_SWAPPED: "drawn_swapped",
  DRAWN_DISCARDED_AND_REVEALED: "drawn_discarded_and_revealed",
  DECK_RESHUFFLED: "deck_reshuffled",
  COLUMN_CLEARED: "column_cleared",
  FINAL_TURNS_TRIGGERED: "final_turns_triggered",
  ALL_CARDS_REVEALED: "all_cards_revealed",
  ROUND_ENDED: "round_ended",
  GAME_ENDED: "game_ended",
});

/**
 * @typedef {Object} CardSlot
 * @property {number} value
 * @property {boolean} revealed
 */

/**
 * @typedef {Array<CardSlot | null>} PlayerSlots
 * Array mit Länge `boardCols * boardRows` in Zeilen-Reihenfolge (row-major):
 * Index = `row * boardCols + col`. Abgebaute Slots sind `null`.
 */

/**
 * @typedef {Object} Action
 * @property {string} type - Einer der Werte aus `ActionType`.
 * @property {number} playerId - Index des handelnden Spielers (0..numPlayers-1).
 * @property {number} [position] - Board-Position (0..boardSize-1) für Tausch-/Aufdeck-Aktionen.
 */

/**
 * @typedef {Object} GameEvent
 * @property {string} type - Einer der Werte aus `EventType`.
 * @property {Record<string, unknown>} payload - Event-spezifische Nutzdaten.
 */

/**
 * @typedef {Object} DeckEntry
 * @property {number} value
 * @property {number} count
 */

/**
 * @typedef {Object} RuleConfig
 * @property {number} minPlayers
 * @property {number} maxPlayers
 * @property {number} boardCols
 * @property {number} boardRows
 * @property {number} initialRevealCount
 * @property {number} gameEndScoreThreshold
 * @property {boolean} clearColumnsEnabled
 * @property {boolean} clearColumnsDuringFinalTurns
 * @property {boolean} clearColumnsOnFinalReveal
 * @property {boolean} doubleFinisherOnlyIfPositive
 * @property {"random"} startingPlayerTieBreak
 * @property {"shared_victory"} gameEndTieRule
 * @property {ReadonlyArray<Readonly<DeckEntry>>} deckDistribution
 */

/**
 * @typedef {Object} StartingPlayerResult
 * @property {number} playerIndex
 * @property {number[]} tiedIndices
 * @property {boolean} wasRandomTieBreak
 */

/**
 * @typedef {Object} RoundScoreResult
 * @property {number[]} rawScores
 * @property {number[]} finalScores
 * @property {number} finisherIndex
 * @property {boolean} finisherWasStrictlyLowest
 * @property {boolean} finisherDoubled
 */

/**
 * @typedef {Object} GameEndResult
 * @property {boolean} ended
 * @property {number[]} winners
 * @property {number | null} minScore
 */

export {};
