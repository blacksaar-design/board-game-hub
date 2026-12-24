// @ts-check
/**
 * Einheitliches Bot-Interface gemäß ADR 0001.
 * Bots erhalten ausschließlich `PlayerObservation` und `legalActions` —
 * niemals Zugriff auf den echten `GameState` oder die `engine`.
 */

/**
 * @typedef {import("../observations/builder.js").PlayerObservation} PlayerObservation
 * @typedef {import("../types.js").Action} Action
 */

/**
 * @typedef {Object} Bot
 * @property {string} id
 * @property {string} name
 * @property {"baseline" | "easy" | "medium" | "hard" | "ai"} difficulty
 * @property {(playerId: number, seed: number | string) => void} [reset]
 * @property {(observation: Readonly<PlayerObservation>, legalActions: ReadonlyArray<Readonly<Action>>) => Readonly<Action>} chooseAction
 */

/**
 * Prüft, ob zwei Aktionen identisch sind.
 * @param {Readonly<Action>} a
 * @param {Readonly<Action>} b
 * @returns {boolean}
 */
export function actionsEqual(a, b) {
  return a.type === b.type && a.playerId === b.playerId && a.position === b.position;
}

/**
 * Stellt sicher, dass die gewählte Bot-Aktion in `legalActions` enthalten ist.
 * @param {Readonly<Action> | null | undefined} chosen
 * @param {ReadonlyArray<Readonly<Action>>} legalActions
 * @param {string} botId
 * @returns {Readonly<Action>}
 */
export function assertLegalChoice(chosen, legalActions, botId) {
  if (!chosen || typeof chosen !== "object") {
    throw new Error(`Bot "${botId}" hat keine gültige Aktion zurückgegeben.`);
  }
  const match = legalActions.find((legal) => actionsEqual(legal, chosen));
  if (!match) {
    throw new Error(
      `Bot "${botId}" hat eine illegale Aktion gewählt: ${JSON.stringify(chosen)}.`,
    );
  }
  return match;
}

/**
 * Lokaler, kleiner Mulberry32-PRNG für Bots (vermeidet Import von `engine/`).
 * @param {number | string} seed
 * @returns {() => number}
 */
export function createBotRng(seed) {
  let state = 0x811c9dc5;
  const text = String(seed);
  for (let i = 0; i < text.length; i += 1) {
    state ^= text.charCodeAt(i);
    state = Math.imul(state, 0x01000193);
  }
  state >>>= 0;

  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
