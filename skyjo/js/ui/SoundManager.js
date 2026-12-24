// @ts-check
/**
 * Leichtgewichtiger Sound-Manager über die Web Audio API (keine externen Audiodateien).
 * Spiegelt die Namenskonvention des Board Game Hubs (`SoundManager.js`).
 */

const STORAGE_KEY = "skyjo-sound-muted";

/** @returns {boolean} */
function readInitialMuted() {
  try {
    return globalThis.localStorage?.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

/** @param {boolean} muted */
function persistMuted(muted) {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, muted ? "1" : "0");
  } catch {
    // Ignorieren, falls localStorage deaktiviert ist.
  }
}

/**
 * Erstellt eine `SoundManager`-Instanz mit sicherem No-Op-Fallback (z. B. in Node.js).
 */
export function createSoundManager() {
  /** @type {AudioContext | null} */
  let ctx = null;
  let muted = readInitialMuted();

  /** @returns {AudioContext | null} */
  function ensureContext() {
    if (muted) return null;
    const AudioCtx =
      globalThis.AudioContext ??
      /** @type {any} */ (globalThis).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!ctx) {
      try {
        ctx = new AudioCtx();
      } catch {
        return null;
      }
    }
    if (ctx && ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  /**
   * Spielt einen kurzen, weichen Einzelton.
   * @param {number} freq
   * @param {number} durationSec
   * @param {OscillatorType} [type]
   * @param {number} [volume]
   * @param {number} [delaySec]
   * @param {number} [endFreq]
   */
  function tone(freq, durationSec, type = "sine", volume = 0.08, delaySec = 0, endFreq) {
    const audio = ensureContext();
    if (!audio) return;
    const now = audio.currentTime + delaySec;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + durationSec);
    }

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(gain);
    gain.connect(audio.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  }

  return {
    isMuted: () => muted,

    /** @returns {boolean} neuer Mute-Status */
    toggleMute() {
      muted = !muted;
      persistMuted(muted);
      return muted;
    },

    playFlip() {
      tone(520, 0.07, "triangle", 0.06, 0, 320);
    },

    playDraw() {
      tone(340, 0.09, "sine", 0.06, 0, 480);
    },

    playSwap() {
      tone(380, 0.065, "triangle", 0.06, 0, 290);
      tone(540, 0.07, "sine", 0.05, 0.055, 620);
    },

    playColumnClear() {
      tone(523.25, 0.14, "triangle", 0.08, 0);
      tone(659.25, 0.14, "triangle", 0.08, 0.07);
      tone(783.99, 0.22, "sine", 0.09, 0.14);
    },

    playFinalTurn() {
      tone(440, 0.18, "sine", 0.07, 0);
      tone(554.37, 0.26, "sine", 0.07, 0.12);
    },

    playRoundEnd() {
      tone(392.0, 0.16, "triangle", 0.06, 0);
      tone(493.88, 0.18, "triangle", 0.06, 0.08);
      tone(587.33, 0.24, "sine", 0.07, 0.16);
    },

    playWin() {
      tone(523.25, 0.16, "triangle", 0.08, 0);
      tone(659.25, 0.16, "triangle", 0.08, 0.09);
      tone(783.99, 0.18, "triangle", 0.08, 0.18);
      tone(1046.5, 0.34, "sine", 0.09, 0.27);
    },
  };
}
