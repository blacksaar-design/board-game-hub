// @ts-check
/**
 * Transport-agnostische Socket-/Nachrichtenbrücke (analog zu den übrigen Hub-Spielen).
 *
 * Unterstützt austauschbare Backends mit einheitlichem Interface:
 * - `createMemoryTransportHub()`: In-Memory-Bus für Tests & lokale Simulationen
 * - `createBroadcastChannelBridge()`: Zero-Config-Mehrspieler zwischen Browser-Tabs
 * - `createCustomAdapterBridge()`: Adapter-Factory für spätere P2P-/WebSocket-Transports (z. B. PeerJS)
 */

/** @enum {string} */
export const NetMessageType = Object.freeze({
  JOIN_REQUEST: "join_request",
  JOIN_ACCEPTED: "join_accepted",
  JOIN_REJECTED: "join_rejected",
  LEAVE: "leave",
  LOBBY_UPDATE: "lobby_update",
  GAME_STARTED: "game_started",
  OBSERVATION_UPDATE: "observation_update",
  GAME_EVENTS: "game_events",
  ACTION_SUBMIT: "action_submit",
  ACTION_REJECTED: "action_rejected",
  NEXT_ROUND: "next_round",
  REMATCH: "rematch",
  RESYNC_REQUEST: "resync_request",
  ERROR: "error",
  HOST_CLOSED: "host_closed",
});

/**
 * @typedef {Object} NetEnvelope
 * @property {string} type - Einer der Werte aus `NetMessageType`.
 * @property {string} from - Absender-`clientId` (oder `"host"`).
 * @property {string} to - Empfänger-`clientId`, `"host"` oder `"*"` (Broadcast).
 * @property {string} roomCode
 * @property {Record<string, unknown>} payload
 */

/**
 * @callback MessageHandler
 * @param {NetEnvelope} envelope
 * @returns {void}
 */

/**
 * @typedef {Object} SocketBridge
 * @property {string} clientId
 * @property {string} roomCode
 * @property {boolean} isHost
 * @property {string} transportName
 * @property {(to: string, type: string, payload?: Record<string, unknown>) => void} send
 * @property {(type: string, payload?: Record<string, unknown>) => void} broadcast
 * @property {(handler: MessageHandler) => () => void} onMessage
 * @property {() => void} close
 */

/**
 * Normalisiert einen Raumcode für eindeutiges Matching.
 * @param {string} roomCode
 * @returns {string}
 */
export function normalizeRoomCode(roomCode) {
  return String(roomCode ?? "").trim().toUpperCase();
}

/**
 * Erzeugt einen lesbaren Raumcode (z. B. `SKY-4821`).
 * @param {() => number} [rngFloat]
 * @returns {string}
 */
export function generateRoomCode(rngFloat) {
  const rand =
    rngFloat ??
    (() => {
      if (typeof globalThis.crypto?.getRandomValues === "function") {
        const arr = new Uint32Array(1);
        globalThis.crypto.getRandomValues(arr);
        return arr[0] / 4294967296;
      }
      return Math.random();
    });
  const digits = Math.floor(rand() * 9000) + 1000;
  return `SKY-${digits}`;
}

/**
 * Erzeugt eine eindeutige Client-ID für Sitzungen.
 * @returns {string}
 */
export function generateClientId() {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `c-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e9).toString(36)}`;
}

/**
 * Klont eine JSON-sichere Nachricht, um gemeinsame Speicherreferenzen zu verhindern
 * (simuliert echte Netzwerk-Serialisierung).
 * @param {NetEnvelope} envelope
 * @returns {NetEnvelope}
 */
function cloneEnvelope(envelope) {
  return JSON.parse(JSON.stringify(envelope));
}

/**
 * In-Memory-Transport-Hub für automatisierte End-to-End-Tests ohne Netzwerk/DOM.
 * Jede Nachricht wird per JSON serialisiert/deserialisiert, genau wie über einen echten Socket.
 */
export function createMemoryTransportHub() {
  /** @type {Map<string, Set<{ clientId: string, handler: MessageHandler }>>} */
  const rooms = new Map();

  /**
   * @param {{ roomCode: string, clientId?: string, isHost?: boolean }} options
   * @returns {SocketBridge}
   */
  function connect(options) {
    const roomCode = normalizeRoomCode(options.roomCode);
    const isHost = Boolean(options.isHost);
    const clientId = isHost ? "host" : (options.clientId ?? generateClientId());
    let closed = false;

    /** @type {Set<MessageHandler>} */
    const handlers = new Set();

    const entry = {
      clientId,
      /** @type {MessageHandler} */
      handler: (envelope) => {
        if (closed) return;
        for (const fn of handlers) {
          fn(envelope);
        }
      },
    };

    let roomSet = rooms.get(roomCode);
    if (!roomSet) {
      roomSet = new Set();
      rooms.set(roomCode, roomSet);
    }
    roomSet.add(entry);

    /**
     * @param {string} to
     * @param {string} type
     * @param {Record<string, unknown>} [payload]
     */
    function deliver(to, type, payload = {}) {
      if (closed) return;
      const peers = rooms.get(roomCode);
      if (!peers) return;
      const envelope = cloneEnvelope({ type, from: clientId, to, roomCode, payload });
      for (const peer of peers) {
        if (peer.clientId === clientId) continue;
        if (to === "*" || peer.clientId === to) {
          peer.handler(cloneEnvelope(envelope));
        }
      }
    }

    return {
      clientId,
      roomCode,
      isHost,
      transportName: "memory",
      send(to, type, payload = {}) {
        deliver(to, type, payload);
      },
      broadcast(type, payload = {}) {
        deliver("*", type, payload);
      },
      onMessage(handler) {
        handlers.add(handler);
        return () => handlers.delete(handler);
      },
      close() {
        if (closed) return;
        closed = true;
        handlers.clear();
        const peers = rooms.get(roomCode);
        if (peers) {
          peers.delete(entry);
          if (peers.size === 0) rooms.delete(roomCode);
        }
      },
    };
  }

  return { connect };
}

/**
 * Prüft, ob `BroadcastChannel` in der aktuellen Umgebung verfügbar ist.
 * @returns {boolean}
 */
export function isBroadcastChannelSupported() {
  return typeof globalThis.BroadcastChannel === "function";
}

/**
 * Erzeugt eine `SocketBridge` über `BroadcastChannel` für Mehrspieler
 * zwischen mehreren Browser-Tabs derselben Origin (funktioniert direkt auf GitHub Pages / localhost).
 * @param {{ roomCode: string, clientId?: string, isHost?: boolean }} options
 * @returns {SocketBridge}
 */
export function createBroadcastChannelBridge(options) {
  if (!isBroadcastChannelSupported()) {
    throw new Error("BroadcastChannel wird von diesem Browser nicht unterstützt.");
  }

  const roomCode = normalizeRoomCode(options.roomCode);
  const isHost = Boolean(options.isHost);
  const clientId = isHost ? "host" : (options.clientId ?? generateClientId());
  const channel = new globalThis.BroadcastChannel(`skyjo-hub:${roomCode}`);
  /** @type {Set<MessageHandler>} */
  const handlers = new Set();
  let closed = false;

  channel.addEventListener("message", (event) => {
    if (closed) return;
    const envelope = /** @type {NetEnvelope} */ (event.data);
    if (!envelope || envelope.roomCode !== roomCode) return;
    if (envelope.from === clientId) return;
    if (envelope.to !== "*" && envelope.to !== clientId) return;
    for (const fn of handlers) {
      fn(envelope);
    }
  });

  /**
   * @param {string} to
   * @param {string} type
   * @param {Record<string, unknown>} [payload]
   */
  function dispatch(to, type, payload = {}) {
    if (closed) return;
    /** @type {NetEnvelope} */
    const envelope = { type, from: clientId, to, roomCode, payload };
    channel.postMessage(envelope);
  }

  return {
    clientId,
    roomCode,
    isHost,
    transportName: "broadcast",
    send(to, type, payload = {}) {
      dispatch(to, type, payload);
    },
    broadcast(type, payload = {}) {
      dispatch("*", type, payload);
    },
    onMessage(handler) {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
    close() {
      if (closed) return;
      closed = true;
      handlers.clear();
      channel.close();
    },
  };
}

/**
 * Factory-Wrapper für externe Transport-Adapter (z. B. PeerJS / WebRTC / WebSocket),
 * damit `HostLogic` niemals direkt an eine Netzwerkbibliothek gekoppelt ist.
 * @param {{
 *   roomCode: string,
 *   clientId?: string,
 *   isHost?: boolean,
 *   transportName: string,
 *   emit: (envelope: NetEnvelope) => void,
 *   subscribe: (onEnvelope: MessageHandler) => () => void,
 *   dispose?: () => void,
 * }} adapter
 * @returns {SocketBridge}
 */
export function createCustomAdapterBridge(adapter) {
  const roomCode = normalizeRoomCode(adapter.roomCode);
  const isHost = Boolean(adapter.isHost);
  const clientId = isHost ? "host" : (adapter.clientId ?? generateClientId());
  /** @type {Set<MessageHandler>} */
  const handlers = new Set();
  let closed = false;

  const unsubscribe = adapter.subscribe((envelope) => {
    if (closed) return;
    if (!envelope || envelope.roomCode !== roomCode) return;
    if (envelope.from === clientId) return;
    if (envelope.to !== "*" && envelope.to !== clientId) return;
    for (const fn of handlers) {
      fn(envelope);
    }
  });

  return {
    clientId,
    roomCode,
    isHost,
    transportName: adapter.transportName,
    send(to, type, payload = {}) {
      if (closed) return;
      adapter.emit({ type, from: clientId, to, roomCode, payload });
    },
    broadcast(type, payload = {}) {
      if (closed) return;
      adapter.emit({ type, from: clientId, to: "*", roomCode, payload });
    },
    onMessage(handler) {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
    close() {
      if (closed) return;
      closed = true;
      handlers.clear();
      unsubscribe();
      adapter.dispose?.();
    },
  };
}
