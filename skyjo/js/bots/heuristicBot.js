// @ts-check
/**
 * Regelbasierte Heuristik-Bots in drei Schwierigkeitsstufen (`easy`, `medium`, `hard`).
 * Nutzen ausschließlich öffentliche Informationen aus `PlayerObservation` —
 * kein Zugriff auf `GameState`, `engine/` oder verdeckte Karten.
 */

import { ActionType } from "../types.js";
import { createBotRng } from "./base.js";

/**
 * @typedef {import("./base.js").Bot} Bot
 * @typedef {import("../observations/builder.js").PlayerObservation} PlayerObservation
 * @typedef {import("../observations/builder.js").ObservedPlayer} ObservedPlayer
 * @typedef {import("../observations/builder.js").ObservedSlot} ObservedSlot
 * @typedef {import("../types.js").Action} Action
 */

/** Klassischer Erwartungswert einer unbekannten Karte: 760 / 150 ≈ 5.0667 */
const CLASSIC_PRIOR_MEAN = 760 / 150;

/** Klassische Kartenverteilung für öffentliches Kartenzählen (nur für `hard`). */
const CLASSIC_CARD_COUNTS = Object.freeze([
  [-2, 5],
  [-1, 10],
  [0, 15],
  [1, 10],
  [2, 10],
  [3, 10],
  [4, 10],
  [5, 10],
  [6, 10],
  [7, 10],
  [8, 10],
  [9, 10],
  [10, 10],
  [11, 10],
  [12, 10],
]);

/**
 * Berechnet den bedingten Erwartungswert einer unbekannten Karte aus allen
 * aktuell öffentlich sichtbaren Karten der `PlayerObservation`.
 * @param {Readonly<PlayerObservation>} obs
 * @returns {number}
 */
function estimateUnknownCardMean(obs) {
  /** @type {Map<number, number>} */
  const remaining = new Map();
  let totalCount = 0;
  let totalSum = 0;

  for (const [value, count] of CLASSIC_CARD_COUNTS) {
    remaining.set(value, count);
    totalCount += count;
    totalSum += value * count;
  }

  /** @param {number | null} value */
  const subtractVisible = (value) => {
    if (value === null) return;
    const current = remaining.get(value) ?? 0;
    if (current > 0) {
      remaining.set(value, current - 1);
      totalCount -= 1;
      totalSum -= value;
    }
  };

  for (const player of obs.players) {
    for (const slot of player.slots) {
      if (slot.status === "revealed") {
        subtractVisible(slot.value);
      }
    }
  }
  subtractVisible(obs.topDiscardCard);
  subtractVisible(obs.pendingDrawnCard);

  return totalCount > 0 ? totalSum / totalCount : CLASSIC_PRIOR_MEAN;
}

/**
 * Liefert alle Slot-Indizes derselben Spalte wie `position`.
 * @param {number} position
 * @param {number} boardCols
 * @param {number} boardRows
 * @returns {number[]}
 */
function getColumnSiblings(position, boardCols, boardRows) {
  const col = position % boardCols;
  /** @type {number[]} */
  const indices = [];
  for (let row = 0; row < boardRows; row += 1) {
    const idx = row * boardCols + col;
    if (idx !== position) {
      indices.push(idx);
    }
  }
  return indices;
}

/**
 * Schätzt die Punktersparnis (positiv = besser für uns), wenn `newValue` auf
 * `position` gelegt wird — inklusive Spaltenabbau und Paar-Aufbau.
 * @param {Readonly<ObservedPlayer>} self
 * @param {number} position
 * @param {number} newValue
 * @param {Readonly<PlayerObservation>} obs
 * @param {number} unknownMean
 * @param {"easy" | "medium" | "hard"} level
 * @returns {number}
 */
function scorePlacement(self, position, newValue, obs, unknownMean, level) {
  const target = self.slots[position];
  if (target.status === "cleared") {
    return -Infinity;
  }

  const oldExpected = target.status === "revealed" ? (target.value ?? 0) : unknownMean;
  let score = oldExpected - newValue;

  const siblings = getColumnSiblings(position, obs.boardCols, obs.boardRows);
  const revealedSiblings = siblings
    .map((idx) => self.slots[idx])
    .filter((s) => s.status === "revealed");

  // Spaltenabbau-Prüfung: Alle anderen Karten in der Spalte sind offen und gleich `newValue`
  const completesColumn =
    revealedSiblings.length === siblings.length &&
    revealedSiblings.every((s) => s.value === newValue);

  if (completesColumn) {
    // 3 gleiche positive Karten zu entfernen spart 3 * newValue.
    // 3 gleiche negative Karten zu entfernen vernichtet Minuspunkte (kostet 3 * |newValue|)!
    if (level === "easy") {
      score += newValue > 0 ? newValue * 2 : -2;
    } else {
      const removedCardsTotal = 3 * newValue;
      score += removedCardsTotal;
    }
  } else if (level !== "easy") {
    // Paar-Bildung mit einer zweiten offenen Karte derselben Spalte
    const matchesOneSibling = revealedSiblings.some((s) => s.value === newValue);
    const hasHiddenSibling = siblings.some((idx) => self.slots[idx].status === "hidden");
    const matchingExisting =
      target.status === "revealed" &&
      revealedSiblings.some((s) => s.value === target.value && (target.value ?? 0) > 0);

    if (matchesOneSibling) {
      if (newValue > 0) {
        score += (level === "hard" ? 0.55 : 0.35) * newValue + (hasHiddenSibling ? 0.6 : 0.2);
      } else if (newValue < 0) {
        // Ein Paar negativer Karten will man eigentlich NICHT versehentlich abbauen,
        // aber einzelne negative Karten behalten ist super -> leichter Malus nur bei Risiko
        score -= 0.1;
      }
    }
    if (matchingExisting && target.value !== newValue) {
      // Bestehendes positives Paar zu zerstören kostet strategischen Wert
      score -= (level === "hard" ? 0.5 : 0.3) * (target.value ?? 0);
    }
  }

  // `hard`: Wenn ein Gegner kurz vor Ende ist, vorsichtiger spielen (niedrigere Werte priorisieren)
  if (level === "hard") {
    const minOpponentHidden = Math.min(
      ...obs.players.filter((p) => !p.isSelf).map((p) => p.hiddenCount),
    );
    if (minOpponentHidden <= 2 && target.status === "hidden") {
      score += 0.35;
    }

    // Eigene letzte verdeckte Karte: Abschluss-Risiko (Verdopplung bei Gleichstand/höherer Summe)
    if (self.hiddenCount === 1 && target.status === "hidden") {
      const projectedSelf = self.visibleSum + newValue;
      const bestOpponentProjected = Math.min(
        ...obs.players
          .filter((p) => !p.isSelf)
          .map((p) => p.visibleSum + p.hiddenCount * unknownMean),
      );
      if (projectedSelf > 0 && projectedSelf >= bestOpponentProjected - 1.5) {
        score -= 2.5;
      }
    }
  }

  return score;
}

/**
 * Schätzt die Qualität des Abwerfens der gezogenen Karte + Aufdeckens von `position`.
 * @param {Readonly<ObservedPlayer>} self
 * @param {number} position
 * @param {Readonly<PlayerObservation>} obs
 * @param {"easy" | "medium" | "hard"} level
 * @returns {number}
 */
function scoreReveal(self, position, obs, level) {
  if (level === "easy") {
    return 0;
  }
  const siblings = getColumnSiblings(position, obs.boardCols, obs.boardRows);
  const revealedSiblings = siblings
    .map((idx) => self.slots[idx])
    .filter((s) => s.status === "revealed");

  let score = 0;
  // Eine verdeckte Karte in einer Spalte mit positivem Paar aufzudecken bringt Chance auf Abbau
  if (
    revealedSiblings.length === siblings.length &&
    revealedSiblings.every((s) => s.value === revealedSiblings[0].value && (s.value ?? 0) > 0)
  ) {
    score += 0.4;
  }

  // Bei eigenem letzten verdeckten Slot Risiko prüfen
  if (level === "hard" && self.hiddenCount === 1) {
    const unknownMean = estimateUnknownCardMean(obs);
    const projectedSelf = self.visibleSum + unknownMean;
    const bestOpponentProjected = Math.min(
      ...obs.players
        .filter((p) => !p.isSelf)
        .map((p) => p.visibleSum + p.hiddenCount * unknownMean),
    );
    if (projectedSelf > 0 && projectedSelf >= bestOpponentProjected - 1.5) {
      score -= 1.8;
    }
  }

  return score;
}

/**
 * Erstellt einen Heuristik-Bot für die gewählte Schwierigkeitsstufe.
 * @param {{ level?: "easy" | "medium" | "hard", id?: string, seed?: number | string }} [options]
 * @returns {Bot}
 */
export function createHeuristicBot(options = {}) {
  const level = options.level ?? "medium";
  const id = options.id ?? `heuristic-${level}`;
  const labelMap = {
    easy: "Heuristik (Leicht)",
    medium: "Heuristik (Mittel)",
    hard: "Heuristik (Stark)",
  };
  let nextFloat = createBotRng(options.seed ?? `${id}-default`);

  return {
    id,
    name: labelMap[level],
    difficulty: level,

    reset(playerId, seed) {
      nextFloat = createBotRng(`${id}:${seed}:${playerId}`);
    },

    chooseAction(obs, legalActions) {
      if (legalActions.length === 0) {
        throw new Error(`Bot "${id}" erhielt keine legalen Aktionen.`);
      }
      if (legalActions.length === 1) {
        return legalActions[0];
      }

      const self = obs.players[obs.viewerId];
      const unknownMean = level === "hard" ? estimateUnknownCardMean(obs) : CLASSIC_PRIOR_MEAN;
      const noiseScale = level === "easy" ? 2.2 : level === "medium" ? 0.15 : 0;

      /** @param {number} baseScore */
      const withNoise = (baseScore) =>
        noiseScale > 0 ? baseScore + (nextFloat() - 0.5) * noiseScale : baseScore;

      // 1) Initiales Aufdecken: zwei feste/verteilte Positionen (leicht randomisiert für Varianz)
      if (legalActions[0].type === ActionType.REVEAL_INITIAL) {
        const pick = Math.floor(nextFloat() * legalActions.length);
        return legalActions[pick];
      }

      // 2) Quelle wählen: oberste Ablagekarte nehmen vs. vom Nachziehstapel ziehen
      const drawAction = legalActions.find((a) => a.type === ActionType.DRAW_DECK);
      if (drawAction) {
        const discardActions = legalActions.filter((a) => a.type === ActionType.TAKE_DISCARD);
        const topDiscard = obs.topDiscardCard;

        let bestDiscardAction = discardActions[0] ?? null;
        let bestDiscardScore = -Infinity;
        if (topDiscard !== null) {
          for (const action of discardActions) {
            if (action.position === undefined) continue;
            const s = withNoise(
              scorePlacement(self, action.position, topDiscard, obs, unknownMean, level),
            );
            if (s > bestDiscardScore) {
              bestDiscardScore = s;
              bestDiscardAction = action;
            }
          }
        }

        // Schwellenwert für "Ablagekarte nehmen statt blind ziehen":
        // Ziehen liefert zusätzlich die Option "abwerfen & verdeckte Karte aufdecken".
        const takeThreshold =
          level === "easy"
            ? 2.0
            : level === "medium"
              ? Math.max(1.2, unknownMean - 2.6)
              : Math.max(1.0, unknownMean - 2.8);

        if (
          bestDiscardAction !== null &&
          topDiscard !== null &&
          (bestDiscardScore >= takeThreshold || (level !== "easy" && topDiscard <= 0 && bestDiscardScore > 0))
        ) {
          return bestDiscardAction;
        }
        return drawAction;
      }

      // 3) Gezogene Karte auflösen: bestes Tauschen vs. Abwerfen & Aufdecken
      const drawnValue = obs.pendingDrawnCard;
      if (drawnValue === null) {
        return legalActions[0];
      }

      let bestAction = legalActions[0];
      let bestScore = -Infinity;
      for (const action of legalActions) {
        if (action.position === undefined) continue;
        const base =
          action.type === ActionType.SWAP_DRAWN
            ? scorePlacement(self, action.position, drawnValue, obs, unknownMean, level)
            : scoreReveal(self, action.position, obs, level);
        const scored = withNoise(base);
        if (scored > bestScore) {
          bestScore = scored;
          bestAction = action;
        }
      }
      return bestAction;
    },
  };
}
