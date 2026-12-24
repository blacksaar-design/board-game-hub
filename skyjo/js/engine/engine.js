// @ts-check
/**
 * Spiel-Engine (reiner Zustandsautomat): erzeugt neue Partien, liefert legale Aktionen,
 * wendet Züge deterministisch an (ohne Eingabezustände zu mutieren) und gibt Events zurück.
 */

import { CLASSIC_RULES } from "../rules/classic.js";
import { ActionType, EventType, GamePhase, TurnSubPhase } from "../types.js";
import { createRng, createRngFromState } from "./rng.js";
import { cloneState, countHiddenCards, sumRevealedCards } from "./state.js";

export { cloneState } from "./state.js";

/**
 * @typedef {import("./state.js").GameState} GameState
 * @typedef {import("./rng.js").SeededRng} SeededRng
 * @typedef {import("../rules/base.js").RuleSet} RuleSet
 * @typedef {import("../types.js").Action} Action
 * @typedef {import("../types.js").GameEvent} GameEvent
 * @typedef {import("../types.js").PlayerSlots} PlayerSlots
 */

/**
 * @typedef {Object} StepResult
 * @property {GameState} state
 * @property {GameEvent[]} events
 */

/**
 * Prüft einen Board-Index auf Gültigkeit.
 * @param {number | undefined} position
 * @param {number} boardSize
 * @returns {number}
 */
function requireValidPosition(position, boardSize) {
  if (
    typeof position !== "number" ||
    !Number.isInteger(position) ||
    position < 0 ||
    position >= boardSize
  ) {
    throw new RangeError(
      `Ungültige Position: ${String(position)} (erlaubt: 0..${boardSize - 1}).`,
    );
  }
  return position;
}

/**
 * Teilt eine neue Runde deterministisch aus und mutiert `state` (nur intern genutzt).
 * @param {GameState} state
 * @param {Readonly<RuleSet>} ruleSet
 * @param {SeededRng} rng
 * @returns {GameEvent[]}
 */
function dealRound(state, ruleSet, rng) {
  const { boardCols, boardRows, initialRevealCount } = ruleSet.config;
  const boardSize = boardCols * boardRows;

  const deck = ruleSet.createDeck();
  rng.shuffleInPlace(deck);

  /** @type {PlayerSlots[]} */
  const boards = [];
  for (let p = 0; p < state.numPlayers; p += 1) {
    /** @type {PlayerSlots} */
    const slots = [];
    for (let i = 0; i < boardSize; i += 1) {
      const value = deck.pop();
      if (value === undefined) {
        throw new Error("Deck ist beim Austeilen unerwartet leer.");
      }
      slots.push({ value, revealed: false });
    }
    boards.push(slots);
  }

  const firstDiscard = deck.pop();
  if (firstDiscard === undefined) {
    throw new Error("Deck ist leer — keine Start-Ablagekarte verfügbar.");
  }

  state.boards = boards;
  state.drawPile = deck;
  state.discardPile = [firstDiscard];
  state.pendingDrawnCard = null;
  state.startingPlayer = null;
  state.finisherIndex = null;
  state.finalTurnsRemaining = [];
  state.lastRoundResult = null;
  state.initialRevealedCounts = new Array(state.numPlayers).fill(0);
  state.turnSubPhase = TurnSubPhase.CHOOSE_SOURCE;
  state.currentPlayer = 0;
  state.phase = initialRevealCount === 0 ? GamePhase.PLAYING : GamePhase.INITIAL_REVEAL;
  state.rngState = rng.getState();

  /** @type {GameEvent[]} */
  const events = [
    {
      type: EventType.ROUND_STARTED,
      payload: {
        roundNumber: state.roundNumber,
        numPlayers: state.numPlayers,
        topDiscardCard: firstDiscard,
        drawPileCount: state.drawPile.length,
      },
    },
  ];

  // Sonderfall (z. B. künftige Variante mit initialRevealCount === 0)
  if (initialRevealCount === 0) {
    const startResult = ruleSet.selectStartingPlayer(
      new Array(state.numPlayers).fill(0),
      rng.nextFloat,
    );
    state.startingPlayer = startResult.playerIndex;
    state.currentPlayer = startResult.playerIndex;
    state.rngState = rng.getState();
    events.push({
      type: EventType.STARTING_PLAYER_SELECTED,
      payload: {
        playerId: startResult.playerIndex,
        initialSums: new Array(state.numPlayers).fill(0),
        tiedIndices: startResult.tiedIndices,
        wasRandomTieBreak: startResult.wasRandomTieBreak,
      },
    });
  }

  return events;
}

/**
 * Stellt sicher, dass der Nachziehstapel mindestens eine Karte enthält.
 * Mischt bei Bedarf den Ablagestapel (außer der obersten Karte) deterministisch neu.
 * @param {GameState} state
 * @param {SeededRng} rng
 * @param {GameEvent[]} events
 */
function ensureDrawPile(state, rng, events) {
  if (state.drawPile.length > 0) {
    return;
  }
  if (state.discardPile.length <= 1) {
    throw new Error("Nachziehstapel und Ablagestapel enthalten keine mischbaren Karten mehr.");
  }

  const topDiscard = state.discardPile.pop();
  if (topDiscard === undefined) {
    throw new Error("Ablagestapel ist leer.");
  }
  const recycled = state.discardPile.splice(0, state.discardPile.length);
  rng.shuffleInPlace(recycled);
  state.drawPile = recycled;
  state.discardPile.push(topDiscard);
  state.rngState = rng.getState();

  events.push({
    type: EventType.DECK_RESHUFFLED,
    payload: {
      newDrawPileCount: state.drawPile.length,
      topDiscardCard: topDiscard,
    },
  });
}

/**
 * Baut alle vollständigen, offenen Spalten gleicher Kartenwerte eines Spielers ab.
 * @param {GameState} state
 * @param {Readonly<RuleSet>} ruleSet
 * @param {number} playerId
 * @param {GameEvent[]} events
 */
function clearPlayerColumns(state, ruleSet, playerId, events) {
  const slots = state.boards[playerId];
  const columns = ruleSet.findClearableColumns(slots);
  for (const col of columns) {
    const indices = ruleSet.getColumnIndices(col);
    const first = slots[indices[0]];
    if (first === null) {
      continue;
    }
    const cardValue = first.value;
    for (const idx of indices) {
      const slot = slots[idx];
      if (slot !== null) {
        state.discardPile.push(slot.value);
        slots[idx] = null;
      }
    }
    events.push({
      type: EventType.COLUMN_CLEARED,
      payload: {
        playerId,
        column: col,
        value: cardValue,
        positions: indices,
      },
    });
  }
}

/**
 * Schließt die laufende Runde ab: deckt alle verdeckten Karten auf, baut ggf. Spalten ab,
 * berechnet Punkte (inkl. Verdopplung) und prüft das Spielende.
 * @param {GameState} state
 * @param {Readonly<RuleSet>} ruleSet
 * @param {GameEvent[]} events
 */
function finalizeRound(state, ruleSet, events) {
  /** @type {Array<{ playerId: number, position: number, value: number }>} */
  const revealedCards = [];
  for (let p = 0; p < state.numPlayers; p += 1) {
    const slots = state.boards[p];
    for (let i = 0; i < slots.length; i += 1) {
      const slot = slots[i];
      if (slot !== null && !slot.revealed) {
        slot.revealed = true;
        revealedCards.push({ playerId: p, position: i, value: slot.value });
      }
    }
  }
  events.push({
    type: EventType.ALL_CARDS_REVEALED,
    payload: { revealedCards },
  });

  if (ruleSet.config.clearColumnsOnFinalReveal) {
    for (let p = 0; p < state.numPlayers; p += 1) {
      clearPlayerColumns(state, ruleSet, p, events);
    }
  }

  if (state.finisherIndex === null) {
    throw new Error("Rundenende ohne finisherIndex ist ungültig.");
  }

  const roundResult = ruleSet.calculateRoundScores(state.boards, state.finisherIndex);
  state.lastRoundResult = roundResult;
  for (let p = 0; p < state.numPlayers; p += 1) {
    state.totalScores[p] += roundResult.finalScores[p];
  }

  events.push({
    type: EventType.ROUND_ENDED,
    payload: {
      roundNumber: state.roundNumber,
      ...roundResult,
      totalScores: state.totalScores.slice(),
    },
  });

  const endResult = ruleSet.checkGameEnd(state.totalScores);
  if (endResult.ended) {
    state.phase = GamePhase.GAME_END;
    state.winners = endResult.winners.slice();
    events.push({
      type: EventType.GAME_ENDED,
      payload: {
        winners: endResult.winners.slice(),
        minScore: endResult.minScore,
        totalScores: state.totalScores.slice(),
      },
    });
  } else {
    state.phase = GamePhase.ROUND_END;
  }
}

/**
 * Beendet einen vollständigen Spielerzug und wechselt zum nächsten Spieler oder Rundenende.
 * @param {GameState} state
 * @param {Readonly<RuleSet>} ruleSet
 * @param {number} playerId
 * @param {GameEvent[]} events
 */
function finishTurn(state, ruleSet, playerId, events) {
  state.turnSubPhase = TurnSubPhase.CHOOSE_SOURCE;
  state.pendingDrawnCard = null;

  if (state.phase === GamePhase.PLAYING) {
    if (countHiddenCards(state.boards[playerId]) === 0) {
      state.phase = GamePhase.FINAL_TURNS;
      state.finisherIndex = playerId;
      /** @type {number[]} */
      const remaining = [];
      for (let offset = 1; offset < state.numPlayers; offset += 1) {
        remaining.push((playerId + offset) % state.numPlayers);
      }
      state.finalTurnsRemaining = remaining;
      state.currentPlayer = remaining[0];
      events.push({
        type: EventType.FINAL_TURNS_TRIGGERED,
        payload: {
          finisherIndex: playerId,
          remainingPlayers: remaining.slice(),
        },
      });
      return;
    }
    state.currentPlayer = (playerId + 1) % state.numPlayers;
    return;
  }

  if (state.phase === GamePhase.FINAL_TURNS) {
    state.finalTurnsRemaining.shift();
    if (state.finalTurnsRemaining.length === 0) {
      finalizeRound(state, ruleSet, events);
      return;
    }
    state.currentPlayer = state.finalTurnsRemaining[0];
  }
}

/**
 * Erstellt eine neue Skyjo-Partie (Runde 1, Phase `initial_reveal`).
 * @param {{ numPlayers: number, seed: number | string, ruleSet?: Readonly<RuleSet> }} options
 * @returns {StepResult}
 */
export function createGame({ numPlayers, seed, ruleSet = CLASSIC_RULES }) {
  ruleSet.validatePlayerCount(numPlayers);
  const rng = createRng(seed);

  /** @type {GameState} */
  const state = {
    ruleSetId: ruleSet.id,
    numPlayers,
    boardCols: ruleSet.config.boardCols,
    boardRows: ruleSet.config.boardRows,
    seed,
    rngState: rng.getState(),
    roundNumber: 1,
    phase: GamePhase.INITIAL_REVEAL,
    turnSubPhase: TurnSubPhase.CHOOSE_SOURCE,
    currentPlayer: 0,
    startingPlayer: null,
    finisherIndex: null,
    finalTurnsRemaining: [],
    pendingDrawnCard: null,
    drawPile: [],
    discardPile: [],
    boards: [],
    initialRevealedCounts: new Array(numPlayers).fill(0),
    totalScores: new Array(numPlayers).fill(0),
    lastRoundResult: null,
    winners: [],
    actionCount: 0,
  };

  const events = dealRound(state, ruleSet, rng);
  return { state, events };
}

/**
 * Startet die nächste Runde nach `GamePhase.ROUND_END`.
 * @param {GameState} prevState
 * @param {Readonly<RuleSet>} [ruleSet]
 * @returns {StepResult}
 */
export function startNextRound(prevState, ruleSet = CLASSIC_RULES) {
  if (prevState.phase !== GamePhase.ROUND_END) {
    throw new Error(
      `startNextRound ist nur in Phase "${GamePhase.ROUND_END}" erlaubt (aktuell: "${prevState.phase}").`,
    );
  }
  const state = cloneState(prevState);
  const rng = createRngFromState(state.rngState);
  state.roundNumber += 1;
  const events = dealRound(state, ruleSet, rng);
  return { state, events };
}

/**
 * Liefert alle legalen Aktionen für den aktuell aktiven Spieler (`state.currentPlayer`).
 * @param {GameState} state
 * @param {Readonly<RuleSet>} [ruleSet]
 * @returns {Action[]}
 */
export function getLegalActions(state, ruleSet = CLASSIC_RULES) {
  if (state.phase === GamePhase.ROUND_END || state.phase === GamePhase.GAME_END) {
    return [];
  }

  const playerId = state.currentPlayer;
  const slots = state.boards[playerId];
  /** @type {Action[]} */
  const actions = [];

  if (state.phase === GamePhase.INITIAL_REVEAL) {
    for (let i = 0; i < slots.length; i += 1) {
      const slot = slots[i];
      if (slot !== null && !slot.revealed) {
        actions.push({ type: ActionType.REVEAL_INITIAL, playerId, position: i });
      }
    }
    return actions;
  }

  if (state.turnSubPhase === TurnSubPhase.CHOOSE_SOURCE) {
    if (state.discardPile.length > 0) {
      for (let i = 0; i < slots.length; i += 1) {
        if (slots[i] !== null) {
          actions.push({ type: ActionType.TAKE_DISCARD, playerId, position: i });
        }
      }
    }
    if (state.drawPile.length > 0 || state.discardPile.length > 1) {
      actions.push({ type: ActionType.DRAW_DECK, playerId });
    }
    return actions;
  }

  if (state.turnSubPhase === TurnSubPhase.RESOLVE_DRAWN) {
    for (let i = 0; i < slots.length; i += 1) {
      const slot = slots[i];
      if (slot !== null) {
        actions.push({ type: ActionType.SWAP_DRAWN, playerId, position: i });
        if (!slot.revealed) {
          actions.push({
            type: ActionType.DISCARD_DRAWN_AND_REVEAL,
            playerId,
            position: i,
          });
        }
      }
    }
    return actions;
  }

  // Defensive Prüfung (ruleSet bleibt Teil der Signatur für künftige Varianten-Einschränkungen).
  void ruleSet;
  return actions;
}

/**
 * Wendet eine Aktion deterministisch an und gibt einen neuen `GameState` plus Events zurück.
 * Der übergebene `prevState` bleibt unverändert.
 * @param {GameState} prevState
 * @param {Action} action
 * @param {Readonly<RuleSet>} [ruleSet]
 * @returns {StepResult}
 */
export function applyAction(prevState, action, ruleSet = CLASSIC_RULES) {
  if (prevState.phase === GamePhase.ROUND_END || prevState.phase === GamePhase.GAME_END) {
    throw new Error(`Keine Spielzüge in Phase "${prevState.phase}" erlaubt.`);
  }
  if (!action || typeof action !== "object") {
    throw new TypeError("Aktion muss ein Objekt sein.");
  }
  if (action.playerId !== prevState.currentPlayer) {
    throw new Error(
      `Spieler ${action.playerId} ist nicht am Zug (aktuell: ${prevState.currentPlayer}).`,
    );
  }

  const state = cloneState(prevState);
  const rng = createRngFromState(state.rngState);
  const playerId = state.currentPlayer;
  const slots = state.boards[playerId];
  const boardSize = state.boardCols * state.boardRows;
  /** @type {GameEvent[]} */
  const events = [];

  if (state.phase === GamePhase.INITIAL_REVEAL) {
    if (action.type !== ActionType.REVEAL_INITIAL) {
      throw new Error(`In Phase "${GamePhase.INITIAL_REVEAL}" ist nur "${ActionType.REVEAL_INITIAL}" erlaubt.`);
    }
    const pos = requireValidPosition(action.position, boardSize);
    const slot = slots[pos];
    if (slot === null || slot.revealed) {
      throw new Error(`Position ${pos} kann nicht aufgedeckt werden.`);
    }
    slot.revealed = true;
    state.initialRevealedCounts[playerId] += 1;
    state.actionCount += 1;
    events.push({
      type: EventType.INITIAL_CARD_REVEALED,
      payload: { playerId, position: pos, value: slot.value },
    });

    if (state.initialRevealedCounts[playerId] >= ruleSet.config.initialRevealCount) {
      if (playerId + 1 < state.numPlayers) {
        state.currentPlayer = playerId + 1;
      } else {
        const initialSums = state.boards.map((board) => sumRevealedCards(board));
        const startResult = ruleSet.selectStartingPlayer(initialSums, rng.nextFloat);
        state.startingPlayer = startResult.playerIndex;
        state.currentPlayer = startResult.playerIndex;
        state.phase = GamePhase.PLAYING;
        state.turnSubPhase = TurnSubPhase.CHOOSE_SOURCE;
        state.rngState = rng.getState();
        events.push({
          type: EventType.STARTING_PLAYER_SELECTED,
          payload: {
            playerId: startResult.playerIndex,
            initialSums,
            tiedIndices: startResult.tiedIndices,
            wasRandomTieBreak: startResult.wasRandomTieBreak,
          },
        });
      }
    }

    return { state, events };
  }

  const allowColumnClear =
    state.phase === GamePhase.PLAYING || ruleSet.config.clearColumnsDuringFinalTurns;

  if (state.turnSubPhase === TurnSubPhase.CHOOSE_SOURCE) {
    if (action.type === ActionType.TAKE_DISCARD) {
      const pos = requireValidPosition(action.position, boardSize);
      const target = slots[pos];
      if (target === null) {
        throw new Error(`Position ${pos} ist bereits abgebaut.`);
      }
      const takenValue = state.discardPile.pop();
      if (takenValue === undefined) {
        throw new Error("Ablagestapel ist leer.");
      }
      const replacedValue = target.value;
      const wasHidden = !target.revealed;
      slots[pos] = { value: takenValue, revealed: true };
      state.discardPile.push(replacedValue);
      state.actionCount += 1;
      events.push({
        type: EventType.DISCARD_TAKEN,
        payload: { playerId, position: pos, takenValue, replacedValue, wasHidden },
      });

      if (allowColumnClear) {
        clearPlayerColumns(state, ruleSet, playerId, events);
      }
      finishTurn(state, ruleSet, playerId, events);
      state.rngState = rng.getState();
      return { state, events };
    }

    if (action.type === ActionType.DRAW_DECK) {
      ensureDrawPile(state, rng, events);
      const drawnValue = state.drawPile.pop();
      if (drawnValue === undefined) {
        throw new Error("Nachziehstapel ist unerwartet leer.");
      }
      state.pendingDrawnCard = drawnValue;
      state.turnSubPhase = TurnSubPhase.RESOLVE_DRAWN;
      state.actionCount += 1;
      state.rngState = rng.getState();
      // Hinweis: `drawnValue` darf von Beobachtern nicht an Gegner weitergegeben werden.
      events.push({
        type: EventType.DECK_DRAWN,
        payload: { playerId, drawPileCount: state.drawPile.length },
      });
      return { state, events };
    }

    throw new Error(`Ungültige Aktion "${action.type}" in Subphase "${state.turnSubPhase}".`);
  }

  if (state.turnSubPhase === TurnSubPhase.RESOLVE_DRAWN) {
    if (state.pendingDrawnCard === null) {
      throw new Error("Keine gezogene Karte vorhanden.");
    }
    const drawnValue = state.pendingDrawnCard;

    if (action.type === ActionType.SWAP_DRAWN) {
      const pos = requireValidPosition(action.position, boardSize);
      const target = slots[pos];
      if (target === null) {
        throw new Error(`Position ${pos} ist bereits abgebaut.`);
      }
      const replacedValue = target.value;
      const wasHidden = !target.revealed;
      slots[pos] = { value: drawnValue, revealed: true };
      state.discardPile.push(replacedValue);
      state.pendingDrawnCard = null;
      state.actionCount += 1;
      events.push({
        type: EventType.DRAWN_SWAPPED,
        payload: { playerId, position: pos, drawnValue, replacedValue, wasHidden },
      });

      if (allowColumnClear) {
        clearPlayerColumns(state, ruleSet, playerId, events);
      }
      finishTurn(state, ruleSet, playerId, events);
      state.rngState = rng.getState();
      return { state, events };
    }

    if (action.type === ActionType.DISCARD_DRAWN_AND_REVEAL) {
      const pos = requireValidPosition(action.position, boardSize);
      const target = slots[pos];
      if (target === null || target.revealed) {
        throw new Error(`Position ${pos} ist nicht verdeckt und kann nicht aufgedeckt werden.`);
      }
      state.discardPile.push(drawnValue);
      target.revealed = true;
      state.pendingDrawnCard = null;
      state.actionCount += 1;
      events.push({
        type: EventType.DRAWN_DISCARDED_AND_REVEALED,
        payload: {
          playerId,
          position: pos,
          discardedDrawnValue: drawnValue,
          revealedValue: target.value,
        },
      });

      if (allowColumnClear) {
        clearPlayerColumns(state, ruleSet, playerId, events);
      }
      finishTurn(state, ruleSet, playerId, events);
      state.rngState = rng.getState();
      return { state, events };
    }

    throw new Error(`Ungültige Aktion "${action.type}" in Subphase "${state.turnSubPhase}".`);
  }

  throw new Error(`Unbekannte Subphase: "${state.turnSubPhase}".`);
}
