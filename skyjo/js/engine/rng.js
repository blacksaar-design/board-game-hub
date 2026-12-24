// @ts-check
/**
 * Deterministischer, seedbarer PRNG (Mulberry32) mit klonbarem 32-Bit-Zustand.
 * Ersetzt jegliche Nutzung von globalem `Math.random()` in Engine und Regeln.
 */

/**
 * Hasht einen beliebigen Seed (Zahl oder String) deterministisch auf uint32.
 * @param {number | string} seed
 * @returns {number}
 */
export function normalizeSeed(seed) {
  if (typeof seed === "number") {
    if (!Number.isFinite(seed)) {
      throw new RangeError(`Seed muss endlich sein (erhalten: ${seed}).`);
    }
    return seed >>> 0;
  }
  if (typeof seed === "string") {
    // FNV-1a 32-bit Hash
    let hash = 0x811c9dc5;
    for (let i = 0; i < seed.length; i += 1) {
      hash ^= seed.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    return hash >>> 0;
  }
  throw new TypeError(`Seed muss number oder string sein (erhalten: ${typeof seed}).`);
}

/**
 * @typedef {Object} SeededRng
 * @property {() => number} nextFloat - Gleichverteilte Fließkommazahl in [0, 1).
 * @property {(maxExclusive: number) => number} nextInt - Ganzzahl in [0, maxExclusive).
 * @property {<T>(items: T[]) => T[]} shuffleInPlace - Deterministischer Fisher-Yates-Shuffle.
 * @property {() => number} getState - Aktueller interner uint32-Zustand zur Serialisierung.
 * @property {() => SeededRng} clone - Unabhängige Kopie ab dem aktuellen Zustand.
 */

/**
 * Erzeugt einen PRNG ab einem expliziten uint32-Zustand.
 * @param {number} initialState
 * @returns {SeededRng}
 */
export function createRngFromState(initialState) {
  let state = initialState >>> 0;

  /** @returns {number} */
  function nextFloat() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /**
   * @param {number} maxExclusive
   * @returns {number}
   */
  function nextInt(maxExclusive) {
    if (!Number.isInteger(maxExclusive) || maxExclusive <= 0) {
      throw new RangeError(`maxExclusive muss eine Ganzzahl > 0 sein (erhalten: ${maxExclusive}).`);
    }
    return Math.floor(nextFloat() * maxExclusive);
  }

  /**
   * @template T
   * @param {T[]} items
   * @returns {T[]}
   */
  function shuffleInPlace(items) {
    for (let i = items.length - 1; i > 0; i -= 1) {
      const j = nextInt(i + 1);
      const tmp = items[i];
      items[i] = items[j];
      items[j] = tmp;
    }
    return items;
  }

  return {
    nextFloat,
    nextInt,
    shuffleInPlace,
    getState: () => state,
    clone: () => createRngFromState(state),
  };
}

/**
 * Erzeugt einen neuen PRNG aus einem Zahlen- oder String-Seed.
 * @param {number | string} seed
 * @returns {SeededRng}
 */
export function createRng(seed) {
  return createRngFromState(normalizeSeed(seed));
}
