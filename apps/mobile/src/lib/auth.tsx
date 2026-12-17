import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { Platform } from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import { api, ApiError, tokenStore } from "./api";
import type { Me } from "./types";

type AuthState = { status: "loading" } | { status: "signedOut" } | { status: "signedIn"; me: Me };

interface AuthContextValue {
  state: AuthState;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: "loading" });
  const queryClient = useQueryClient();

  const refresh = useCallback(async () => {
    try {
      const me = await api<Me>("/v1/me");
      setState({ status: "signedIn", me });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setState({ status: "signedOut" });
      else setState({ status: "signedOut" });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      const res = await api<{ token?: string }>("/v1/auth/login", {
        method: "POST",
        body: { email, password, useCookie: Platform.OS === "web", deviceLabel: Platform.OS },
      });
      if (res.token) await tokenStore.set(res.token);
      await refresh();
    },
    [refresh],
  );

  const signOut = useCallback(async () => {
    await api("/v1/auth/logout", { method: "POST" }).catch(() => undefined);
    await tokenStore.clear();
    queryClient.clear();
    setState({ status: "signedOut" });
  }, [queryClient]);

  return <AuthContext.Provider value={{ state, signIn, signOut, refresh }}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth hors de AuthProvider");
  return ctx;
}
