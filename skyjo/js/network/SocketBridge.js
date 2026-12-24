// @ts-check
/**
 * Transport-agnostische Socket-/Nachrichtenbrücke (analog zu den übrigen Hub-Spielen).
 *
 * Unterstützt austauschbare Backends mit einheitlichem Interface:
 * - `createMemoryTransportHub()`: In-Memory-Bus für Tests & lokale Simulationen
 * - `createBroadcastChannelBridge()`: Zero-Config-Mehrspieler zwischen Browser-Tabs
 * - `createPeerJsBridge()`: Geräteübergreifender Online-Mehrspieler (PeerJS / WebRTC)
 * - `createCustomAdapterBridge()`: Adapter-Factory für spätere P2P-/WebSocket-Transports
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
  const cleaned = String(roomCode ?? "").trim().toUpperCase();
  return cleaned.startsWith("SKYJO-HUB-") ? cleaned.slice("SKYJO-HUB-".length) : cleaned;
}

/**
 * Erzeugt die globale PeerJS-Host-ID aus einem kurzen Raumcode, um Kollisionen
 * auf dem öffentlichen PeerJS-Signaling-Server zu vermeiden.
 * @param {string} roomCode
 * @returns {string}
 */
export function getPeerHostId(roomCode) {
  return `SKYJO-HUB-${normalizeRoomCode(roomCode)}`;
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
 * Prüft, ob PeerJS (für geräteübergreifenden Online-Mehrspieler) im Browser geladen ist.
 * @returns {boolean}
 */
export function isPeerJsSupported() {
  return typeof globalThis.Peer === "function";
}

/**
 * Übersetzt PeerJS-Fehlercodes in verständliche deutsche Meldungen.
 * @param {any} err
 * @param {boolean} isHost
 * @returns {string}
 */
function formatPeerError(err, isHost) {
  const type = err?.type ?? "";
  switch (type) {
    case "unavailable-id":
      return "Dieser Raumcode ist bereits vergeben. Bitte versuche es erneut.";
    case "peer-unavailable":
      return "Raum nicht gefunden. Bitte prüfe den Raumcode.";
    case "network":
    case "server-error":
    case "socket-error":
    case "socket-closed":
      return "Keine Verbindung zum P2P-Server möglich. Prüfe deine Internetverbindung.";
    case "webrtc":
      return "Direkte P2P-Verbindung konnte nicht aufgebaut werden.";
    default:
      return isHost
        ? `Raum konnte nicht erstellt werden${type ? ` (${type})` : ""}.`
        : `Verbindung zum Raum fehlgeschlagen${type ? ` (${type})` : ""}.`;
  }
}

/**
 * Erzeugt eine geräteübergreifende `SocketBridge` über PeerJS (WebRTC).
 * Funktioniert analog zu den anderen Hub-Spielen ohne eigenes Backend auf GitHub Pages.
 * @param {{
 *   roomCode: string,
 *   clientId?: string,
 *   isHost?: boolean,
 *   timeoutMs?: number,
 *   peerFactory?: (id?: string) => any,
 *   onDisconnect?: (message: string) => void,
 *   onError?: (message: string) => void,
 * }} options
 * @returns {Promise<SocketBridge>}
 */
export function createPeerJsBridge(options) {
  const PeerCtor = globalThis.Peer;
  const createPeer = options.peerFactory ?? (PeerCtor ? (id) => (id ? new PeerCtor(id) : new PeerCtor()) : null);
  if (!createPeer) {
    return Promise.reject(new Error("PeerJS ist nicht geladen. Bitte Seite neu laden."));
  }

  const roomCode = normalizeRoomCode(options.roomCode);
  const hostPeerId = getPeerHostId(roomCode);
  const isHost = Boolean(options.isHost);
  const clientId = isHost ? "host" : (options.clientId ?? generateClientId());
  const timeoutMs = options.timeoutMs ?? 12000;

  /** @type {Set<MessageHandler>} */
  const handlers = new Set();
  let closed = false;

  /** @param {NetEnvelope} envelope */
  function deliverLocal(envelope) {
    if (closed) return;
    if (!envelope || envelope.roomCode !== roomCode) return;
    if (envelope.from === clientId) return;
    if (envelope.to !== "*" && envelope.to !== clientId) return;
    for (const fn of handlers) {
      fn(envelope);
    }
  }

  if (isHost) {
    /** @type {Map<string, any>} */
    const connectionsByClientId = new Map();
    /** @type {Map<any, string>} */
    const clientIdByConn = new Map();
    /** @type {Set<any>} */
    const activeConnections = new Set();

    return new Promise((resolve, reject) => {
      let settled = false;
      const peer = createPeer(hostPeerId);

      const timer = globalThis.setTimeout(() => {
        if (!settled) {
          settled = true;
          closed = true;
          try {
            peer.destroy();
          } catch {}
          reject(new Error("Zeitüberschreitung beim Erstellen des Online-Raums."));
        }
      }, timeoutMs);

      const cleanupTimer = () => globalThis.clearTimeout(timer);

      peer.on("open", () => {
        if (settled) return;
        settled = true;
        cleanupTimer();

        resolve({
          clientId,
          roomCode,
          isHost: true,
          transportName: "peerjs",
          send(to, type, payload = {}) {
            if (closed) return;
            const conn = connectionsByClientId.get(to);
            if (!conn || !conn.open) return;
            /** @type {NetEnvelope} */
            const envelope = { type, from: clientId, to, roomCode, payload };
            conn.send(envelope);
          },
          broadcast(type, payload = {}) {
            if (closed) return;
            /** @type {NetEnvelope} */
            const envelope = { type, from: clientId, to: "*", roomCode, payload };
            for (const conn of activeConnections) {
              if (conn.open) {
                conn.send(envelope);
              }
            }
          },
          onMessage(handler) {
            handlers.add(handler);
            return () => handlers.delete(handler);
          },
          close() {
            if (closed) return;
            closed = true;
            cleanupTimer();
            handlers.clear();
            for (const conn of activeConnections) {
              try {
                conn.close();
              } catch {}
            }
            activeConnections.clear();
            connectionsByClientId.clear();
            clientIdByConn.clear();
            try {
              peer.destroy();
            } catch {}
          },
        });
      });

      peer.on("connection", (/** @type {any} */ conn) => {
        if (closed) {
          try {
            conn.close();
          } catch {}
          return;
        }
        activeConnections.add(conn);

        conn.on("data", (/** @type {any} */ raw) => {
          if (closed || !raw || typeof raw !== "object") return;
          const envelope = /** @type {NetEnvelope} */ (raw);
          if (envelope.roomCode !== roomCode) return;
          if (!envelope.from || envelope.from === "host") return;

          const boundClientId = clientIdByConn.get(conn);
          if (!boundClientId) {
            const existingConn = connectionsByClientId.get(envelope.from);
            if (existingConn && existingConn !== conn && existingConn.open) {
              // Verhindert Identitäts-Spoofing eines bereits verbundenen Clients.
              return;
            }
            clientIdByConn.set(conn, envelope.from);
            connectionsByClientId.set(envelope.from, conn);
          } else if (envelope.from !== boundClientId) {
            return;
          }

          deliverLocal(envelope);
        });

        conn.on("close", () => {
          activeConnections.delete(conn);
          const boundClientId = clientIdByConn.get(conn);
          clientIdByConn.delete(conn);
          if (boundClientId && connectionsByClientId.get(boundClientId) === conn) {
            connectionsByClientId.delete(boundClientId);
            if (!closed) {
              deliverLocal({
                type: NetMessageType.LEAVE,
                from: boundClientId,
                to: "host",
                roomCode,
                payload: {},
              });
            }
          }
        });
      });

      peer.on("disconnected", () => {
        if (!closed && !peer.destroyed) {
          try {
            peer.reconnect();
          } catch {}
        }
      });

      peer.on("error", (/** @type {any} */ err) => {
        const message = formatPeerError(err, true);
        if (!settled) {
          settled = true;
          cleanupTimer();
          closed = true;
          try {
            peer.destroy();
          } catch {}
          /** @type {Error & { code?: string }} */
          const wrapped = new Error(message);
          wrapped.code = err?.type;
          reject(wrapped);
          return;
        }
        options.onError?.(message);
      });
    });
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let hostClosedNotified = false;
    /** @type {any} */
    let conn = null;
    const peer = createPeer();

    const timer = globalThis.setTimeout(() => {
      if (!settled) {
        settled = true;
        closed = true;
        try {
          conn?.close();
          peer.destroy();
        } catch {}
        reject(new Error("Host konnte nicht erreicht werden. Prüfe den Raumcode."));
      }
    }, timeoutMs);

    const cleanupTimer = () => globalThis.clearTimeout(timer);

    const closeAll = () => {
      if (closed) return;
      closed = true;
      cleanupTimer();
      handlers.clear();
      try {
        conn?.close();
      } catch {}
      try {
        peer.destroy();
      } catch {}
    };

    peer.on("open", () => {
      if (closed || settled) return;
      conn = peer.connect(hostPeerId, { reliable: true });

      conn.on("open", () => {
        if (closed || settled) return;
        settled = true;
        cleanupTimer();

        resolve({
          clientId,
          roomCode,
          isHost: false,
          transportName: "peerjs",
          send(to, type, payload = {}) {
            if (closed || !conn?.open) return;
            /** @type {NetEnvelope} */
            const envelope = { type, from: clientId, to, roomCode, payload };
            conn.send(envelope);
          },
          broadcast(type, payload = {}) {
            if (closed || !conn?.open) return;
            /** @type {NetEnvelope} */
            const envelope = { type, from: clientId, to: "*", roomCode, payload };
            conn.send(envelope);
          },
          onMessage(handler) {
            handlers.add(handler);
            return () => handlers.delete(handler);
          },
          close: closeAll,
        });
      });

      conn.on("data", (/** @type {any} */ raw) => {
        if (closed || !raw || typeof raw !== "object") return;
        const envelope = /** @type {NetEnvelope} */ (raw);
        if (envelope.type === NetMessageType.HOST_CLOSED) {
          hostClosedNotified = true;
        }
        deliverLocal(envelope);
      });

      conn.on("close", () => {
        if (!settled) {
          settled = true;
          cleanupTimer();
          closeAll();
          reject(new Error("Verbindung zum Raum wurde abgebrochen."));
          return;
        }
        if (!closed) {
          const shouldNotify = !hostClosedNotified;
          closeAll();
          if (shouldNotify) {
            options.onDisconnect?.("Die Verbindung zum Host wurde unterbrochen.");
          }
        }
      });

      conn.on("error", (/** @type {any} */ err) => {
        const message = formatPeerError(err, false);
        if (!settled) {
          settled = true;
          cleanupTimer();
          closeAll();
          reject(new Error(message));
          return;
        }
        options.onError?.(message);
      });
    });

    peer.on("error", (/** @type {any} */ err) => {
      const message = formatPeerError(err, false);
      if (!settled) {
        settled = true;
        cleanupTimer();
        closeAll();
        /** @type {Error & { code?: string }} */
        const wrapped = new Error(message);
        wrapped.code = err?.type;
        reject(wrapped);
        return;
      }
      options.onError?.(message);
    });
  });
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
