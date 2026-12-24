// @ts-check
/**
 * Autoritative Multiplayer-Host-Logik (analog zu den anderen Spielen im Board Game Hub).
 *
 * Sicherheits- und Architekturgarantien:
 * - Der echte `GameState` existiert ausschließlich auf dem Host.
 * - Jeder Client erhält über `SocketBridge` ausschließlich seine eigene, tief gefilterte
 *   `PlayerObservation` (`buildObservation(state, seat.playerId)`).
 * - Jede eingehende Client-Aktion wird auf Sitzbesitz (`from === seat.clientId`) und
 *   Legalität (`getLegalActions`) geprüft — kein Spoofing oder Out-of-Turn-Zug möglich.
 * - Öffentliche Events werden über `sanitizePublicEvent` gefiltert.
 */

import { assertLegalChoice } from "../bots/base.js";
import { createBot } from "../bots/registry.js";
import { applyAction, createGame, getLegalActions, startNextRound } from "../engine/engine.js";
import { buildObservation } from "../observations/builder.js";
import { CLASSIC_RULES } from "../rules/classic.js";
import { EventType, GamePhase } from "../types.js";
import { NetMessageType } from "./SocketBridge.js";

/**
 * @typedef {import("./SocketBridge.js").SocketBridge} SocketBridge
 * @typedef {import("./SocketBridge.js").NetEnvelope} NetEnvelope
 * @typedef {import("../engine/state.js").GameState} GameState
 * @typedef {import("../observations/builder.js").PlayerObservation} PlayerObservation
 * @typedef {import("../rules/base.js").RuleSet} RuleSet
 * @typedef {import("../bots/base.js").Bot} Bot
 * @typedef {import("../types.js").Action} Action
 * @typedef {import("../types.js").GameEvent} GameEvent
 */

/**
 * @typedef {"human" | "random" | "easy" | "medium" | "hard"} SeatController
 */

/**
 * @typedef {Object} LobbySeat
 * @property {number} playerId
 * @property {string} name
 * @property {SeatController} controller
 * @property {string | null} clientId - `"host"` für Host-Spieler, Client-ID für Remote-Spieler, `null` für Bots.
 * @property {boolean} isHost
 * @property {boolean} connected
 */

/**
 * @typedef {Object} LobbySnapshot
 * @property {string} roomCode
 * @property {string} status - `"lobby" | "in_game"`
 * @property {number} maxPlayers
 * @property {number} botSpeedMs
 * @property {LobbySeat[]} seats
 */

/**
 * Stellt sicher, dass ausgehende Events keinerlei geheime Kartenwerte enthalten.
 * @param {GameEvent} event
 * @returns {GameEvent}
 */
export function sanitizePublicEvent(event) {
  if (event.type === EventType.DECK_DRAWN) {
    return {
      type: event.type,
      payload: {
        playerId: event.payload.playerId,
        drawPileCount: event.payload.drawPileCount,
      },
    };
  }
  return {
    type: event.type,
    payload: { ...event.payload },
  };
}

/**
 * Erzeugt einen autoritativen Skyjo-Host.
 * @param {{
 *   bridge: SocketBridge,
 *   hostName?: string,
 *   maxPlayers?: number,
 *   botSpeedMs?: number,
 *   ruleSet?: Readonly<RuleSet>,
 *   seedFactory?: () => string,
 *   scheduler?: { set: (fn: () => void, ms: number) => unknown, clear: (handle: unknown) => void },
 *   onLobbyChange?: (snapshot: LobbySnapshot) => void,
 *   onHostObservation?: (obs: Readonly<PlayerObservation>) => void,
 *   onEvents?: (events: GameEvent[]) => void,
 * }} options
 */
export function createHostController(options) {
  const {
    bridge,
    hostName = "Host",
    maxPlayers = 8,
    ruleSet = CLASSIC_RULES,
    seedFactory = () => `mp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    scheduler = {
      set: (fn, ms) => globalThis.setTimeout(fn, ms),
      clear: (handle) => globalThis.clearTimeout(/** @type {any} */ (handle)),
    },
  } = options;

  if (!bridge.isHost) {
    throw new Error("HostLogic benötigt eine Bridge mit `isHost: true`.");
  }

  let botSpeedMs = options.botSpeedMs ?? 520;
  /** @type {"lobby" | "in_game"} */
  let status = "lobby";
  /** @type {LobbySeat[]} */
  let seats = [
    {
      playerId: 0,
      name: hostName.trim() || "Host",
      controller: "human",
      clientId: "host",
      isHost: true,
      connected: true,
    },
  ];
  /** @type {GameState | null} */
  let gameState = null;
  /** @type {Array<Bot | null>} */
  let bots = [];
  let gameSeed = "";
  /** @type {unknown} */
  let botTimerHandle = null;
  let closed = false;

  /** @returns {LobbySnapshot} */
  function getLobbySnapshot() {
    return {
      roomCode: bridge.roomCode,
      status,
      maxPlayers,
      botSpeedMs,
      seats: seats.map((seat) => ({ ...seat })),
    };
  }

  function clearBotTimer() {
    if (botTimerHandle !== null) {
      scheduler.clear(botTimerHandle);
      botTimerHandle = null;
    }
  }

  function emitLobbyUpdate() {
    const snapshot = getLobbySnapshot();
    bridge.broadcast(NetMessageType.LOBBY_UPDATE, { lobby: snapshot });
    options.onLobbyChange?.(snapshot);
  }

  /** @param {GameEvent[]} events */
  function emitEvents(events) {
    if (events.length === 0) return;
    const safeEvents = events.map(sanitizePublicEvent);
    bridge.broadcast(NetMessageType.GAME_EVENTS, { events: safeEvents });
    options.onEvents?.(safeEvents);
  }

  function emitObservations() {
    if (!gameState) return;
    for (const seat of seats) {
      if (seat.controller !== "human" || !seat.clientId) continue;
      const obs = buildObservation(gameState, seat.playerId, ruleSet);
      if (seat.clientId === "host") {
        options.onHostObservation?.(obs);
      } else if (seat.connected) {
        bridge.send(seat.clientId, NetMessageType.OBSERVATION_UPDATE, {
          observation: obs,
        });
      }
    }
  }

  function reindexSeats() {
    seats.forEach((seat, idx) => {
      seat.playerId = idx;
    });
  }

  function scheduleBotIfNeeded() {
    clearBotTimer();
    if (closed || !gameState) return;
    if (
      gameState.phase === GamePhase.ROUND_END ||
      gameState.phase === GamePhase.GAME_END
    ) {
      return;
    }

    const active = gameState.currentPlayer;
    const bot = bots[active];
    if (!bot) return;

    botTimerHandle = scheduler.set(() => {
      botTimerHandle = null;
      if (closed || !gameState) return;
      if (
        gameState.phase === GamePhase.ROUND_END ||
        gameState.phase === GamePhase.GAME_END
      ) {
        return;
      }
      const current = gameState.currentPlayer;
      const currentBot = bots[current];
      if (!currentBot) return;

      const obs = buildObservation(gameState, current, ruleSet);
      const chosen = currentBot.chooseAction(obs, obs.legalActions);
      applyVerifiedAction(current, chosen);
    }, botSpeedMs);
  }

  /**
   * @param {number} playerId
   * @param {Action} action
   * @param {string} [replyToClientId]
   */
  function applyVerifiedAction(playerId, action, replyToClientId) {
    if (!gameState) return;
    const legal = getLegalActions(gameState, ruleSet);
    try {
      const checked = assertLegalChoice(action, legal, `player-${playerId}`);
      const step = applyAction(gameState, checked, ruleSet);
      gameState = step.state;
      emitEvents(step.events);
      emitObservations();
      scheduleBotIfNeeded();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (replyToClientId && replyToClientId !== "host") {
        bridge.send(replyToClientId, NetMessageType.ACTION_REJECTED, { message });
      }
    }
  }

  /** @param {string} name @param {string} clientId */
  function handleJoinRequest(clientId, name) {
    const existing = seats.find((s) => s.clientId === clientId);
    if (existing) {
      existing.connected = true;
      bridge.send(clientId, NetMessageType.JOIN_ACCEPTED, {
        playerId: existing.playerId,
        lobby: getLobbySnapshot(),
      });
      if (status === "in_game" && gameState) {
        const obs = buildObservation(gameState, existing.playerId, ruleSet);
        bridge.send(clientId, NetMessageType.OBSERVATION_UPDATE, { observation: obs });
      }
      emitLobbyUpdate();
      return;
    }

    if (status !== "lobby") {
      bridge.send(clientId, NetMessageType.JOIN_REJECTED, {
        message: "Das Spiel läuft bereits.",
      });
      return;
    }

    if (seats.length >= maxPlayers) {
      bridge.send(clientId, NetMessageType.JOIN_REJECTED, {
        message: `Der Raum ist voll (max. ${maxPlayers} Spieler).`,
      });
      return;
    }

    const cleanName = String(name ?? "").trim().slice(0, 20) || `Spieler ${seats.length + 1}`;
    const newSeat = {
      playerId: seats.length,
      name: cleanName,
      controller: /** @type {SeatController} */ ("human"),
      clientId,
      isHost: false,
      connected: true,
    };
    seats.push(newSeat);

    bridge.send(clientId, NetMessageType.JOIN_ACCEPTED, {
      playerId: newSeat.playerId,
      lobby: getLobbySnapshot(),
    });
    emitLobbyUpdate();
  }

  /** @param {string} clientId */
  function handleLeave(clientId) {
    const idx = seats.findIndex((s) => s.clientId === clientId);
    if (idx === -1) return;

    if (status === "lobby") {
      seats.splice(idx, 1);
      reindexSeats();
      emitLobbyUpdate();
      return;
    }

    // Während einer laufenden Partie übernimmt ein Bot (medium) den Platz,
    // damit das Spiel nicht einfriert.
    const seat = seats[idx];
    seat.connected = false;
    seat.controller = "medium";
    seat.name = `${seat.name} (Bot)`;
    if (gameState) {
      const replacement = createBot("medium", {
        id: `medium#${seat.playerId}`,
        seed: `${gameSeed}:replacement-${seat.playerId}`,
      });
      replacement.reset?.(seat.playerId, gameSeed);
      bots[seat.playerId] = replacement;
    }
    emitLobbyUpdate();
    scheduleBotIfNeeded();
  }

  /** @param {NetEnvelope} envelope */
  function onMessage(envelope) {
    if (closed) return;

    switch (envelope.type) {
      case NetMessageType.JOIN_REQUEST:
        handleJoinRequest(envelope.from, String(envelope.payload.name ?? ""));
        break;

      case NetMessageType.LEAVE:
        handleLeave(envelope.from);
        break;

      case NetMessageType.ACTION_SUBMIT: {
        if (status !== "in_game" || !gameState) {
          bridge.send(envelope.from, NetMessageType.ACTION_REJECTED, {
            message: "Es läuft aktuell keine Partie.",
          });
          return;
        }
        const seat = seats.find((s) => s.clientId === envelope.from && s.connected);
        if (!seat) {
          bridge.send(envelope.from, NetMessageType.ACTION_REJECTED, {
            message: "Unbekannter Client oder kein aktiver Sitz.",
          });
          return;
        }
        const action = /** @type {Action | undefined} */ (envelope.payload.action);
        if (!action || action.playerId !== seat.playerId) {
          bridge.send(envelope.from, NetMessageType.ACTION_REJECTED, {
            message: "Aktion gehört nicht zu deinem Spielerplatz.",
          });
          return;
        }
        applyVerifiedAction(seat.playerId, action, envelope.from);
        break;
      }

      case NetMessageType.RESYNC_REQUEST: {
        const seat = seats.find((s) => s.clientId === envelope.from);
        if (!seat) return;
        bridge.send(envelope.from, NetMessageType.LOBBY_UPDATE, {
          lobby: getLobbySnapshot(),
        });
        if (status === "in_game" && gameState) {
          const obs = buildObservation(gameState, seat.playerId, ruleSet);
          bridge.send(envelope.from, NetMessageType.OBSERVATION_UPDATE, {
            observation: obs,
          });
        }
        break;
      }

      default:
        break;
    }
  }

  const unsubscribe = bridge.onMessage(onMessage);

  return {
    getLobbySnapshot,

    /** @returns {boolean} */
    isInGame: () => status === "in_game",

    /** @param {string} newName */
    setHostName(newName) {
      if (status !== "lobby") return;
      seats[0].name = String(newName ?? "").trim().slice(0, 20) || "Host";
      emitLobbyUpdate();
    },

    /** @param {number} ms */
    setBotSpeedMs(ms) {
      botSpeedMs = Math.max(0, Number(ms) || 0);
      emitLobbyUpdate();
    },

    /** @param {"random" | "easy" | "medium" | "hard"} level */
    addBot(level = "medium") {
      if (status !== "lobby") {
        throw new Error("Bots können nur in der Lobby hinzugefügt werden.");
      }
      if (seats.length >= maxPlayers) {
        throw new Error(`Maximal ${maxPlayers} Spieler erlaubt.`);
      }
      const label = { random: "Zufall", easy: "Leicht", medium: "Mittel", hard: "Stark" }[level];
      seats.push({
        playerId: seats.length,
        name: `Bot ${label} ${seats.length}`,
        controller: level,
        clientId: null,
        isHost: false,
        connected: true,
      });
      emitLobbyUpdate();
    },

    /** @param {number} playerId */
    removeSeat(playerId) {
      if (status !== "lobby") return;
      if (playerId === 0) return;
      const seat = seats.find((s) => s.playerId === playerId);
      if (!seat) return;
      if (seat.clientId && seat.clientId !== "host") {
        bridge.send(seat.clientId, NetMessageType.HOST_CLOSED, {
          message: "Du wurdest vom Host aus der Lobby entfernt.",
        });
      }
      seats = seats.filter((s) => s.playerId !== playerId);
      reindexSeats();
      emitLobbyUpdate();
    },

    /** @param {string} [overrideSeed] */
    startGame(overrideSeed) {
      if (status !== "lobby" && gameState?.phase !== GamePhase.GAME_END) {
        throw new Error("Partie kann nur aus der Lobby oder nach Spielende gestartet werden.");
      }
      ruleSet.validatePlayerCount(seats.length);
      clearBotTimer();

      gameSeed = overrideSeed ?? seedFactory();
      status = "in_game";
      bots = seats.map((seat) => {
        if (seat.controller === "human") return null;
        const bot = createBot(seat.controller, {
          id: `${seat.controller}#${seat.playerId}`,
          seed: `${gameSeed}:seat-${seat.playerId}`,
        });
        bot.reset?.(seat.playerId, gameSeed);
        return bot;
      });

      const created = createGame({
        numPlayers: seats.length,
        seed: gameSeed,
        ruleSet,
      });
      gameState = created.state;

      const lobby = getLobbySnapshot();
      bridge.broadcast(NetMessageType.GAME_STARTED, { lobby });
      options.onLobbyChange?.(lobby);
      emitEvents(created.events);
      emitObservations();
      scheduleBotIfNeeded();
    },

    /** @param {Action} action */
    submitHostAction(action) {
      if (status !== "in_game" || !gameState) {
        throw new Error("Es läuft keine aktive Partie.");
      }
      if (action.playerId !== 0 || seats[0].controller !== "human") {
        throw new Error("Host steuert nur Platz 0.");
      }
      applyVerifiedAction(0, action, "host");
    },

    startNextRound() {
      if (!gameState || gameState.phase !== GamePhase.ROUND_END) {
        throw new Error("Nächste Runde ist nur bei Rundenende möglich.");
      }
      clearBotTimer();
      const next = startNextRound(gameState, ruleSet);
      gameState = next.state;
      emitEvents(next.events);
      emitObservations();
      scheduleBotIfNeeded();
    },

    returnToLobby() {
      clearBotTimer();
      status = "lobby";
      gameState = null;
      bots = [];
      emitLobbyUpdate();
    },

    close() {
      if (closed) return;
      closed = true;
      clearBotTimer();
      unsubscribe();
      bridge.broadcast(NetMessageType.HOST_CLOSED, {
        message: "Der Host hat den Raum geschlossen.",
      });
      bridge.close();
    },
  };
}

/**
 * Erzeugt einen Client-Controller, der sich über eine `SocketBridge` mit einem Host verbindet.
 * @param {{
 *   bridge: SocketBridge,
 *   playerName: string,
 *   onJoined?: (playerId: number, lobby: LobbySnapshot) => void,
 *   onJoinRejected?: (message: string) => void,
 *   onLobbyChange?: (lobby: LobbySnapshot) => void,
 *   onObservation?: (obs: Readonly<PlayerObservation>) => void,
 *   onEvents?: (events: GameEvent[]) => void,
 *   onActionRejected?: (message: string) => void,
 *   onHostClosed?: (message: string) => void,
 * }} options
 */
export function createClientController(options) {
  const { bridge, playerName } = options;
  if (bridge.isHost) {
    throw new Error("Client-Controller benötigt eine Bridge mit `isHost: false`.");
  }

  /** @type {number | null} */
  let myPlayerId = null;
  let closed = false;

  const unsubscribe = bridge.onMessage((envelope) => {
    if (closed) return;

    switch (envelope.type) {
      case NetMessageType.JOIN_ACCEPTED:
        myPlayerId = /** @type {number} */ (envelope.payload.playerId);
        options.onJoined?.(
          myPlayerId,
          /** @type {LobbySnapshot} */ (envelope.payload.lobby),
        );
        break;

      case NetMessageType.JOIN_REJECTED:
        options.onJoinRejected?.(String(envelope.payload.message ?? "Beitritt abgelehnt."));
        break;

      case NetMessageType.LOBBY_UPDATE:
      case NetMessageType.GAME_STARTED:
        options.onLobbyChange?.(/** @type {LobbySnapshot} */ (envelope.payload.lobby));
        break;

      case NetMessageType.OBSERVATION_UPDATE:
        options.onObservation?.(
          /** @type {Readonly<PlayerObservation>} */ (envelope.payload.observation),
        );
        break;

      case NetMessageType.GAME_EVENTS:
        options.onEvents?.(/** @type {GameEvent[]} */ (envelope.payload.events ?? []));
        break;

      case NetMessageType.ACTION_REJECTED:
        options.onActionRejected?.(String(envelope.payload.message ?? "Aktion abgelehnt."));
        break;

      case NetMessageType.HOST_CLOSED:
        options.onHostClosed?.(String(envelope.payload.message ?? "Raum geschlossen."));
        break;

      default:
        break;
    }
  });

  return {
    getPlayerId: () => myPlayerId,

    join() {
      bridge.send("host", NetMessageType.JOIN_REQUEST, { name: playerName });
    },

    /** @param {Action} action */
    submitAction(action) {
      bridge.send("host", NetMessageType.ACTION_SUBMIT, { action });
    },

    requestResync() {
      bridge.send("host", NetMessageType.RESYNC_REQUEST, {});
    },

    leave() {
      if (closed) return;
      bridge.send("host", NetMessageType.LEAVE, {});
      this.close();
    },

    close() {
      if (closed) return;
      closed = true;
      unsubscribe();
      bridge.close();
    },
  };
}
