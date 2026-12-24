// @ts-check
/**
 * Originale Skyjo-Regeln gemäß verbindlicher Referenz docs/rules_classic.md.
 * Enthält keinen veränderbaren Laufzeitzustand und nutzt niemals Math.random().
 */

import { DEFAULT_BOARD_COLS, DEFAULT_BOARD_ROWS } from "../types.js";
import { buildDeckFromDistribution, freezeRuleConfig, getColumnIndices } from "./base.js";

/** @typedef {import("./base.js").RuleSet} RuleSet */
/** @typedef {import("../types.js").RuleConfig} RuleConfig */
/** @typedef {import("../types.js").PlayerSlots} PlayerSlots */

/** @type {ReadonlyArray<Readonly<{ value: number, count: number }>>} */
export const CLASSIC_DECK_DISTRIBUTION = Object.freeze([
  Object.freeze({ value: -2, count: 5 }),
  Object.freeze({ value: -1, count: 10 }),
  Object.freeze({ value: 0, count: 15 }),
  Object.freeze({ value: 1, count: 10 }),
  Object.freeze({ value: 2, count: 10 }),
  Object.freeze({ value: 3, count: 10 }),
  Object.freeze({ value: 4, count: 10 }),
  Object.freeze({ value: 5, count: 10 }),
  Object.freeze({ value: 6, count: 10 }),
  Object.freeze({ value: 7, count: 10 }),
  Object.freeze({ value: 8, count: 10 }),
  Object.freeze({ value: 9, count: 10 }),
  Object.freeze({ value: 10, count: 10 }),
  Object.freeze({ value: 11, count: 10 }),
  Object.freeze({ value: 12, count: 10 }),
]);

/** @type {Readonly<RuleConfig>} */
export const CLASSIC_RULE_CONFIG = freezeRuleConfig({
  minPlayers: 2,
  maxPlayers: 8,
  boardCols: DEFAULT_BOARD_COLS,
  boardRows: DEFAULT_BOARD_ROWS,
  initialRevealCount: 2,
  gameEndScoreThreshold: 100,
  clearColumnsEnabled: true,
  clearColumnsDuringFinalTurns: true,
  clearColumnsOnFinalReveal: true,
  // Festlegung ADR 0003: Verdopplung erfolgt immer, auch bei negativen Summen (z. B. -2 -> -4).
  doubleFinisherOnlyIfPositive: false,
  startingPlayerTieBreak: "random",
  gameEndTieRule: "shared_victory",
  deckDistribution: CLASSIC_DECK_DISTRIBUTION,
});

/**
 * Berechnet die unmodifizierte Rundensumme einer einzelnen Spielerauslage.
 * Bereits abgebaute Slots (`null`) zählen 0.
 * @param {PlayerSlots} slots
 * @returns {number}
 */
export function sumBoard(slots) {
  let sum = 0;
  for (const slot of slots) {
    if (slot !== null) {
      sum += slot.value;
    }
  }
  return sum;
}

/**
 * Erstellt ein `RuleSet` für klassisches Skyjo (optional mit überschriebener Konfiguration).
 * @param {Partial<RuleConfig>} [overrides]
 * @returns {Readonly<RuleSet>}
 */
export function createClassicRuleSet(overrides = {}) {
  const config =
    Object.keys(overrides).length === 0
      ? CLASSIC_RULE_CONFIG
      : freezeRuleConfig({ ...CLASSIC_RULE_CONFIG, ...overrides });

  const boardSize = config.boardCols * config.boardRows;

  /** @type {RuleSet} */
  const ruleSet = {
    id: "classic",
    name: "Klassisches Skyjo",
    config,

    createDeck() {
      return buildDeckFromDistribution(config.deckDistribution);
    },

    validatePlayerCount(numPlayers) {
      if (
        !Number.isInteger(numPlayers) ||
        numPlayers < config.minPlayers ||
        numPlayers > config.maxPlayers
      ) {
        throw new RangeError(
          `Ungültige Spieleranzahl: ${numPlayers} (erlaubt: ${config.minPlayers}..${config.maxPlayers}).`,
        );
      }
    },

    getColumnIndices(col) {
      return getColumnIndices(col, config.boardCols, config.boardRows);
    },

    findClearableColumns(slots) {
      if (!config.clearColumnsEnabled) {
        return [];
      }
      if (slots.length !== boardSize) {
        throw new RangeError(
          `Ungültige Board-Größe: ${slots.length} (erwartet: ${boardSize}).`,
        );
      }

      /** @type {number[]} */
      const clearable = [];
      for (let col = 0; col < config.boardCols; col += 1) {
        const indices = getColumnIndices(col, config.boardCols, config.boardRows);
        const first = slots[indices[0]];
        if (first === null || !first.revealed) {
          continue;
        }
        let allMatch = true;
        for (let i = 1; i < indices.length; i += 1) {
          const slot = slots[indices[i]];
          if (slot === null || !slot.revealed || slot.value !== first.value) {
            allMatch = false;
            break;
          }
        }
        if (allMatch) {
          clearable.push(col);
        }
      }
      return clearable;
    },

    selectStartingPlayer(initialSums, rngNextFloat) {
      if (!Array.isArray(initialSums) || initialSums.length < config.minPlayers) {
        throw new RangeError("initialSums muss mindestens minPlayers Einträge enthalten.");
      }

      let maxSum = -Infinity;
      for (const value of initialSums) {
        if (!Number.isFinite(value)) {
          throw new RangeError(`Ungültige Startsumme: ${value}.`);
        }
        if (value > maxSum) {
          maxSum = value;
        }
      }

      /** @type {number[]} */
      const tiedIndices = [];
      for (let i = 0; i < initialSums.length; i += 1) {
        if (initialSums[i] === maxSum) {
          tiedIndices.push(i);
        }
      }

      if (tiedIndices.length === 1) {
        return {
          playerIndex: tiedIndices[0],
          tiedIndices,
          wasRandomTieBreak: false,
        };
      }

      const roll = rngNextFloat();
      if (typeof roll !== "number" || !Number.isFinite(roll) || roll < 0 || roll >= 1) {
        throw new RangeError(`rngNextFloat muss einen Wert in [0, 1) liefern (erhalten: ${roll}).`);
      }
      const pick = Math.floor(roll * tiedIndices.length);
      return {
        playerIndex: tiedIndices[pick],
        tiedIndices,
        wasRandomTieBreak: true,
      };
    },

    calculateRoundScores(boards, finisherIndex) {
      ruleSet.validatePlayerCount(boards.length);
      if (
        !Number.isInteger(finisherIndex) ||
        finisherIndex < 0 ||
        finisherIndex >= boards.length
      ) {
        throw new RangeError(
          `Ungültiger finisherIndex: ${finisherIndex} (erlaubt: 0..${boards.length - 1}).`,
        );
      }

      const rawScores = boards.map((slots) => sumBoard(slots));
      const finisherRaw = rawScores[finisherIndex];

      // Eindeutig niedrigster Wert = jeder ANDERE Spieler hat strikt mehr Punkte.
      let finisherWasStrictlyLowest = true;
      for (let i = 0; i < rawScores.length; i += 1) {
        if (i !== finisherIndex && rawScores[i] <= finisherRaw) {
          finisherWasStrictlyLowest = false;
          break;
        }
      }

      const shouldDouble =
        !finisherWasStrictlyLowest && (!config.doubleFinisherOnlyIfPositive || finisherRaw > 0);

      const finalScores = rawScores.slice();
      if (shouldDouble) {
        finalScores[finisherIndex] = finisherRaw * 2;
      }

      return {
        rawScores,
        finalScores,
        finisherIndex,
        finisherWasStrictlyLowest,
        finisherDoubled: shouldDouble,
      };
    },

    checkGameEnd(totalScores) {
      ruleSet.validatePlayerCount(totalScores.length);

      let reachedThreshold = false;
      let minScore = Infinity;
      for (const score of totalScores) {
        if (!Number.isFinite(score)) {
          throw new RangeError(`Ungültiger Punktestand: ${score}.`);
        }
        if (score >= config.gameEndScoreThreshold) {
          reachedThreshold = true;
        }
        if (score < minScore) {
          minScore = score;
        }
      }

      if (!reachedThreshold) {
        return { ended: false, winners: [], minScore: null };
      }

      /** @type {number[]} */
      const winners = [];
      for (let i = 0; i < totalScores.length; i += 1) {
        if (totalScores[i] === minScore) {
          winners.push(i);
        }
      }

      return { ended: true, winners, minScore };
    },
  };

  return Object.freeze(ruleSet);
}

export const CLASSIC_RULES = createClassicRuleSet();
