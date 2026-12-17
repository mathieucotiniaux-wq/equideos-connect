import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, type ReactNode } from "react";
import { api, ApiError } from "./api";

export interface Me {
  email: string;
  pseudo: string;
  status: string;
  roles: string[];
}

interface AuthValue {
  me: Me | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
}

const Ctx = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      try {
        return await api<Me>("/v1/me");
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    retry: false,
  });
  const value: AuthValue = {
    me: q.data ?? null,
    loading: q.isLoading,
    signIn: async (email, password) => {
      await api("/v1/auth/login", { method: "POST", body: { email, password, useCookie: true, deviceLabel: "back-office" } });
      const me = await api<Me>("/v1/me");
      if (!me.roles.includes("crc") && !me.roles.includes("admin")) {
        await api("/v1/auth/logout", { method: "POST" }).catch(() => undefined);
        throw new ApiError(403, "CRC_ONLY", "Ce compte n'a pas accès au back-office.");
      }
      qc.setQueryData(["me"], me);
    },
    signOut: async () => {
      await api("/v1/auth/logout", { method: "POST" }).catch(() => undefined);
      qc.clear();
      qc.setQueryData(["me"], null);
    },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth hors de AuthProvider");
  return v;
}
