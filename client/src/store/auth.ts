import { create } from "zustand";
import { api, setUnauthorizedHandler, tokenStore } from "../lib/api";
import { closeSocket } from "../lib/socket";

export type SessionUser =
  | { role: "TEACHER"; id: string; fullName: string; email: string; language: string }
  | { role: "STUDENT"; id: string; fullName: string; avatar: string; classId: string; className: string; username?: string | null };

interface AuthState {
  user: SessionUser | null;
  ready: boolean;
  bootstrap: () => Promise<void>;
  login: (token: string, user: SessionUser) => void;
  logout: () => void;
}

export const useAuth = create<AuthState>((set) => ({
  user: null,
  ready: false,
  bootstrap: async () => {
    if (!tokenStore.get()) return set({ ready: true });
    try {
      const r = await api<{ user: SessionUser }>("/auth/me");
      set({ user: r.user, ready: true });
    } catch {
      tokenStore.clear();
      set({ user: null, ready: true });
    }
  },
  login: (token, user) => {
    tokenStore.set(token);
    closeSocket();
    set({ user });
  },
  logout: () => {
    tokenStore.clear();
    closeSocket();
    set({ user: null });
  },
}));

setUnauthorizedHandler(() => useAuth.getState().logout());
