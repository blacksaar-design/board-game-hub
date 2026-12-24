// @ts-check
/**
 * Deterministischer Zufalls-Bot (Baseline für Tests, Simulationen und Evaluation).
 */

import { createBotRng } from "./base.js";

/** @typedef {import("./base.js").Bot} Bot */

/**
 * Erstellt einen Zufalls-Bot.
 * @param {{ id?: string, seed?: number | string }} [options]
 * @returns {Bot}
 */
export function createRandomBot(options = {}) {
  const id = options.id ?? "random";
  let nextFloat = createBotRng(options.seed ?? "random-default");

  return {
    id,
    name: "Zufall",
    difficulty: "baseline",

    reset(playerId, seed) {
      nextFloat = createBotRng(`${id}:${seed}:${playerId}`);
    },

    chooseAction(_observation, legalActions) {
      if (legalActions.length === 0) {
        throw new Error(`Bot "${id}" erhielt keine legalen Aktionen.`);
      }
      const index = Math.floor(nextFloat() * legalActions.length);
      return legalActions[index];
    },
  };
}
