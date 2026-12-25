// @ts-check
/**
 * Browser-UI-Controller für Skyjo (Board Game Hub).
 * Rendert ausschließlich aus `PlayerObservation` — keine eigene Spiellogik,
 * kein Zugriff auf verdeckte Karten oder die Reihenfolge des Nachziehstapels.
 */

import { createBot } from "./bots/registry.js";
import { applyAction, createGame, startNextRound } from "./engine/engine.js";
import { createClientController, createHostController } from "./network/HostLogic.js";
import {
  createPeerJsBridge,
  generateRoomCode,
  isPeerJsSupported,
  normalizeRoomCode,
} from "./network/SocketBridge.js";
import { buildObservation } from "./observations/builder.js";
import { ActionType, EventType, GamePhase, TurnSubPhase } from "./types.js";
import { createSoundManager } from "./ui/SoundManager.js";

/**
 * @typedef {import("./engine/state.js").GameState} GameState
 * @typedef {import("./observations/builder.js").PlayerObservation} PlayerObservation
 * @typedef {import("./observations/builder.js").ObservedSlot} ObservedSlot
 * @typedef {import("./bots/base.js").Bot} Bot
 * @typedef {import("./types.js").GameEvent} GameEvent
 */

/**
 * @typedef {Object} SeatConfig
 * @property {string} name
 * @property {"human" | "random" | "easy" | "medium" | "hard"} controller
 */

const CONTROLLER_OPTIONS = Object.freeze([
  { value: "human", label: "Mensch" },
  { value: "easy", label: "Bot: Leicht" },
  { value: "medium", label: "Bot: Mittel" },
  { value: "hard", label: "Bot: Stark" },
  { value: "random", label: "Bot: Zufall" },
]);

const DEFAULT_NAMES = [
  "Du",
  "Alex",
  "Sam",
  "Mia",
  "Lukas",
  "Lea",
  "Jonas",
  "Hannah",
];

/** @type {{
 *   mode: "local" | "mp_host" | "mp_client",
 *   seats: SeatConfig[],
 *   botSpeedMs: number,
 *   seedInput: string,
 *   gameSeed: string,
 *   state: GameState | null,
 *   bots: Array<Bot | null>,
 *   humanCount: number,
 *   activeHumanViewer: number,
 *   lastPrivacyPlayer: number | null,
 *   resolveMode: "swap" | "discard",
 *   botTimer: number | null,
 *   toastTimer: number | null,
 *   logs: Array<{ text: string, highlight: boolean }>,
 *   mpHost: ReturnType<typeof createHostController> | null,
 *   mpClient: ReturnType<typeof createClientController> | null,
 *   mpLobby: import("./network/HostLogic.js").LobbySnapshot | null,
 *   mpObservation: Readonly<PlayerObservation> | null,
 *   mpMyPlayerId: number | null,
 *   lastMove: { playerId: number, position: number, kind?: "flip" | "place" | "clear" } | null,
 *   lastEventText: string,
 *   pendingAnimBatch: GameEvent[],
 *   lastClearedColumn: { playerId: number, column: number } | null,
 *   animTimers: number[],
 *   animHoldUntil: number,
 *   animToken: number,
 *   lastRenderedDiscard: number | null,
 *   discardRestoreValue: number | null,
 *   resultModalMinimized: boolean,
 * }} */
const appState = {
  mode: "local",
  seats: [],
  botSpeedMs: 520,
  seedInput: "",
  gameSeed: "",
  state: null,
  bots: [],
  humanCount: 0,
  activeHumanViewer: 0,
  lastPrivacyPlayer: null,
  resolveMode: "swap",
  botTimer: null,
  toastTimer: null,
  logs: [],
  mpHost: null,
  mpClient: null,
  mpLobby: null,
  mpObservation: null,
  mpMyPlayerId: null,
  lastMove: null,
  lastEventText: "",
  pendingAnimBatch: [],
  lastClearedColumn: null,
  animTimers: [],
  animHoldUntil: 0,
  animToken: 0,
  lastRenderedDiscard: null,
  discardRestoreValue: null,
  resultModalMinimized: false,
};

const sound = createSoundManager();

/** @param {string} id */
function el(id) {
  const node = document.getElementById(id);
  if (!node) {
    throw new Error(`Fehlendes DOM-Element: #${id}`);
  }
  return node;
}

function createEl(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * Erzeugt ein DOM-Referenzobjekt erst beim Start im Browser (damit Node-Smoke-Tests
 * das Modul sauber importieren können).
 */
function initBrowserApp() {
const dom = {
  setupScreen: el("setup-screen"),
  gameScreen: el("game-screen"),
  hudInfo: el("hud-info"),
  hudRound: el("hud-round"),
  hudPhase: el("hud-phase"),
  hudTurn: el("hud-turn"),
  btnToggleSound: el("btn-toggle-sound"),
  btnToggleLog: el("btn-toggle-log"),
  btnNewGame: el("btn-new-game"),
  setupPlayerCount: /** @type {HTMLSelectElement} */ (el("setup-player-count")),
  setupBotSpeed: /** @type {HTMLSelectElement} */ (el("setup-bot-speed")),
  setupSeed: /** @type {HTMLInputElement} */ (el("setup-seed")),
  setupSeats: el("setup-seats"),
  btnStartGame: el("btn-start-game"),
  tabLocal: el("tab-local"),
  tabMp: el("tab-mp"),
  setupLocalPanel: el("setup-local-panel"),
  setupMpPanel: el("setup-mp-panel"),
  mpEntry: el("mp-entry"),
  mpLobby: el("mp-lobby"),
  mpName: /** @type {HTMLInputElement} */ (el("mp-name")),
  mpBotSpeed: /** @type {HTMLSelectElement} */ (el("mp-bot-speed")),
  mpRoomInput: /** @type {HTMLInputElement} */ (el("mp-room-input")),
  btnMpHost: el("btn-mp-host"),
  btnMpJoin: el("btn-mp-join"),
  mpRoomCode: el("mp-room-code"),
  btnMpCopy: el("btn-mp-copy"),
  btnMpLeave: el("btn-mp-leave"),
  mpSeatList: el("mp-seat-list"),
  mpHostControls: el("mp-host-controls"),
  btnMpAddEasy: el("btn-mp-add-easy"),
  btnMpAddMedium: el("btn-mp-add-medium"),
  btnMpAddHard: el("btn-mp-add-hard"),
  btnMpStart: /** @type {HTMLButtonElement} */ (el("btn-mp-start")),
  mpClientWait: el("mp-client-wait"),
  opponentsArea: el("opponents-area"),
  drawPileBtn: /** @type {HTMLButtonElement} */ (el("draw-pile-btn")),
  drawPileCount: el("draw-pile-count"),
  drawnSlot: el("drawn-slot"),
  drawnCardVisual: el("drawn-card-visual"),
  discardPileBtn: /** @type {HTMLButtonElement} */ (el("discard-pile-btn")),
  discardCardVisual: el("discard-card-visual"),
  promptText: el("prompt-text"),
  lastEventText: el("last-event-text"),
  modeControls: el("mode-controls"),
  btnModeSwap: /** @type {HTMLButtonElement} */ (el("btn-mode-swap")),
  btnModeDiscard: /** @type {HTMLButtonElement} */ (el("btn-mode-discard")),
  btnCancelDiscard: /** @type {HTMLButtonElement} */ (el("btn-cancel-discard")),
  activePlayerArea: el("active-player-area"),
  selfName: el("self-name"),
  selfBadges: el("self-badges"),
  selfTotal: el("self-total"),
  selfVisible: el("self-visible"),
  selfHidden: el("self-hidden"),
  selfBoard: el("self-board"),
  logPanel: el("log-panel"),
  btnCloseLog: el("btn-close-log"),
  eventLog: el("event-log"),
  modalOverlay: el("modal-overlay"),
  modalTitle: el("modal-title"),
  modalSubtitle: el("modal-subtitle"),
  modalContent: el("modal-content"),
  modalActions: el("modal-actions"),
  btnPeekBoard: el("btn-peek-board"),
  btnShowResults: el("btn-show-results"),
  privacyOverlay: el("privacy-overlay"),
  privacyTitle: el("privacy-title"),
  privacySubtitle: el("privacy-subtitle"),
  btnPrivacyReady: el("btn-privacy-ready"),
  animLayer: el("anim-layer"),
  toast: el("toast"),
};

/** @param {number} value */
function getCardColorClass(value) {
  if (value < 0) return "card-val-neg";
  if (value === 0) return "card-val-zero";
  if (value <= 4) return "card-val-low";
  if (value <= 8) return "card-val-mid";
  return "card-val-high";
}

/** @param {string} controller */
function getControllerLabel(controller) {
  const found = CONTROLLER_OPTIONS.find((o) => o.value === controller);
  return found ? found.label : controller;
}

/** @param {string} text */
function showToast(text) {
  if (appState.toastTimer !== null) {
    window.clearTimeout(appState.toastTimer);
  }
  dom.toast.textContent = text;
  dom.toast.hidden = false;
  appState.toastTimer = window.setTimeout(() => {
    dom.toast.hidden = true;
    appState.toastTimer = null;
  }, 2400);
}

/**
 * Erzeugt ein sicheres Seed-String (nur für Setup außerhalb der Engine).
 * @returns {string}
 */
function generateRandomSeed() {
  if (window.crypto && typeof window.crypto.getRandomValues === "function") {
    const arr = new Uint32Array(2);
    window.crypto.getRandomValues(arr);
    return `${arr[0].toString(36)}-${arr[1].toString(36)}`;
  }
  return `${Date.now().toString(36)}`;
}

function clearBotTimer() {
  if (appState.botTimer !== null) {
    window.clearTimeout(appState.botTimer);
    appState.botTimer = null;
  }
}

/** @param {number} count */
function ensureSeatConfigs(count) {
  while (appState.seats.length < count) {
    const i = appState.seats.length;
    /** @type {SeatConfig["controller"]} */
    const defaultCtrl =
      i === 0 ? "human" : i === 1 ? "easy" : i === 2 ? "medium" : "hard";
    appState.seats.push({
      name: DEFAULT_NAMES[i] ?? `Spieler ${i + 1}`,
      controller: defaultCtrl,
    });
  }
  if (appState.seats.length > count) {
    appState.seats.length = count;
  }
}

function renderSetupSeats() {
  const count = Number(dom.setupPlayerCount.value);
  ensureSeatConfigs(count);
  dom.setupSeats.replaceChildren();

  appState.seats.forEach((seat, idx) => {
    const row = document.createElement("div");
    row.className = "seat-row";

    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.maxLength = 20;
    nameInput.value = seat.name;
    nameInput.placeholder = `Spieler ${idx + 1}`;
    nameInput.setAttribute("aria-label", `Name Spieler ${idx + 1}`);
    nameInput.addEventListener("input", () => {
      appState.seats[idx].name = nameInput.value.trim() || `Spieler ${idx + 1}`;
    });

    const select = document.createElement("select");
    select.setAttribute("aria-label", `Steuerung Spieler ${idx + 1}`);
    for (const opt of CONTROLLER_OPTIONS) {
      const option = document.createElement("option");
      option.value = opt.value;
      option.textContent = opt.label;
      if (opt.value === seat.controller) option.selected = true;
      select.appendChild(option);
    }
    select.addEventListener("change", () => {
      appState.seats[idx].controller = /** @type {SeatConfig["controller"]} */ (select.value);
    });

    row.append(nameInput, select);
    dom.setupSeats.appendChild(row);
  });
}

/**
 * Formatiert ein `GameEvent` menschenlesbar für das Zugprotokoll.
 * Verbirgt `DECK_DRAWN`-Werte (nur Anzahl sichtbar).
 * @param {GameEvent} event
 * @returns {{ text: string, highlight: boolean } | null}
 */
function formatEvent(event) {
  const p = event.payload;
  const name = (id) => appState.seats[/** @type {number} */ (id)]?.name ?? `Spieler ${Number(id) + 1}`;

  switch (event.type) {
    case EventType.ROUND_STARTED:
      return {
        text: `Runde ${p.roundNumber} gestartet (Ablage: ${p.topDiscardCard}).`,
        highlight: true,
      };
    case EventType.INITIAL_CARD_REVEALED:
      return {
        text: `${name(p.playerId)} deckt Startkarte ${p.value} auf.`,
        highlight: false,
      };
    case EventType.STARTING_PLAYER_SELECTED: {
      const extra = p.wasRandomTieBreak ? " (Gleichstand, Zufall)" : "";
      return {
        text: `${name(p.playerId)} beginnt die Runde${extra}.`,
        highlight: true,
      };
    }
    case EventType.DISCARD_TAKEN:
      return {
        text: `${name(p.playerId)} nimmt ${p.takenValue} vom Ablagestapel und legt ${p.replacedValue} ab.`,
        highlight: false,
      };
    case EventType.DECK_DRAWN:
      return {
        text: `${name(p.playerId)} zieht eine Karte vom Nachziehstapel.`,
        highlight: false,
      };
    case EventType.DRAWN_SWAPPED:
      return {
        text: `${name(p.playerId)} tauscht gezogene Karte (${p.drawnValue}) gegen ${p.replacedValue}.`,
        highlight: false,
      };
    case EventType.DRAWN_DISCARDED_AND_REVEALED:
      return {
        text: `${name(p.playerId)} wirft ${p.discardedDrawnValue} ab und deckt ${p.revealedValue} auf.`,
        highlight: false,
      };
    case EventType.DECK_RESHUFFLED:
      return {
        text: `Nachziehstapel neu gemischt (${p.newDrawPileCount} Karten).`,
        highlight: true,
      };
    case EventType.COLUMN_CLEARED:
      return {
        text: `Spalte ${Number(p.column) + 1} abgebaut! ${name(p.playerId)} entfernt 3× (${p.value}).`,
        highlight: true,
      };
    case EventType.FINAL_TURNS_TRIGGERED:
      return {
        text: `Letzte Runde! ${name(p.finisherIndex)} hat alle Karten aufgedeckt.`,
        highlight: true,
      };
    case EventType.ROUND_ENDED:
      return {
        text: `Runde ${p.roundNumber} beendet.`,
        highlight: true,
      };
    case EventType.GAME_ENDED: {
      const winners = /** @type {number[]} */ (p.winners).map((id) => name(id)).join(", ");
      return {
        text: `Spielende! Sieger: ${winners} (${p.minScore} Punkte).`,
        highlight: true,
      };
    }
    default:
      return null;
  }
}

/** @param {GameEvent[]} events */
function appendEvents(events) {
  appState.pendingAnimBatch = [...events];
  appState.lastClearedColumn = null;

  for (const event of events) {
    const entry = formatEvent(event);
    if (entry) {
      appState.logs.unshift(entry);
      appState.lastEventText = entry.text;
    }

    switch (event.type) {
      case EventType.INITIAL_CARD_REVEALED:
        appState.lastMove = {
          playerId: /** @type {number} */ (event.payload.playerId),
          position: /** @type {number} */ (event.payload.position),
          kind: "flip",
        };
        sound.playFlip();
        break;
      case EventType.DECK_DRAWN:
        sound.playDraw();
        break;
      case EventType.DISCARD_TAKEN:
      case EventType.DRAWN_SWAPPED:
        appState.lastMove = {
          playerId: /** @type {number} */ (event.payload.playerId),
          position: /** @type {number} */ (event.payload.position),
          kind: "place",
        };
        sound.playSwap();
        break;
      case EventType.DRAWN_DISCARDED_AND_REVEALED:
        appState.lastMove = {
          playerId: /** @type {number} */ (event.payload.playerId),
          position: /** @type {number} */ (event.payload.position),
          kind: "flip",
        };
        sound.playFlip();
        break;
      case EventType.COLUMN_CLEARED:
        appState.lastClearedColumn = {
          playerId: /** @type {number} */ (event.payload.playerId),
          column: /** @type {number} */ (event.payload.column),
        };
        sound.playColumnClear();
        if (entry) showToast(entry.text);
        break;
      case EventType.FINAL_TURNS_TRIGGERED:
        sound.playFinalTurn();
        if (entry) showToast(entry.text);
        break;
      case EventType.ROUND_ENDED:
        sound.playRoundEnd();
        break;
      case EventType.GAME_ENDED:
        sound.playWin();
        break;
      case EventType.ROUND_STARTED:
        appState.lastMove = null;
        clearAnimations();
        break;
      default:
        break;
    }
  }
  if (appState.logs.length > 80) {
    appState.logs.length = 80;
  }
}

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function clearAnimations() {
  appState.animToken += 1;
  for (const id of appState.animTimers) {
    window.clearTimeout(id);
  }
  appState.animTimers = [];
  appState.animHoldUntil = 0;
  dom.animLayer.replaceChildren();
  document.querySelectorAll(".is-anim-hidden").forEach((node) => {
    node.classList.remove("is-anim-hidden");
  });
  if (appState.discardRestoreValue !== null) {
    updateFaceCardElement(dom.discardCardVisual, appState.discardRestoreValue);
    appState.discardRestoreValue = null;
  }
}

/**
 * Erzeugt eine kompakte Kopie eines DOMRects für Animations-Start/Zielpunkte.
 * @param {Element | null | undefined} node
 * @returns {{ left: number, top: number, width: number, height: number } | null}
 */
function rectOf(node) {
  if (!node) return null;
  const r = node.getBoundingClientRect();
  if (r.width === 0 || r.height === 0) return null;
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}

/**
 * Findet das DOM-Element eines Kartenslots für Spieler & Position.
 * @param {number} playerId
 * @param {number} position
 * @returns {HTMLElement | null}
 */
function getSlotElement(playerId, position) {
  return /** @type {HTMLElement | null} */ (
    document.querySelector(`[data-player-id="${playerId}"][data-slot-pos="${position}"]`)
  );
}

/**
 * Erstellt ein schwebendes Karten-Ghost-Element mit fester Bildschirmposition.
 * @param {{ left: number, top: number, width: number, height: number }} rect
 * @param {number | null} value - `null` = Kartenrückseite
 * @param {boolean} isMini
 * @returns {HTMLDivElement}
 */
function createGhostCard(rect, value, isMini) {
  const ghost = document.createElement("div");
  ghost.className = isMini ? "card anim-card-ghost board-mini-ghost" : "card anim-card-ghost";
  ghost.style.left = `${rect.left}px`;
  ghost.style.top = `${rect.top}px`;
  ghost.style.width = `${rect.width}px`;
  ghost.style.height = `${rect.height}px`;
  if (isMini) {
    ghost.style.padding = "2px";
    ghost.style.borderRadius = "5px";
  }
  if (value === null) {
    populateCardBack(ghost);
  } else {
    populateFaceCard(ghost, value, !isMini);
  }
  return ghost;
}

/**
 * Bewegt ein Ghost-Element per Web Animations API mit sanftem Bogen & Skalierung.
 * @param {HTMLElement} ghost
 * @param {{ left: number, top: number, width: number, height: number }} fromRect
 * @param {{ left: number, top: number, width: number, height: number }} toRect
 * @param {number} durationMs
 * @param {() => void} [onDone]
 */
function flyGhost(ghost, fromRect, toRect, durationMs, onDone) {
  const dx = toRect.left - fromRect.left;
  const dy = toRect.top - fromRect.top;
  const sx = toRect.width / fromRect.width;
  const sy = toRect.height / fromRect.height;

  ghost.style.transformOrigin = "top left";
  const midX = dx * 0.5;
  const midY = dy * 0.5 - 22;
  const midSx = (1 + sx) * 0.5 * 1.07;
  const midSy = (1 + sy) * 0.5 * 1.07;

  const finish = () => {
    ghost.remove();
    onDone?.();
  };

  if (typeof ghost.animate === "function") {
    const anim = ghost.animate(
      [
        { transform: "translate3d(0, 0, 0) scale(1, 1) rotate(0deg)", opacity: 1 },
        {
          transform: `translate3d(${midX}px, ${midY}px, 0) scale(${midSx}, ${midSy}) rotate(-3deg)`,
          opacity: 1,
          offset: 0.48,
        },
        {
          transform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy}) rotate(0deg)`,
          opacity: 1,
        },
      ],
      { duration: durationMs, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "forwards" },
    );
    anim.onfinish = finish;
    anim.oncancel = () => ghost.remove();
  } else {
    const tid = window.setTimeout(finish, durationMs);
    appState.animTimers.push(tid);
  }
}

/**
 * Liefert die passende Leuchtfarbe für den Aufdeck-Effekt je nach Kartenwert.
 * @param {number} value
 * @returns {string}
 */
function getRevealBurstColor(value) {
  if (value < 0) return "#7c8cff";
  if (value === 0) return "#38bdf8";
  if (value <= 4) return "#4ade80";
  if (value <= 8) return "#facc15";
  return "#fb7185";
}

/**
 * Zeigt einen dezenten Farb-Lichtring und feine Funken beim Aufdecken.
 * @param {{ left: number, top: number, width: number, height: number }} rect
 * @param {number} value
 * @param {boolean} isMini
 */
function spawnRevealBurst(rect, value, isMini) {
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const color = getRevealBurstColor(value);
  const ringSize = Math.max(rect.width, rect.height) * (isMini ? 1.15 : 0.92);

  const ring = document.createElement("div");
  ring.className = "anim-reveal-ring";
  ring.style.left = `${cx}px`;
  ring.style.top = `${cy}px`;
  ring.style.width = `${ringSize}px`;
  ring.style.height = `${ringSize}px`;
  ring.style.setProperty("--burst-color", color);
  dom.animLayer.appendChild(ring);
  appState.animTimers.push(window.setTimeout(() => ring.remove(), 620));

  const sparkCount = value <= 0 ? 10 : value >= 9 ? 6 : 7;
  const radiusBase = Math.max(rect.width, rect.height) * (isMini ? 0.72 : 0.68);
  for (let i = 0; i < sparkCount; i += 1) {
    const angle = (Math.PI * 2 * i) / sparkCount + (i % 2 === 0 ? 0.14 : -0.14);
    const dist = radiusBase * (0.9 + (i % 3) * 0.18);
    const spark = document.createElement("div");
    spark.className = "anim-reveal-spark";
    spark.style.left = `${cx}px`;
    spark.style.top = `${cy}px`;
    spark.style.setProperty("--burst-color", color);
    spark.style.setProperty("--sx", `${Math.cos(angle) * dist}px`);
    spark.style.setProperty("--sy", `${Math.sin(angle) * dist}px`);
    dom.animLayer.appendChild(spark);
    appState.animTimers.push(window.setTimeout(() => spark.remove(), 640));
  }
}

/**
 * Zeigt ein kleines Label über einer gerade aufgedeckten Karte.
 * @param {{ left: number, top: number, width: number, height: number }} rect
 * @param {string} text
 * @param {string} [burstColor]
 */
function showRevealTag(rect, text, burstColor) {
  const tag = document.createElement("div");
  tag.className = "anim-reveal-tag";
  tag.textContent = text;
  if (burstColor) {
    tag.style.setProperty("--burst-color", burstColor);
  }
  tag.style.left = `${rect.left + rect.width / 2}px`;
  tag.style.top = `${Math.max(10, rect.top - 30)}px`;
  dom.animLayer.appendChild(tag);
  const tid = window.setTimeout(() => tag.remove(), 960);
  appState.animTimers.push(tid);
}

/**
 * Erstellt eine echte 3D-Wendekarte mit Bodenschatten, Glanz-Sweep & Farb-Glow.
 * @param {{ left: number, top: number, width: number, height: number }} rect
 * @param {number} revealedValue
 * @param {boolean} isMini
 * @returns {{ scene: HTMLDivElement, inner: HTMLDivElement, shadow: HTMLDivElement, burstColor: string }}
 */
function createFlipOverlay(rect, revealedValue, isMini) {
  const burstColor = getRevealBurstColor(revealedValue);
  const scene = document.createElement("div");
  scene.className = "anim-flip-scene";
  scene.style.left = `${rect.left}px`;
  scene.style.top = `${rect.top}px`;
  scene.style.width = `${rect.width}px`;
  scene.style.height = `${rect.height}px`;
  scene.style.setProperty("--burst-color", burstColor);

  const shadow = document.createElement("div");
  shadow.className = "anim-flip-shadow";

  const inner = document.createElement("div");
  inner.className = "anim-flip-card";

  const front = document.createElement("div");
  front.className = isMini
    ? "card anim-flip-face is-front is-mini"
    : "card anim-flip-face is-front";
  populateCardBack(front);

  const back = document.createElement("div");
  back.className = isMini
    ? "card anim-flip-face is-back is-mini is-revealed-hold"
    : "card anim-flip-face is-back is-revealed-hold";
  populateFaceCard(back, revealedValue, !isMini);

  inner.append(front, back);
  scene.append(shadow, inner);
  return { scene, inner, shadow, burstColor };
}

/**
 * Spielt die verfeinerte 3D-Aufdeck-Choreografie (Anheben, Drehen, Glanz, Funken, Halten).
 * @param {{ left: number, top: number, width: number, height: number }} targetRect
 * @param {number} value
 * @param {boolean} isMini
 * @param {{ durationMs: number, holdScale: number, settleDown?: boolean, token: number }} opts
 * @returns {HTMLDivElement}
 */
function runFancyRevealFlip(targetRect, value, isMini, opts) {
  const { scene, inner, shadow, burstColor } = createFlipOverlay(targetRect, value, isMini);
  dom.animLayer.appendChild(scene);

  const peakScale = isMini ? Math.max(opts.holdScale, 1.52) : opts.holdScale + 0.08;
  const holdScale = opts.settleDown ? 1 : (isMini ? Math.max(opts.holdScale, 1.42) : opts.holdScale);
  const peakLift = isMini ? -14 : -18;
  const holdLift = opts.settleDown ? 0 : (isMini ? -10 : -12);

  if (typeof inner.animate === "function") {
    inner.animate(
      [
        { transform: "translate3d(0, 0, 0) rotateY(0deg) rotateZ(0deg) scale(1)" },
        {
          transform: `translate3d(0, ${peakLift * 0.55}px, 0) rotateY(22deg) rotateZ(-4deg) scale(${(1 + peakScale) * 0.5})`,
          offset: 0.16,
        },
        {
          transform: `translate3d(0, ${peakLift}px, 0) rotateY(188deg) rotateZ(3deg) scale(${peakScale})`,
          offset: 0.52,
        },
        {
          transform: `translate3d(0, ${holdLift - 2}px, 0) rotateY(176deg) rotateZ(-1deg) scale(${holdScale + 0.03})`,
          offset: 0.72,
        },
        {
          transform: `translate3d(0, ${holdLift}px, 0) rotateY(180deg) rotateZ(0deg) scale(${holdScale})`,
        },
      ],
      { duration: opts.durationMs, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "forwards" },
    );

    shadow.animate(
      [
        { transform: "translateY(4px) scale(0.94)", opacity: 0.36 },
        { transform: `translateY(${isMini ? 16 : 24}px) scale(${peakScale * 0.92})`, opacity: 0.52, offset: 0.52 },
        {
          transform: opts.settleDown
            ? "translateY(4px) scale(0.94)"
            : `translateY(${isMini ? 12 : 18}px) scale(${holdScale * 0.95})`,
          opacity: opts.settleDown ? 0.2 : 0.44,
        },
      ],
      { duration: opts.durationMs, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "forwards" },
    );
  } else {
    inner.style.transform = `translate3d(0, ${holdLift}px, 0) rotateY(180deg) scale(${holdScale})`;
  }

  // Glanz-Sweep & Farb-Funken genau dann auslösen, wenn die Vorderseite sichtbar wird
  const gleamDelay = Math.round(opts.durationMs * 0.42);
  appState.animTimers.push(
    window.setTimeout(() => {
      if (appState.animToken !== opts.token) return;
      scene.classList.add("is-gleaming");
      spawnRevealBurst(targetRect, value, isMini);
    }, gleamDelay),
  );

  return scene;
}

/**
 * Animiert die zuletzt eingetroffenen Events mit mehrstufigem Ablauf:
 * Beim Tausch einer verdeckten Karte wird zuerst die alte Karte sichtbar
 * umgedreht, kurz gezeigt, dann auf die Ablage bewegt und die neue Karte
 * anschließend an ihre Position gelegt.
 * @param {GameEvent[]} events
 * @param {{ drawRect: any, discardRect: any, drawnRect: any }} beforeRects
 * @param {Readonly<PlayerObservation>} obs
 * @param {number | null} beforeDiscardValue
 */
function playEventAnimations(events, beforeRects, obs, beforeDiscardValue) {
  if (events.length === 0 || prefersReducedMotion()) return;
  if (dom.gameScreen.hidden) return;

  const viewerId = obs.viewerId;
  const swapEvent = events.find(
    (e) => e.type === EventType.DISCARD_TAKEN || e.type === EventType.DRAWN_SWAPPED,
  );
  const discardRevealEvent = events.find(
    (e) => e.type === EventType.DRAWN_DISCARDED_AND_REVEALED,
  );
  const initialRevealEvent = events.find(
    (e) => e.type === EventType.INITIAL_CARD_REVEALED,
  );
  const deckDrawEvent = events.find((e) => e.type === EventType.DECK_DRAWN);
  const clearEvent = events.find((e) => e.type === EventType.COLUMN_CLEARED);

  if (!swapEvent && !discardRevealEvent && !initialRevealEvent && !deckDrawEvent) return;

  clearAnimations();
  const token = appState.animToken;
  const discardTargetRect = rectOf(dom.discardCardVisual) ?? beforeRects.discardRect;
  const drawStartRect = beforeRects.drawRect ?? rectOf(dom.drawPileBtn.querySelector(".pile-card"));

  /** @param {number} delayMs @param {() => void} fn */
  const after = (delayMs, fn) => {
    const tid = window.setTimeout(() => {
      if (appState.animToken !== token) return;
      fn();
    }, delayMs);
    appState.animTimers.push(tid);
  };

  // 1) Vom Nachziehstapel gezogen
  if (deckDrawEvent && drawStartRect) {
    const targetRect =
      deckDrawEvent.payload.playerId === viewerId
        ? rectOf(dom.drawnCardVisual)
        : null;
    if (targetRect) {
      const ghost = createGhostCard(drawStartRect, null, false);
      dom.animLayer.appendChild(ghost);
      const drawnEl = dom.drawnCardVisual;
      drawnEl.classList.add("is-anim-hidden");
      flyGhost(ghost, drawStartRect, targetRect, 290, () => {
        drawnEl.classList.remove("is-anim-hidden");
        drawnEl.classList.add("card-anim-flip");
      });
    }
    return;
  }

  // 2) Tausch: zuerst verdeckte Karte umdrehen & zeigen -> dann neue Karte hinlegen!
  if (swapEvent) {
    const p = swapEvent.payload;
    const playerId = /** @type {number} */ (p.playerId);
    const pos = /** @type {number} */ (p.position);
    const wasHidden = Boolean(p.wasHidden);
    const replacedValue = /** @type {number} */ (p.replacedValue);
    const incomingValue = /** @type {number} */ (
      swapEvent.type === EventType.DISCARD_TAKEN ? p.takenValue : p.drawnValue
    );
    const isMini = playerId !== viewerId;
    const targetEl = getSlotElement(playerId, pos);
    const targetRect = rectOf(targetEl);
    if (!targetEl || !targetRect) return;

    const incomingStartRect =
      swapEvent.type === EventType.DISCARD_TAKEN
        ? beforeRects.discardRect
        : beforeRects.drawnRect ?? drawStartRect;

    const launchPlaceAndDiscard = () => {
      // Alte (nun aufgedeckte) Karte fliegt zur Ablage — Ablage aktualisiert erst bei Landung
      if (discardTargetRect) {
        const oldGhost = createGhostCard(targetRect, replacedValue, isMini);
        oldGhost.classList.add("is-revealed-hold");
        dom.animLayer.appendChild(oldGhost);
        flyGhost(oldGhost, targetRect, discardTargetRect, 390, () => {
          if (appState.animToken !== token) return;
          if (appState.discardRestoreValue !== null) {
            updateFaceCardElement(dom.discardCardVisual, appState.discardRestoreValue);
            appState.discardRestoreValue = null;
          }
          dom.discardCardVisual.classList.remove("card-anim-place");
          void dom.discardCardVisual.offsetWidth;
          dom.discardCardVisual.classList.add("card-anim-place");
        });
      }

      // Neue Karte fliegt auf den freigewordenen Slot
      if (incomingStartRect) {
        const newGhost = createGhostCard(incomingStartRect, incomingValue, false);
        dom.animLayer.appendChild(newGhost);
        flyGhost(newGhost, incomingStartRect, targetRect, 410, () => {
          targetEl.classList.remove("is-anim-hidden");
          targetEl.classList.add("card-anim-place");
          if (clearEvent) {
            triggerColumnClearAnimation(
              /** @type {number} */ (clearEvent.payload.playerId),
              /** @type {number} */ (clearEvent.payload.column),
              obs.boardCols,
              obs.boardRows,
            );
          }
        });
      } else {
        targetEl.classList.remove("is-anim-hidden");
        targetEl.classList.add("card-anim-place");
      }
    };

    // Ablage erst visuell umschalten, wenn die alte Karte dort landet
    if (obs.topDiscardCard !== null && beforeDiscardValue !== obs.topDiscardCard) {
      appState.discardRestoreValue = obs.topDiscardCard;
      updateFaceCardElement(dom.discardCardVisual, beforeDiscardValue);
    }

    if (wasHidden) {
      // Solange die alte Karte umgedreht & gezeigt wird, bleibt der neue Slot verborgen
      targetEl.classList.add("is-anim-hidden");
      const scene = runFancyRevealFlip(targetRect, replacedValue, isMini, {
        durationMs: 700,
        holdScale: 1.15,
        settleDown: false,
        token,
      });
      showRevealTag(targetRect, `Aufgedeckt: ${replacedValue}`, getRevealBurstColor(replacedValue));

      appState.animHoldUntil = Date.now() + 1320;
      after(820, () => {
        scene.remove();
        launchPlaceAndDiscard();
      });
    } else {
      targetEl.classList.add("is-anim-hidden");
      appState.animHoldUntil = Date.now() + 520;
      launchPlaceAndDiscard();
    }
    return;
  }

  // 3) Gezogene Karte abwerfen & verdeckte Karte aufdecken
  if (discardRevealEvent) {
    const p = discardRevealEvent.payload;
    const playerId = /** @type {number} */ (p.playerId);
    const pos = /** @type {number} */ (p.position);
    const discardedValue = /** @type {number} */ (p.discardedDrawnValue);
    const revealedValue = /** @type {number} */ (p.revealedValue);
    const isMini = playerId !== viewerId;
    const targetEl = getSlotElement(playerId, pos);
    const targetRect = rectOf(targetEl);

    const discardStartRect = beforeRects.drawnRect ?? drawStartRect;
    if (discardStartRect && discardTargetRect) {
      if (obs.topDiscardCard !== null && beforeDiscardValue !== obs.topDiscardCard) {
        appState.discardRestoreValue = obs.topDiscardCard;
        updateFaceCardElement(dom.discardCardVisual, beforeDiscardValue);
      }
      const dropGhost = createGhostCard(discardStartRect, discardedValue, false);
      dom.animLayer.appendChild(dropGhost);
      flyGhost(dropGhost, discardStartRect, discardTargetRect, 360, () => {
        if (appState.animToken !== token) return;
        if (appState.discardRestoreValue !== null) {
          updateFaceCardElement(dom.discardCardVisual, appState.discardRestoreValue);
          appState.discardRestoreValue = null;
        }
        dom.discardCardVisual.classList.remove("card-anim-place");
        void dom.discardCardVisual.offsetWidth;
        dom.discardCardVisual.classList.add("card-anim-place");
      });
    }

    if (targetEl && targetRect) {
      targetEl.classList.add("is-anim-hidden");
      const scene = runFancyRevealFlip(targetRect, revealedValue, isMini, {
        durationMs: 620,
        holdScale: 1.12,
        settleDown: true,
        token,
      });
      showRevealTag(targetRect, `Aufgedeckt: ${revealedValue}`, getRevealBurstColor(revealedValue));

      appState.animHoldUntil = Date.now() + 740;
      after(640, () => {
        scene.remove();
        targetEl.classList.remove("is-anim-hidden");
        if (clearEvent) {
          triggerColumnClearAnimation(
            /** @type {number} */ (clearEvent.payload.playerId),
            /** @type {number} */ (clearEvent.payload.column),
            obs.boardCols,
            obs.boardRows,
          );
        }
      });
    }
    return;
  }

  // 4) Startkarten aufdecken (echter 3D-Flip mit Glanz & feinen Funken)
  if (initialRevealEvent) {
    const p = initialRevealEvent.payload;
    const playerId = /** @type {number} */ (p.playerId);
    const pos = /** @type {number} */ (p.position);
    const revealedValue = /** @type {number} */ (p.value);
    const isMini = playerId !== viewerId;
    const targetEl = getSlotElement(playerId, pos);
    const targetRect = rectOf(targetEl);
    if (!targetEl || !targetRect) return;

    targetEl.classList.add("is-anim-hidden");
    const scene = runFancyRevealFlip(targetRect, revealedValue, isMini, {
      durationMs: 520,
      holdScale: 1.09,
      settleDown: true,
      token,
    });
    appState.animHoldUntil = Date.now() + 560;
    after(540, () => {
      scene.remove();
      targetEl.classList.remove("is-anim-hidden");
    });
  }
}

/**
 * Kurzes Gold-Aufleuchten einer abgebauten Spalte.
 * @param {number} playerId
 * @param {number} column
 * @param {number} boardCols
 * @param {number} boardRows
 */
function triggerColumnClearAnimation(playerId, column, boardCols, boardRows) {
  for (let row = 0; row < boardRows; row += 1) {
    const pos = row * boardCols + column;
    const slotEl = getSlotElement(playerId, pos);
    if (slotEl) {
      slotEl.classList.remove("card-anim-clear");
      void slotEl.offsetWidth;
      slotEl.classList.add("card-anim-clear");
    }
  }
}

function renderLogs() {
  dom.eventLog.replaceChildren();
  for (const item of appState.logs) {
    const li = document.createElement("li");
    li.textContent = item.text;
    if (item.highlight) li.className = "log-highlight";
    dom.eventLog.appendChild(li);
  }
}

/**
 * Bestimmt, aus wessen Sicht das Spielfeld gerade gerendert wird.
 * Bei genau 1 menschlichen Spieler ist es immer dessen eigene Sicht.
 * Bei mehreren Menschen wechselt die Sicht zum aktiven Menschen (mit Sichtschutz).
 * Bei reinen Bot-Partien wird die Sicht von Spieler 0 (nur öffentliche Karten) gezeigt.
 * @returns {number}
 */
function getCurrentViewerId() {
  if (!appState.state) return 0;
  if (appState.humanCount === 0) return 0;
  if (appState.humanCount === 1) {
    return appState.seats.findIndex((s) => s.controller === "human");
  }
  const active = appState.state.currentPlayer;
  if (appState.seats[active]?.controller === "human") {
    appState.activeHumanViewer = active;
    return active;
  }
  return appState.activeHumanViewer;
}

/** @param {number} playerId */
function isHumanPlayer(playerId) {
  if (appState.mode !== "local") {
    return appState.mpLobby?.seats[playerId]?.controller === "human";
  }
  return appState.seats[playerId]?.controller === "human";
}

let mpConnectAttempt = 0;

function disconnectMultiplayer() {
  mpConnectAttempt += 1;
  if (appState.mpHost) {
    appState.mpHost.close();
    appState.mpHost = null;
  }
  if (appState.mpClient) {
    appState.mpClient.leave();
    appState.mpClient = null;
  }
  appState.mpLobby = null;
  appState.mpObservation = null;
  appState.mpMyPlayerId = null;
  appState.mode = "local";
}

/** @param {"local" | "mp"} tab */
function switchSetupTab(tab) {
  const isLocal = tab === "local";
  dom.tabLocal.classList.toggle("active", isLocal);
  dom.tabLocal.setAttribute("aria-selected", String(isLocal));
  dom.tabMp.classList.toggle("active", !isLocal);
  dom.tabMp.setAttribute("aria-selected", String(!isLocal));
  dom.setupLocalPanel.hidden = !isLocal;
  dom.setupMpPanel.hidden = isLocal;
}

function renderMpLobby() {
  const lobby = appState.mpLobby;
  if (!lobby) {
    dom.mpEntry.hidden = false;
    dom.mpLobby.hidden = true;
    return;
  }

  dom.mpEntry.hidden = true;
  dom.mpLobby.hidden = false;
  dom.mpRoomCode.textContent = lobby.roomCode;

  dom.mpSeatList.replaceChildren();
  for (const seat of lobby.seats) {
    const li = createEl("li", "mp-seat-item");
    const nameSpan = createEl("span", "", seat.name);
    const meta = createEl("div", "mp-seat-meta");

    const badge = createEl(
      "span",
      seat.isHost ? "badge badge-accent" : "badge",
      seat.isHost
        ? "Host"
        : seat.controller === "human"
          ? seat.connected
            ? "Mensch"
            : "Getrennt"
          : getControllerLabel(seat.controller),
    );
    meta.appendChild(badge);

    if (appState.mode === "mp_host" && !seat.isHost) {
      const removeBtn = /** @type {HTMLButtonElement} */ (
        createEl("button", "btn btn-ghost btn-sm", "✕")
      );
      removeBtn.type = "button";
      removeBtn.title = "Entfernen";
      removeBtn.addEventListener("click", () => appState.mpHost?.removeSeat(seat.playerId));
      meta.appendChild(removeBtn);
    }

    li.append(nameSpan, meta);
    dom.mpSeatList.appendChild(li);
  }

  const isHost = appState.mode === "mp_host";
  dom.mpHostControls.hidden = !isHost;
  dom.mpClientWait.hidden = isHost;
  if (isHost) {
    dom.btnMpStart.disabled = lobby.seats.length < 2;
    const roomFull = lobby.seats.length >= lobby.maxPlayers;
    dom.btnMpAddEasy.toggleAttribute("disabled", roomFull);
    dom.btnMpAddMedium.toggleAttribute("disabled", roomFull);
    dom.btnMpAddHard.toggleAttribute("disabled", roomFull);
  }
}

/** @param {import("./network/HostLogic.js").LobbySnapshot} lobby */
function syncSeatsFromLobby(lobby) {
  appState.mpLobby = lobby;
  appState.seats = lobby.seats.map((seat) => ({
    name: seat.name,
    controller: seat.controller,
  }));

  if (lobby.status === "in_game") {
    dom.setupScreen.hidden = true;
    dom.gameScreen.hidden = false;
    dom.hudInfo.hidden = false;
    dom.btnToggleLog.hidden = false;
    dom.btnNewGame.hidden = false;
  } else {
    dom.gameScreen.hidden = true;
    dom.hudInfo.hidden = true;
    dom.btnToggleLog.hidden = true;
    dom.btnNewGame.hidden = true;
    dom.modalOverlay.hidden = true;
    dom.btnShowResults.hidden = true;
    appState.resultModalMinimized = false;
    dom.privacyOverlay.hidden = true;
    dom.setupScreen.hidden = false;
    switchSetupTab("mp");
    renderMpLobby();
  }
}

async function hostMultiplayerRoom() {
  if (!isPeerJsSupported()) {
    showToast("PeerJS konnte nicht geladen werden. Bitte prüfe deine Internetverbindung.");
    return;
  }
  disconnectMultiplayer();
  const attempt = mpConnectAttempt;
  const hostName = dom.mpName.value.trim() || "Host";
  const botSpeedMs = Number(dom.mpBotSpeed.value) || 520;
  const originalLabel = dom.btnMpHost.textContent;
  dom.btnMpHost.disabled = true;
  dom.btnMpJoin.disabled = true;
  dom.btnMpHost.textContent = "Erstelle Raum…";

  try {
    /** @type {import("./network/SocketBridge.js").SocketBridge | null} */
    let bridge = null;
    let roomCode = "";
    let lastError = null;

    for (let tries = 0; tries < 3; tries += 1) {
      roomCode = generateRoomCode();
      try {
        bridge = await createPeerJsBridge({
          roomCode,
          isHost: true,
          onError: (msg) => showToast(msg),
        });
        break;
      } catch (err) {
        lastError = err;
        if (/** @type {any} */ (err)?.code !== "unavailable-id") {
          throw err;
        }
      }
    }

    if (!bridge) {
      throw lastError ?? new Error("Raum konnte nicht erstellt werden.");
    }
    if (attempt !== mpConnectAttempt) {
      bridge.close();
      return;
    }

    appState.mode = "mp_host";
    appState.logs = [];
    appState.lastMove = null;
    appState.lastEventText = "";
    appState.mpMyPlayerId = 0;
    appState.mpHost = createHostController({
      bridge,
      hostName,
      botSpeedMs,
      onLobbyChange: (snapshot) => syncSeatsFromLobby(snapshot),
      onEvents: (events) => {
        appendEvents(events);
        renderLogs();
      },
      onHostObservation: (obs) => {
        if (obs.turnSubPhase === TurnSubPhase.CHOOSE_SOURCE) {
          appState.resolveMode = "swap";
        }
        appState.mpObservation = obs;
        render();
      },
    });

    syncSeatsFromLobby(appState.mpHost.getLobbySnapshot());
    showToast(`Online-Raum ${roomCode} erstellt — teile den Code mit Freunden.`);
  } catch (err) {
    if (attempt === mpConnectAttempt) {
      showToast(err instanceof Error ? err.message : String(err));
    }
  } finally {
    dom.btnMpHost.disabled = false;
    dom.btnMpJoin.disabled = false;
    dom.btnMpHost.textContent = originalLabel;
  }
}

async function joinMultiplayerRoom() {
  if (!isPeerJsSupported()) {
    showToast("PeerJS konnte nicht geladen werden. Bitte prüfe deine Internetverbindung.");
    return;
  }
  const roomCode = normalizeRoomCode(dom.mpRoomInput.value);
  if (!roomCode) {
    showToast("Bitte gib einen gültigen Raumcode ein.");
    return;
  }
  disconnectMultiplayer();
  const attempt = mpConnectAttempt;
  const playerName = dom.mpName.value.trim() || "Gast";
  const originalLabel = dom.btnMpJoin.textContent;
  dom.btnMpHost.disabled = true;
  dom.btnMpJoin.disabled = true;
  dom.btnMpJoin.textContent = "Verbinde…";

  try {
    const bridge = await createPeerJsBridge({
      roomCode,
      isHost: false,
      onError: (msg) => showToast(msg),
      onDisconnect: (msg) => {
        if (appState.mode !== "mp_client") return;
        showToast(msg);
        disconnectMultiplayer();
        showSetupScreen();
        switchSetupTab("mp");
        renderMpLobby();
      },
    });

    if (attempt !== mpConnectAttempt) {
      bridge.close();
      return;
    }

    appState.mode = "mp_client";
    appState.logs = [];
    appState.lastMove = null;
    appState.lastEventText = "";
    appState.mpClient = createClientController({
      bridge,
      playerName,
      onJoined: (playerId, lobby) => {
        appState.mpMyPlayerId = playerId;
        syncSeatsFromLobby(lobby);
        showToast(`Raum ${lobby.roomCode} beigetreten.`);
      },
      onJoinRejected: (message) => {
        showToast(message);
        disconnectMultiplayer();
        renderMpLobby();
      },
      onLobbyChange: (lobby) => syncSeatsFromLobby(lobby),
      onEvents: (events) => {
        appendEvents(events);
        renderLogs();
      },
      onObservation: (obs) => {
        if (obs.turnSubPhase === TurnSubPhase.CHOOSE_SOURCE) {
          appState.resolveMode = "swap";
        }
        appState.mpObservation = obs;
        render();
      },
      onActionRejected: (message) => showToast(message),
      onHostClosed: (message) => {
        showToast(message);
        disconnectMultiplayer();
        showSetupScreen();
        switchSetupTab("mp");
        renderMpLobby();
      },
    });

    appState.mpClient.join();
  } catch (err) {
    if (attempt === mpConnectAttempt) {
      showToast(err instanceof Error ? err.message : String(err));
    }
  } finally {
    dom.btnMpHost.disabled = false;
    dom.btnMpJoin.disabled = false;
    dom.btnMpJoin.textContent = originalLabel;
  }
}

/**
 * Führt eine neue Partie mit den aktuellen Lobby-Einstellungen aus.
 * @param {string} [overrideSeed]
 */
function startGame(overrideSeed) {
  disconnectMultiplayer();
  clearBotTimer();
  appState.mode = "local";
  appState.botSpeedMs = Number(dom.setupBotSpeed.value) || 520;
  appState.seedInput = dom.setupSeed.value.trim();
  appState.gameSeed = overrideSeed ?? (appState.seedInput || generateRandomSeed());
  appState.logs = [];
  appState.lastMove = null;
  appState.lastEventText = "";
  appState.resolveMode = "swap";
  appState.lastPrivacyPlayer = null;
  appState.humanCount = appState.seats.filter((s) => s.controller === "human").length;
  appState.activeHumanViewer = Math.max(
    0,
    appState.seats.findIndex((s) => s.controller === "human"),
  );

  appState.bots = appState.seats.map((seat, idx) => {
    if (seat.controller === "human") return null;
    const bot = createBot(seat.controller, {
      id: `${seat.controller}#${idx}`,
      seed: `${appState.gameSeed}:seat-${idx}`,
    });
    bot.reset?.(idx, appState.gameSeed);
    return bot;
  });

  const { state, events } = createGame({
    numPlayers: appState.seats.length,
    seed: appState.gameSeed,
  });
  appState.state = state;
  appendEvents(events);

  dom.setupScreen.hidden = true;
  dom.gameScreen.hidden = false;
  dom.hudInfo.hidden = false;
  dom.btnToggleLog.hidden = false;
  dom.btnNewGame.hidden = false;
  dom.modalOverlay.hidden = true;
  dom.btnShowResults.hidden = true;
  appState.resultModalMinimized = false;
  dom.privacyOverlay.hidden = true;

  render();
  scheduleNextBotTurnIfNeeded();
}

function showSetupScreen() {
  clearBotTimer();
  clearAnimations();
  const wasMp = appState.mode !== "local";
  if (appState.mode === "mp_host" && appState.mpHost?.isInGame()) {
    appState.mpHost.returnToLobby();
    return;
  }
  disconnectMultiplayer();
  appState.state = null;
  dom.gameScreen.hidden = true;
  dom.hudInfo.hidden = true;
  dom.btnToggleLog.hidden = true;
  dom.btnNewGame.hidden = true;
  dom.logPanel.hidden = true;
  dom.modalOverlay.hidden = true;
  dom.btnShowResults.hidden = true;
  appState.resultModalMinimized = false;
  dom.privacyOverlay.hidden = true;
  dom.setupScreen.hidden = false;
  switchSetupTab(wasMp ? "mp" : "local");
  renderMpLobby();
}

/**
 * Wendet eine Aktion sicher auf die Engine (bzw. Host/Client-Bridge) an.
 * @param {import("./types.js").Action} action
 */
function dispatchAction(action) {
  if (appState.mode === "mp_host") {
    try {
      appState.mpHost?.submitHostAction(action);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    }
    return;
  }
  if (appState.mode === "mp_client") {
    appState.mpClient?.submitAction(action);
    return;
  }
  if (!appState.state) return;
  const result = applyAction(appState.state, action);
  appState.state = result.state;
  appendEvents(result.events);

  if (appState.state.turnSubPhase === TurnSubPhase.CHOOSE_SOURCE) {
    appState.resolveMode = "swap";
  }

  render();
  scheduleNextBotTurnIfNeeded();
}

function scheduleNextBotTurnIfNeeded() {
  clearBotTimer();
  const state = appState.state;
  if (!state) return;
  if (state.phase === GamePhase.ROUND_END || state.phase === GamePhase.GAME_END) {
    return;
  }

  const active = state.currentPlayer;
  const bot = appState.bots[active];
  if (!bot) return;

  const remainingAnimMs = Math.max(0, appState.animHoldUntil - Date.now());
  const delayMs = Math.max(appState.botSpeedMs, remainingAnimMs + 140);

  appState.botTimer = window.setTimeout(() => {
    appState.botTimer = null;
    if (!appState.state) return;
    if (
      appState.state.phase === GamePhase.ROUND_END ||
      appState.state.phase === GamePhase.GAME_END
    ) {
      return;
    }
    const current = appState.state.currentPlayer;
    const currentBot = appState.bots[current];
    if (!currentBot) return;

    const obs = buildObservation(appState.state, current);
    const chosen = currentBot.chooseAction(obs, obs.legalActions);
    dispatchAction(chosen);
  }, delayMs);
}

/**
 * Erzeugt eine gestochen scharfe SVG-Zahl mit dicker weißer Kontur
 * im Stil der Original-Skyjo-Karten.
 * @param {number} value
 * @returns {SVGSVGElement}
 */
function createOutlinedValueSvg(value) {
  const ns = "http://www.w3.org/2000/svg";
  const text = String(value);
  const isTwoChar = text.length >= 2;
  const isSixNine = value === 6 || value === 9;

  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 100 100");
  svg.setAttribute("class", isTwoChar ? "card-value-svg is-two-char" : "card-value-svg");
  svg.setAttribute("aria-hidden", "true");

  if (isSixNine) {
    const lineHalo = document.createElementNS(ns, "line");
    lineHalo.setAttribute("x1", "31");
    lineHalo.setAttribute("y1", "85");
    lineHalo.setAttribute("x2", "69");
    lineHalo.setAttribute("y2", "85");
    lineHalo.setAttribute("stroke", "#ffffff");
    lineHalo.setAttribute("stroke-width", "16");
    lineHalo.setAttribute("stroke-linecap", "round");
    svg.appendChild(lineHalo);
  }

  const textEl = document.createElementNS(ns, "text");
  textEl.setAttribute("x", isTwoChar ? "49" : "50");
  textEl.setAttribute("y", isSixNine ? "50" : "53");
  textEl.setAttribute("text-anchor", "middle");
  textEl.setAttribute("dominant-baseline", "central");
  textEl.setAttribute("font-size", isTwoChar ? "68" : "80");
  textEl.setAttribute("font-weight", "800");
  textEl.setAttribute("font-family", 'Georgia, "Palatino Linotype", "Book Antiqua", serif');
  textEl.setAttribute("letter-spacing", isTwoChar ? "-4" : "0");
  textEl.setAttribute("fill", "#1c1826");
  textEl.setAttribute("stroke", "#ffffff");
  textEl.setAttribute("stroke-width", isTwoChar ? "18" : "20");
  textEl.setAttribute("stroke-linejoin", "round");
  textEl.setAttribute("stroke-linecap", "round");
  textEl.setAttribute("paint-order", "stroke fill");
  textEl.textContent = text;
  svg.appendChild(textEl);

  if (isSixNine) {
    const line = document.createElementNS(ns, "line");
    line.setAttribute("x1", "32");
    line.setAttribute("y1", "85");
    line.setAttribute("x2", "68");
    line.setAttribute("y2", "85");
    line.setAttribute("stroke", "#1c1826");
    line.setAttribute("stroke-width", "6");
    line.setAttribute("stroke-linecap", "round");
    svg.appendChild(line);
  }

  return svg;
}

/**
 * Erzeugt ein schräges weißes Eck-Oval mit Zahl (wie auf den Original-Skyjo-Karten).
 * @param {string} posClass
 * @param {string} text
 * @param {boolean} isSixNine
 * @returns {HTMLSpanElement}
 */
function createCornerOval(posClass, text, isSixNine) {
  const oval = document.createElement("span");
  oval.className = `card-corner-oval ${posClass}`;
  const num = document.createElement("span");
  num.className = isSixNine ? "card-corner-text is-six-nine" : "card-corner-text";
  num.textContent = text;
  oval.appendChild(num);
  return oval;
}

/**
 * Befüllt ein Kartenelement im Look der Original-Skyjo-Karten
 * (weißer Rand, Mosaik-Hintergrund, schräge weiße Eck-Ovale & konturierte Zahl).
 * @param {HTMLElement} target
 * @param {number} value
 * @param {boolean} showCorners
 */
function populateFaceCard(target, value, showCorners) {
  target.classList.add(getCardColorClass(value));
  const text = String(value);
  const isSixNine = value === 6 || value === 9;

  const inner = document.createElement("span");
  inner.className = "card-inner";

  if (showCorners) {
    inner.appendChild(createCornerOval("card-corner-tl", text, isSixNine));
  }

  inner.appendChild(createOutlinedValueSvg(value));

  if (showCorners) {
    inner.appendChild(createCornerOval("card-corner-br", text, isSixNine));
  }

  target.replaceChildren(inner);
}

/**
 * Befüllt ein verdecktes Kartenelement mit dem klassischen Skyjo-Rückseitenmuster.
 * @param {HTMLElement} target
 */
function populateCardBack(target) {
  target.classList.add("card-back");
  const inner = document.createElement("span");
  inner.className = "card-back-inner";
  const mark = document.createElement("span");
  mark.className = "card-back-mark";
  mark.textContent = "SKYJO";
  inner.appendChild(mark);
  target.replaceChildren(inner);
}

/**
 * Erzeugt ein Kartenelement für offene, verdeckte oder abgebaute Slots.
 * @param {Readonly<ObservedSlot>} slot
 * @param {boolean} showCorner
 * @returns {HTMLDivElement}
 */
function createCardVisual(slot, showCorner) {
  const div = document.createElement("div");
  div.className = "card";
  if (slot.status === "cleared") {
    div.classList.add("card-cleared");
    div.textContent = "·";
  } else if (slot.status === "hidden") {
    populateCardBack(div);
  } else {
    populateFaceCard(div, slot.value ?? 0, showCorner);
  }
  return div;
}

/**
 * Aktualisiert ein Karten-Visual (für Ablage- und Nachzieh-Kartenanzeige).
 * @param {HTMLElement} target
 * @param {number | null} value
 */
function updateFaceCardElement(target, value) {
  target.className = "card pile-card";
  target.replaceChildren();
  if (value === null) {
    target.classList.add("card-cleared");
    target.textContent = "–";
    return;
  }
  populateFaceCard(target, value, true);
}

/** @param {Readonly<PlayerObservation>} obs */
function getPhaseLabel(obs) {
  switch (obs.phase) {
    case GamePhase.INITIAL_REVEAL:
      return "2 Karten aufdecken";
    case GamePhase.PLAYING:
      return "Spiel läuft";
    case GamePhase.FINAL_TURNS:
      return "Letzte Runde!";
    case GamePhase.ROUND_END:
      return "Rundenende";
    case GamePhase.GAME_END:
      return "Spielende";
    default:
      return obs.phase;
  }
}

/** @param {Readonly<PlayerObservation>} obs */
function getPromptText(obs) {
  const activeName = appState.seats[obs.currentPlayer]?.name ?? `Spieler ${obs.currentPlayer + 1}`;
  if (obs.phase === GamePhase.ROUND_END) return "Runde beendet — schau dir die Auswertung an.";
  if (obs.phase === GamePhase.GAME_END) return "Spiel beendet!";

  if (!obs.isMyTurn || !isHumanPlayer(obs.currentPlayer)) {
    return `${activeName} ist am Zug…`;
  }

  if (obs.phase === GamePhase.INITIAL_REVEAL) {
    const remaining = Math.max(0, 2 - obs.players[obs.viewerId].revealedCount);
    return `Decke noch ${remaining} eigene ${remaining === 1 ? "Karte" : "Karten"} auf.`;
  }

  if (obs.turnSubPhase === TurnSubPhase.CHOOSE_SOURCE) {
    return "Wähle: Nachziehstapel ziehen oder Ablagekarte direkt auf eine deiner Karten tauschen.";
  }

  if (obs.turnSubPhase === TurnSubPhase.RESOLVE_DRAWN) {
    const val = obs.pendingDrawnCard;
    if (appState.resolveMode === "discard") {
      return `Gezogene ${val} abwerfen: Klicke eine verdeckte Karte zum Aufdecken.`;
    }
    return `Gezogene ${val} tauschen: Klicke eine deiner Karten (oder wähle „Abwerfen & Aufdecken“).`;
  }

  return "";
}

/** @param {Readonly<PlayerObservation>} obs */
function renderOpponents(obs) {
  dom.opponentsArea.replaceChildren();
  const opponentCount = Math.max(0, obs.players.length - 1);
  dom.opponentsArea.classList.toggle("is-many", opponentCount >= 4);

  for (const player of obs.players) {
    if (player.playerId === obs.viewerId) continue;

    const seat = appState.seats[player.playerId];
    const card = document.createElement("article");
    card.className = "opponent-card";
    if (
      player.playerId === obs.currentPlayer &&
      obs.phase !== GamePhase.ROUND_END &&
      obs.phase !== GamePhase.GAME_END
    ) {
      card.classList.add("is-active");
    }

    const head = document.createElement("div");
    head.className = "opponent-head";
    const nameEl = document.createElement("span");
    nameEl.className = "opponent-name";
    nameEl.textContent = seat?.name ?? `Spieler ${player.playerId + 1}`;
    head.appendChild(nameEl);

    if (obs.finisherIndex === player.playerId) {
      const fin = document.createElement("span");
      fin.className = "badge badge-danger";
      fin.textContent = "Beender";
      head.appendChild(fin);
    } else if (seat && seat.controller !== "human") {
      const botTag = document.createElement("span");
      botTag.className = "badge";
      botTag.textContent = getControllerLabel(seat.controller).replace("Bot: ", "");
      head.appendChild(botTag);
    }

    const stats = document.createElement("div");
    stats.className = "opponent-stats";
    const sTotal = createEl("span", "", "Σ ");
    sTotal.title = "Gesamtpunkte";
    sTotal.appendChild(createEl("strong", "", String(player.totalScore)));
    const sVis = createEl("span", "", "Offen ");
    sVis.title = "Offene Punkte in dieser Runde";
    sVis.appendChild(createEl("strong", "", String(player.visibleSum)));
    const sHid = createEl("span", "", "Verd. ");
    sHid.title = "Verdeckte Karten";
    sHid.appendChild(createEl("strong", "", String(player.hiddenCount)));
    stats.append(sTotal, sVis, sHid);

    const board = document.createElement("div");
    board.className = "board board-mini";
    player.slots.forEach((slot, pos) => {
      const cardEl = createCardVisual(slot, false);
      cardEl.dataset.playerId = String(player.playerId);
      cardEl.dataset.slotPos = String(pos);
      if (
        appState.lastMove &&
        appState.lastMove.playerId === player.playerId &&
        appState.lastMove.position === pos
      ) {
        const animClass =
          appState.lastMove.kind === "flip" ? "card-anim-flip" : "card-anim-pop";
        cardEl.classList.add("card-last-move", animClass);
      }
      board.appendChild(cardEl);
    });

    card.append(head, stats, board);
    dom.opponentsArea.appendChild(card);
  }
}

/** @param {Readonly<PlayerObservation>} obs */
function renderSelfBoard(obs) {
  const self = obs.players[obs.viewerId];
  const seat = appState.seats[obs.viewerId];
  const humanTurn = obs.isMyTurn && isHumanPlayer(obs.viewerId);

  dom.selfName.textContent = seat?.name ?? `Spieler ${obs.viewerId + 1}`;
  dom.selfTotal.textContent = String(self.totalScore);
  dom.selfVisible.textContent = String(self.visibleSum);
  dom.selfHidden.textContent = String(self.hiddenCount);
  dom.activePlayerArea.classList.toggle(
    "is-active",
    obs.isMyTurn && obs.phase !== GamePhase.ROUND_END && obs.phase !== GamePhase.GAME_END,
  );

  dom.selfBadges.replaceChildren();
  if (obs.finisherIndex === obs.viewerId) {
    const fin = document.createElement("span");
    fin.className = "badge badge-danger";
    fin.textContent = "Beender";
    dom.selfBadges.appendChild(fin);
  }
  if (obs.startingPlayer === obs.viewerId && obs.phase !== GamePhase.INITIAL_REVEAL) {
    const startBadge = document.createElement("span");
    startBadge.className = "badge";
    startBadge.textContent = "Start";
    dom.selfBadges.appendChild(startBadge);
  }

  // Zuordnen, welche Position für welchen Aktionstyp legal ist
  const revealPositions = new Set(
    obs.legalActions
      .filter((a) => a.type === ActionType.REVEAL_INITIAL)
      .map((a) => a.position),
  );
  const swapDrawnPositions = new Set(
    obs.legalActions
      .filter((a) => a.type === ActionType.SWAP_DRAWN)
      .map((a) => a.position),
  );
  const discardRevealPositions = new Set(
    obs.legalActions
      .filter((a) => a.type === ActionType.DISCARD_DRAWN_AND_REVEAL)
      .map((a) => a.position),
  );
  const takeDiscardPositions = new Set(
    obs.legalActions
      .filter((a) => a.type === ActionType.TAKE_DISCARD)
      .map((a) => a.position),
  );

  // Dezente Markierung für Spalten, in denen bereits 2 gleiche positive Karten offen liegen
  /** @type {Set<number>} */
  const positivePairPositions = new Set();
  for (let col = 0; col < obs.boardCols; col += 1) {
    /** @type {Map<number, number[]>} */
    const byVal = new Map();
    for (let row = 0; row < obs.boardRows; row += 1) {
      const idx = row * obs.boardCols + col;
      const s = self.slots[idx];
      if (s.status === "revealed" && s.value !== null && s.value > 0) {
        const list = byVal.get(s.value) ?? [];
        list.push(idx);
        byVal.set(s.value, list);
      }
    }
    for (const indices of byVal.values()) {
      if (indices.length >= 2) {
        for (const idx of indices) positivePairPositions.add(idx);
      }
    }
  }

  dom.selfBoard.replaceChildren();
  self.slots.forEach((slot, pos) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "card card-slot";
    btn.dataset.playerId = String(obs.viewerId);
    btn.dataset.slotPos = String(pos);

    if (slot.status === "cleared") {
      btn.classList.add("card-cleared");
      btn.textContent = "·";
      btn.disabled = true;
      dom.selfBoard.appendChild(btn);
      return;
    }

    if (slot.status === "hidden") {
      populateCardBack(btn);
    } else {
      populateFaceCard(btn, slot.value ?? 0, true);
    }

    if (positivePairPositions.has(pos)) {
      btn.classList.add("card-pair-hint");
    }
    if (
      appState.lastMove &&
      appState.lastMove.playerId === obs.viewerId &&
      appState.lastMove.position === pos
    ) {
      const animClass =
        appState.lastMove.kind === "flip" ? "card-anim-flip" : "card-anim-pop";
      btn.classList.add("card-last-move", animClass);
    }

    /** @type {import("./types.js").Action | null} */
    let clickAction = null;
    if (humanTurn) {
      if (obs.phase === GamePhase.INITIAL_REVEAL && revealPositions.has(pos)) {
        clickAction = { type: ActionType.REVEAL_INITIAL, playerId: obs.viewerId, position: pos };
      } else if (
        obs.turnSubPhase === TurnSubPhase.CHOOSE_SOURCE &&
        takeDiscardPositions.has(pos) &&
        appState.resolveMode === "discard"
      ) {
        // Wenn der Spieler auf den Ablagestapel geklickt hat, tauscht der nächste Klick direkt!
        clickAction = { type: ActionType.TAKE_DISCARD, playerId: obs.viewerId, position: pos };
      } else if (obs.turnSubPhase === TurnSubPhase.RESOLVE_DRAWN) {
        if (appState.resolveMode === "discard" && discardRevealPositions.has(pos)) {
          clickAction = {
            type: ActionType.DISCARD_DRAWN_AND_REVEAL,
            playerId: obs.viewerId,
            position: pos,
          };
        } else if (appState.resolveMode === "swap" && swapDrawnPositions.has(pos)) {
          clickAction = { type: ActionType.SWAP_DRAWN, playerId: obs.viewerId, position: pos };
        }
      }
    }

    if (clickAction) {
      btn.classList.add("is-selectable");
      btn.disabled = false;
      btn.addEventListener("click", () => dispatchAction(clickAction));
    } else {
      btn.disabled = true;
      if (
        humanTurn &&
        obs.turnSubPhase === TurnSubPhase.RESOLVE_DRAWN &&
        appState.resolveMode === "discard"
      ) {
        btn.classList.add("card-dimmed");
      }
    }

    dom.selfBoard.appendChild(btn);
  });
}

/** @param {Readonly<PlayerObservation>} obs */
function renderPilesAndBanner(obs) {
  const humanTurn = obs.isMyTurn && isHumanPlayer(obs.viewerId);
  const canDraw =
    humanTurn &&
    obs.turnSubPhase === TurnSubPhase.CHOOSE_SOURCE &&
    obs.legalActions.some((a) => a.type === ActionType.DRAW_DECK);
  const canTakeDiscard =
    humanTurn &&
    obs.turnSubPhase === TurnSubPhase.CHOOSE_SOURCE &&
    obs.legalActions.some((a) => a.type === ActionType.TAKE_DISCARD);

  dom.drawPileCount.textContent = String(obs.drawPileCount);
  dom.drawPileBtn.disabled = !canDraw;
  dom.drawPileBtn.classList.toggle("is-selectable", canDraw);

  updateFaceCardElement(dom.discardCardVisual, obs.topDiscardCard);
  dom.discardPileBtn.disabled = !canTakeDiscard;
  dom.discardPileBtn.classList.toggle(
    "is-selectable",
    canTakeDiscard && appState.resolveMode === "discard",
  );

  // Gezogene Karte nur anzeigen, wenn aktiv in RESOLVE_DRAWN
  const showDrawn = obs.turnSubPhase === TurnSubPhase.RESOLVE_DRAWN && obs.pendingDrawnCard !== null;
  dom.drawnSlot.hidden = !showDrawn;
  if (showDrawn) {
    updateFaceCardElement(dom.drawnCardVisual, obs.pendingDrawnCard);
  }

  // Steuerungsbuttons für RESOLVE_DRAWN
  const showModes = humanTurn && obs.turnSubPhase === TurnSubPhase.RESOLVE_DRAWN;
  dom.modeControls.hidden = !showModes;
  if (showModes) {
    const canDiscardReveal = obs.legalActions.some(
      (a) => a.type === ActionType.DISCARD_DRAWN_AND_REVEAL,
    );
    dom.btnModeDiscard.disabled = !canDiscardReveal;
    dom.btnModeSwap.classList.toggle("active", appState.resolveMode === "swap");
    dom.btnModeDiscard.classList.toggle("active", appState.resolveMode === "discard");
  }

  const showCancelTakeDiscard =
    humanTurn &&
    obs.turnSubPhase === TurnSubPhase.CHOOSE_SOURCE &&
    appState.resolveMode === "discard";
  dom.btnCancelDiscard.hidden = !showCancelTakeDiscard;

  dom.promptText.textContent = showCancelTakeDiscard
    ? `Ablagekarte (${obs.topDiscardCard}) nehmen: Wähle eine deiner Karten zum Tauschen.`
    : getPromptText(obs);

  if (appState.lastEventText) {
    dom.lastEventText.textContent = `Letzter Zug: ${appState.lastEventText}`;
    dom.lastEventText.hidden = false;
  } else {
    dom.lastEventText.hidden = true;
  }
}

/** @param {Readonly<PlayerObservation>} obs */
function renderResultModal(obs) {
  if (obs.phase !== GamePhase.ROUND_END && obs.phase !== GamePhase.GAME_END) {
    appState.resultModalMinimized = false;
    dom.modalOverlay.hidden = true;
    dom.btnShowResults.hidden = true;
    return;
  }

  const isGameEnd = obs.phase === GamePhase.GAME_END;
  const rr = obs.lastRoundResult;
  dom.modalTitle.textContent = isGameEnd ? "Spielende!" : `Runde ${obs.roundNumber} beendet`;

  if (isGameEnd) {
    const winnerNames = obs.winners
      .map((id) => appState.seats[id]?.name ?? `Spieler ${id + 1}`)
      .join(" & ");
    dom.modalSubtitle.textContent =
      obs.winners.length > 1
        ? `Geteilter Sieg für ${winnerNames}!`
        : `Glückwunsch, ${winnerNames} gewinnt!`;
  } else if (rr) {
    const finName = appState.seats[rr.finisherIndex]?.name ?? `Spieler ${rr.finisherIndex + 1}`;
    dom.modalSubtitle.textContent = rr.finisherDoubled
      ? `${finName} hat beendet, aber nicht die eindeutig niedrigste Summe — Rundenpunkte verdoppelt (×2).`
      : `${finName} hat die Runde mit der eindeutig niedrigsten Summe beendet.`;
  }

  const table = document.createElement("table");
  table.className = "score-table";
  const thead = document.createElement("thead");
  const headRow = document.createElement("tr");
  headRow.append(
    createEl("th", "", "Spieler"),
    createEl("th", "num", "Roh"),
    createEl("th", "num", "Runde"),
    createEl("th", "num", "Gesamt"),
  );
  thead.appendChild(headRow);
  table.appendChild(thead);
  const tbody = document.createElement("tbody");

  const winnerSet = new Set(obs.winners);
  for (let i = 0; i < obs.numPlayers; i += 1) {
    const tr = document.createElement("tr");
    if (isGameEnd && winnerSet.has(i)) {
      tr.classList.add("is-winner");
    }
    const name = appState.seats[i]?.name ?? `Spieler ${i + 1}`;
    const raw = rr ? rr.rawScores[i] : 0;
    const fin = rr ? rr.finalScores[i] : 0;
    const doubledMark = rr && rr.finisherIndex === i && rr.finisherDoubled ? " ×2" : "";
    const total = obs.players[i].totalScore;
    const totalTd = createEl("td", "num");
    totalTd.appendChild(createEl("strong", "", String(total)));
    tr.append(
      createEl("td", "", name),
      createEl("td", "num", String(raw)),
      createEl("td", "num", `${fin}${doubledMark}`),
      totalTd,
    );
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  dom.modalContent.replaceChildren(table);

  dom.modalActions.replaceChildren();
  if (appState.mode === "mp_client") {
    dom.modalActions.appendChild(
      createEl(
        "span",
        "mp-hint",
        isGameEnd
          ? "Warte auf den Host für eine neue Partie…"
          : "Warte auf den Host für die nächste Runde…",
      ),
    );
  } else if (isGameEnd) {
    const replaySeedBtn = document.createElement("button");
    replaySeedBtn.type = "button";
    replaySeedBtn.className = "btn btn-ghost";
    replaySeedBtn.textContent = "Gleicher Seed nochmal";
    replaySeedBtn.addEventListener("click", () => {
      if (appState.mode === "mp_host") {
        appState.mpHost?.startGame();
      } else {
        startGame(appState.gameSeed);
      }
    });

    const newBtn = document.createElement("button");
    newBtn.type = "button";
    newBtn.className = "btn btn-primary";
    newBtn.textContent = appState.mode === "mp_host" ? "Zur Lobby" : "Neues Spiel";
    newBtn.addEventListener("click", () => showSetupScreen());

    dom.modalActions.append(replaySeedBtn, newBtn);
  } else {
    const nextBtn = document.createElement("button");
    nextBtn.type = "button";
    nextBtn.className = "btn btn-primary";
    nextBtn.textContent = "Nächste Runde starten";
    nextBtn.addEventListener("click", () => {
      if (appState.mode === "mp_host") {
        appState.mpHost?.startNextRound();
        return;
      }
      if (!appState.state) return;
      const next = startNextRound(appState.state);
      appState.state = next.state;
      appState.resolveMode = "swap";
      appState.lastPrivacyPlayer = null;
      appendEvents(next.events);
      dom.modalOverlay.hidden = true;
      render();
      scheduleNextBotTurnIfNeeded();
    });
    dom.modalActions.appendChild(nextBtn);
  }

  dom.modalOverlay.hidden = appState.resultModalMinimized;
  dom.btnShowResults.hidden = !appState.resultModalMinimized;
}

function renderPrivacyGuard(obs) {
  const needsGuard =
    appState.mode === "local" &&
    appState.humanCount > 1 &&
    obs.isMyTurn &&
    isHumanPlayer(obs.viewerId) &&
    obs.phase !== GamePhase.ROUND_END &&
    obs.phase !== GamePhase.GAME_END &&
    obs.turnSubPhase === TurnSubPhase.CHOOSE_SOURCE;

  if (!needsGuard) {
    dom.privacyOverlay.hidden = true;
    return;
  }

  if (appState.lastPrivacyPlayer === obs.currentPlayer) {
    dom.privacyOverlay.hidden = true;
    return;
  }

  const name = appState.seats[obs.viewerId]?.name ?? `Spieler ${obs.viewerId + 1}`;
  dom.privacyTitle.textContent = `${name} ist am Zug`;
  dom.privacySubtitle.textContent = "Gerät übergeben — erst tippen, wenn nur du zusiehst.";
  dom.privacyOverlay.hidden = false;
}

/** @returns {Readonly<PlayerObservation> | null} */
function getActiveObservation() {
  if (appState.mode === "local") {
    if (!appState.state) return null;
    return buildObservation(appState.state, getCurrentViewerId());
  }
  return appState.mpObservation;
}

function render() {
  const obs = getActiveObservation();
  if (!obs) return;

  // Positionen & vorherige Ablagekarte vor dem Neu-Rendern sichern
  const beforeDiscardValue = appState.lastRenderedDiscard;
  const beforeRects = {
    drawRect: rectOf(dom.drawPileBtn.querySelector(".pile-card")),
    discardRect: rectOf(dom.discardCardVisual),
    drawnRect: dom.drawnSlot.hidden ? null : rectOf(dom.drawnCardVisual),
  };

  dom.hudRound.textContent = `Runde ${obs.roundNumber}`;
  dom.hudPhase.textContent = getPhaseLabel(obs);
  dom.hudPhase.className =
    obs.phase === GamePhase.FINAL_TURNS ? "badge badge-danger" : "badge badge-accent";
  dom.hudTurn.textContent = `Am Zug: ${appState.seats[obs.currentPlayer]?.name ?? `Spieler ${obs.currentPlayer + 1}`}`;

  renderOpponents(obs);
  renderPilesAndBanner(obs);
  renderSelfBoard(obs);
  renderLogs();
  renderResultModal(obs);
  renderPrivacyGuard(obs);

  appState.lastRenderedDiscard = obs.topDiscardCard;

  const batch = appState.pendingAnimBatch;
  appState.pendingAnimBatch = [];
  if (batch.length > 0) {
    playEventAnimations(batch, beforeRects, obs, beforeDiscardValue);
  }
}

// Event-Bindings
dom.setupPlayerCount.addEventListener("change", renderSetupSeats);
dom.btnStartGame.addEventListener("click", () => startGame());
dom.btnNewGame.addEventListener("click", showSetupScreen);
dom.tabLocal.addEventListener("click", () => switchSetupTab("local"));
dom.tabMp.addEventListener("click", () => {
  switchSetupTab("mp");
  renderMpLobby();
});
dom.btnMpHost.addEventListener("click", hostMultiplayerRoom);
dom.btnMpJoin.addEventListener("click", joinMultiplayerRoom);
dom.btnMpLeave.addEventListener("click", () => {
  disconnectMultiplayer();
  renderMpLobby();
});
dom.btnMpCopy.addEventListener("click", () => {
  const code = appState.mpLobby?.roomCode ?? "";
  if (!code) return;
  navigator.clipboard?.writeText(code).catch(() => {});
  showToast(`Raumcode ${code} kopiert.`);
});
dom.btnMpAddEasy.addEventListener("click", () => appState.mpHost?.addBot("easy"));
dom.btnMpAddMedium.addEventListener("click", () => appState.mpHost?.addBot("medium"));
dom.btnMpAddHard.addEventListener("click", () => appState.mpHost?.addBot("hard"));
dom.btnMpStart.addEventListener("click", () => {
  try {
    appState.mpHost?.startGame();
  } catch (err) {
    showToast(err instanceof Error ? err.message : String(err));
  }
});
dom.mpBotSpeed.addEventListener("change", () => {
  appState.mpHost?.setBotSpeedMs(Number(dom.mpBotSpeed.value) || 520);
});

function updateSoundButton() {
  const muted = sound.isMuted();
  dom.btnToggleSound.textContent = muted ? "🔇" : "🔊";
  dom.btnToggleSound.title = muted ? "Sound einschalten" : "Sound ausschalten";
}

dom.btnToggleSound.addEventListener("click", () => {
  sound.toggleMute();
  updateSoundButton();
});

dom.btnToggleLog.addEventListener("click", () => {
  dom.logPanel.hidden = !dom.logPanel.hidden;
});
dom.btnCloseLog.addEventListener("click", () => {
  dom.logPanel.hidden = true;
});

dom.drawPileBtn.addEventListener("click", () => {
  const obs = getActiveObservation();
  if (!obs) return;
  appState.resolveMode = "swap";
  dispatchAction({ type: ActionType.DRAW_DECK, playerId: obs.viewerId });
});

dom.discardPileBtn.addEventListener("click", () => {
  const obs = getActiveObservation();
  if (!obs || obs.turnSubPhase !== TurnSubPhase.CHOOSE_SOURCE) return;
  appState.resolveMode = appState.resolveMode === "discard" ? "swap" : "discard";
  render();
});

dom.btnCancelDiscard.addEventListener("click", () => {
  appState.resolveMode = "swap";
  render();
});

dom.btnModeSwap.addEventListener("click", () => {
  appState.resolveMode = "swap";
  render();
});

dom.btnModeDiscard.addEventListener("click", () => {
  appState.resolveMode = "discard";
  render();
});

dom.btnPrivacyReady.addEventListener("click", () => {
  if (!appState.state) return;
  appState.lastPrivacyPlayer = getCurrentViewerId();
  dom.privacyOverlay.hidden = true;
});

function setResultModalMinimized(minimized) {
  appState.resultModalMinimized = minimized;
  dom.modalOverlay.hidden = minimized;
  dom.btnShowResults.hidden = !minimized;
}

dom.btnPeekBoard.addEventListener("click", () => setResultModalMinimized(true));
dom.btnShowResults.addEventListener("click", () => setResultModalMinimized(false));
dom.modalOverlay.addEventListener("click", (event) => {
  if (event.target === dom.modalOverlay) {
    setResultModalMinimized(true);
  }
});

window.addEventListener("keydown", (event) => {
  const target = event.target;
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLSelectElement ||
    target instanceof HTMLTextAreaElement
  ) {
    return;
  }

  const key = event.key.toLowerCase();
  if (key === "escape" && !dom.modalOverlay.hidden) {
    setResultModalMinimized(true);
    return;
  }
  if (dom.gameScreen.hidden || !dom.privacyOverlay.hidden || !dom.modalOverlay.hidden) {
    return;
  }

  if (key === "escape") {
    if (!dom.logPanel.hidden) {
      dom.logPanel.hidden = true;
      return;
    }
    if (appState.resolveMode === "discard") {
      appState.resolveMode = "swap";
      render();
    }
    return;
  }

  const obs = getActiveObservation();
  if (!obs || !obs.isMyTurn || !isHumanPlayer(obs.viewerId)) return;

  if (key === "d" && !dom.drawPileBtn.disabled) {
    dom.drawPileBtn.click();
  } else if (key === "a" && !dom.discardPileBtn.disabled) {
    dom.discardPileBtn.click();
  } else if (key === "t" && obs.turnSubPhase === TurnSubPhase.RESOLVE_DRAWN) {
    appState.resolveMode = "swap";
    render();
  } else if (
    key === "w" &&
    obs.turnSubPhase === TurnSubPhase.RESOLVE_DRAWN &&
    !dom.btnModeDiscard.disabled
  ) {
    appState.resolveMode = "discard";
    render();
  }
});

window.addEventListener("beforeunload", () => {
  disconnectMultiplayer();
});

// Initialisierung
updateSoundButton();
renderSetupSeats();
renderMpLobby();
}

if (typeof document !== "undefined") {
  initBrowserApp();
}
