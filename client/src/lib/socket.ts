import { io, type Socket } from "socket.io-client";
import { API_URL, tokenStore } from "./api";

let socket: Socket | null = null;
let socketToken: string | null = null;

/** One authenticated Socket.IO connection per logged-in session. */
export function getSocket(): Socket | null {
  const token = tokenStore.get();
  if (!token) return null;
  if (socket && socketToken === token) return socket;
  socket?.disconnect();
  socketToken = token;
  socket = io(API_URL || undefined, { auth: { token }, transports: ["websocket", "polling"], reconnectionDelayMax: 5000 });
  return socket;
}

export function closeSocket() {
  socket?.disconnect();
  socket = null;
  socketToken = null;
}
