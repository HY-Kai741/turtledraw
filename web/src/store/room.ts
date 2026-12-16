import { create } from "zustand";
import { RoomSocket, type ConnectionState } from "@/lib/ws";
import { clearIdentity, saveIdentity, type RoomIdentity } from "@/lib/storage";
import type { ClientMessage, RoomState } from "@/lib/types";

export interface ConnectCallbacks {
  onError?: (code: string, message: string, line?: number, column?: number) => void;
  onKicked?: (reason: string) => void;
  /** Terminal close (4401/4404/4409) or -1 when reconnection is exhausted. */
  onTerminal?: (code: number) => void;
  onOpen?: () => void;
}

interface RoomStore {
  room: RoomState | null;
  identity: RoomIdentity | null;
  connState: ConnectionState;
  serverOffset: number;
  lastGuess: { correct: boolean; text: string } | null;
  socket: RoomSocket | null;

  setIdentity: (identity: RoomIdentity | null) => void;
  connect: (identity: RoomIdentity, cb?: ConnectCallbacks) => void;
  disconnect: () => void;
  leave: () => void;
  send: (msg: ClientMessage) => void;
  reset: () => void;
  setLastGuess: (value: { correct: boolean; text: string } | null) => void;
  /** Local wall clock adjusted to server time. */
  serverNow: () => number;
}

export const useRoomStore = create<RoomStore>((set, get) => ({
  room: null,
  identity: null,
  connState: "closed",
  serverOffset: 0,
  lastGuess: null,
  socket: null,

  setIdentity: (identity) => {
    if (identity) saveIdentity(identity);
    set({ identity });
  },

  connect: (identity, cb) => {
    const existing = get().socket;
    if (existing) existing.close();
    saveIdentity(identity);
    const socket = new RoomSocket(identity.code, identity.playerId, identity.token, {
      onState: (msg) => {
        set({
          room: msg.state,
          serverOffset: msg.serverTime - Date.now(),
          identity: get().identity ?? identity,
        });
      },
      onGuessResult: (correct, text) => set({ lastGuess: { correct, text } }),
      onError: (code, message, line, column) => cb?.onError?.(code, message, line, column),
      onKicked: (reason) => cb?.onKicked?.(reason),
      onTerminal: (code) => cb?.onTerminal?.(code),
      onConnState: (connState) => set({ connState }),
      onOpen: () => cb?.onOpen?.(),
    });
    set({ socket, identity, connState: "connecting", serverOffset: 0, lastGuess: null });
    socket.connect();
  },

  disconnect: () => {
    const socket = get().socket;
    if (socket) socket.close();
    set({ socket: null, connState: "closed" });
  },

  leave: () => {
    const socket = get().socket;
    if (socket) {
      socket.send({ type: "leave_room" });
      socket.close();
    }
    const identity = get().identity;
    if (identity) clearIdentity(identity.code);
    set({ socket: null, connState: "closed", room: null, identity: null, lastGuess: null });
  },

  send: (msg) => {
    get().socket?.send(msg);
  },

  reset: () => {
    const socket = get().socket;
    if (socket) socket.close();
    set({ room: null, connState: "closed", serverOffset: 0, lastGuess: null, socket: null });
  },

  setLastGuess: (value) => set({ lastGuess: value }),

  serverNow: () => Date.now() + get().serverOffset,
}));

// ---- Derived selectors ----

export function selectSelf(room: RoomState | null, playerId: string | null) {
  if (!room || !playerId) return null;
  return room.players.find((p) => p.id === playerId) ?? null;
}

export function isSelfDrawer(room: RoomState | null, playerId: string | null): boolean {
  if (!room || !room.round || !playerId) return false;
  return room.round.drawerId === playerId;
}
