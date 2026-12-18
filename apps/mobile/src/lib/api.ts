import Constants from "expo-constants";
import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";

/** Adresse de l'API : variable EXPO_PUBLIC_API_URL, sinon app.json (extra.apiUrl). */
export const API_URL: string =
  process.env.EXPO_PUBLIC_API_URL ?? (Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl ?? "http://localhost:3000";

const TOKEN_KEY = "ec_session";
const isWeb = Platform.OS === "web";

/** Sur mobile, le jeton vit dans le coffre sécurisé de l'appareil ; sur le web, dans un cookie HttpOnly posé par l'API. */
export const tokenStore = {
  get: async () => (isWeb ? null : SecureStore.getItemAsync(TOKEN_KEY)),
  set: async (token: string) => {
    if (!isWeb) await SecureStore.setItemAsync(TOKEN_KEY, token);
  },
  clear: async () => {
    if (!isWeb) await SecureStore.deleteItemAsync(TOKEN_KEY);
  },
};

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

const newKey = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

export async function api<T>(path: string, init: { method?: string; body?: unknown; raw?: { body: Blob; type: string } } = {}): Promise<T> {
  const method = init.method ?? "GET";
  const token = await tokenStore.get();
  const headers: Record<string, string> = { accept: "application/json" };
  if (init.body !== undefined) headers["content-type"] = "application/json";
  if (init.raw) headers["content-type"] = init.raw.type;
  if (token) headers.authorization = `Bearer ${token}`;
  if (method === "POST") headers["idempotency-key"] = newKey(); // un double appui ne refait pas l'action
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { method, headers, body: init.raw ? init.raw.body : init.body === undefined ? undefined : JSON.stringify(init.body), credentials: "include" });
  } catch {
    throw new ApiError(0, "NETWORK", "Connexion impossible. Vérifiez votre réseau puis réessayez.");
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const { code = "UNKNOWN", detail = "Une erreur est survenue.", ...rest } = data as { code?: string; detail?: string };
    throw new ApiError(res.status, code, detail, rest);
  }
  return data as T;
}

/** Adresse complète d'une ressource servie par l'API (photos signées). */
export const apiUrl = (path: string) => `${API_URL}${path}`;
