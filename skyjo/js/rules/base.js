// @ts-check
/**
 * Regel-Schnittstelle, Konfigurations-Validierung und Hilfsfunktionen
 * für erweiterbare Skyjo-Regelvarianten.
 */

/**
 * @typedef {import("../types.js").RuleConfig} RuleConfig
 * @typedef {import("../types.js").PlayerSlots} PlayerSlots
 * @typedef {import("../types.js").StartingPlayerResult} StartingPlayerResult
 * @typedef {import("../types.js").RoundScoreResult} RoundScoreResult
 * @typedef {import("../types.js").GameEndResult} GameEndResult
 */

/**
 * @typedef {Object} RuleSet
 * @property {string} id
 * @property {string} name
 * @property {Readonly<RuleConfig>} config
 * @property {() => number[]} createDeck
 * @property {(numPlayers: number) => void} validatePlayerCount
 * @property {(col: number) => number[]} getColumnIndices
 * @property {(slots: PlayerSlots) => number[]} findClearableColumns
 * @property {(initialSums: number[], rngNextFloat: () => number) => StartingPlayerResult} selectStartingPlayer
 * @property {(boards: PlayerSlots[], finisherIndex: number) => RoundScoreResult} calculateRoundScores
 * @property {(totalScores: number[]) => GameEndResult} checkGameEnd
 */

/**
 * Validiert und friert eine Regelkonfiguration tief ein.
 * @param {RuleConfig} config
 * @returns {Readonly<RuleConfig>}
 */
export function freezeRuleConfig(config) {
  if (!Number.isInteger(config.minPlayers) || config.minPlayers < 2) {
    throw new RangeError(`minPlayers muss eine Ganzzahl >= 2 sein (erhalten: ${config.minPlayers}).`);
  }
  if (!Number.isInteger(config.maxPlayers) || config.maxPlayers < config.minPlayers) {
    throw new RangeError(
      `maxPlayers muss >= minPlayers sein (erhalten: ${config.maxPlayers} < ${config.minPlayers}).`,
    );
  }
  if (!Number.isInteger(config.boardCols) || config.boardCols < 1) {
    throw new RangeError(`boardCols muss >= 1 sein (erhalten: ${config.boardCols}).`);
  }
  if (!Number.isInteger(config.boardRows) || config.boardRows < 1) {
    throw new RangeError(`boardRows muss >= 1 sein (erhalten: ${config.boardRows}).`);
  }
  const boardSize = config.boardCols * config.boardRows;
  if (
    !Number.isInteger(config.initialRevealCount) ||
    config.initialRevealCount < 0 ||
    config.initialRevealCount > boardSize
  ) {
    throw new RangeError(
      `initialRevealCount muss zwischen 0 und ${boardSize} liegen (erhalten: ${config.initialRevealCount}).`,
    );
  }
  if (!Array.isArray(config.deckDistribution) || config.deckDistribution.length === 0) {
    throw new RangeError("deckDistribution darf nicht leer sein.");
  }

  let totalCards = 0;
  const frozenDeck = config.deckDistribution.map((entry) => {
    if (!Number.isInteger(entry.value) || !Number.isInteger(entry.count) || entry.count <= 0) {
      throw new RangeError(
        `Ungültiger Deck-Eintrag: value=${entry.value}, count=${entry.count}.`,
      );
    }
    totalCards += entry.count;
    return Object.freeze({ value: entry.value, count: entry.count });
  });

  // Mindestens 1 Karte je Spieler plus 1 Ablagekarte
  if (totalCards < config.maxPlayers * boardSize + 1) {
    throw new RangeError(
      `Deck hat nur ${totalCards} Karten, benötigt werden mindestens ${config.maxPlayers * boardSize + 1} für ${config.maxPlayers} Spieler.`,
    );
  }

  return Object.freeze({
    ...config,
    deckDistribution: Object.freeze(frozenDeck),
  });
}

/**
 * Erstellt ein ungemischtes Deck anhand der Kartenverteilung.
 * @param {ReadonlyArray<Readonly<{ value: number, count: number }>>} distribution
 * @returns {number[]}
 */
export function buildDeckFromDistribution(distribution) {
  /** @type {number[]} */
  const deck = [];
  for (const { value, count } of distribution) {
    for (let i = 0; i < count; i += 1) {
      deck.push(value);
    }
  }
  return deck;
}

/**
 * Berechnet die linearen Board-Indizes einer Spalte (row-major).
 * @param {number} col
 * @param {number} boardCols
 * @param {number} boardRows
 * @returns {number[]}
 */
export function getColumnIndices(col, boardCols, boardRows) {
  if (!Number.isInteger(col) || col < 0 || col >= boardCols) {
    throw new RangeError(`Ungültige Spalte: ${col} (erlaubt: 0..${boardCols - 1}).`);
  }
  /** @type {number[]} */
  const indices = [];
  for (let row = 0; row < boardRows; row += 1) {
    indices.push(row * boardCols + col);
  }
  return indices;
}
