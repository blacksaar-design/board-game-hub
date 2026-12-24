// @ts-check
/**
 * Registry / Factory für alle verfügbaren Bots und Schwierigkeitsstufen.
 */

import { createHeuristicBot } from "./heuristicBot.js";
import { createRandomBot } from "./randomBot.js";

/** @typedef {import("./base.js").Bot} Bot */

const BOT_FACTORIES = Object.freeze({
  random: (opts = {}) => createRandomBot({ id: opts.id ?? "random", seed: opts.seed }),
  easy: (opts = {}) =>
    createHeuristicBot({ level: "easy", id: opts.id ?? "heuristic-easy", seed: opts.seed }),
  medium: (opts = {}) =>
    createHeuristicBot({ level: "medium", id: opts.id ?? "heuristic-medium", seed: opts.seed }),
  hard: (opts = {}) =>
    createHeuristicBot({ level: "hard", id: opts.id ?? "heuristic-hard", seed: opts.seed }),
});

/**
 * Listet alle registrierten Bot-Typen auf.
 * @returns {string[]}
 */
export function listBotTypes() {
  return Object.keys(BOT_FACTORIES);
}

/**
 * Erzeugt eine Bot-Instanz anhand des registrierten Typs.
 * @param {string} type
 * @param {{ id?: string, seed?: number | string }} [options]
 * @returns {Bot}
 */
export function createBot(type, options = {}) {
  const factory = BOT_FACTORIES[/** @type {keyof typeof BOT_FACTORIES} */ (type)];
  if (!factory) {
    throw new Error(
      `Unbekannter Bot-Typ: "${type}" (verfügbar: ${listBotTypes().join(", ")}).`,
    );
  }
  return factory(options);
}
