function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Variable d'environnement manquante : ${name}`);
  return v;
}

export const config = {
  env: process.env.NODE_ENV ?? "development",
  port: Number(process.env.PORT ?? 3000),
  databaseUrl: () => required("DATABASE_URL"),
  databaseOwnerUrl: () => required("DATABASE_OWNER_URL"),
  cookieSecure: process.env.COOKIE_SECURE !== "false",
  corsOrigins: (process.env.CORS_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
  sessionIdleDays: 60,
  /** Adresse de l'app web, pour les liens des courriels. */
  appUrl: process.env.APP_URL ?? "http://localhost:8081",
  /** Serveur d'envoi des courriels ; en local, Mailpit (interface sur http://localhost:8025). Vide : pas d'envoi. */
  smtpUrl: process.env.SMTP_URL ?? (process.env.NODE_ENV === "production" ? "" : "smtp://localhost:1025"),
  mailFrom: process.env.MAIL_FROM ?? "Équidéos Connect <ne-pas-repondre@equideos-connect.local>",
  /** Envoi push par le service Expo ; « false » pour le couper. Le jeton d'accès Expo est facultatif. */
  pushEnabled: process.env.PUSH_ENABLED !== "false",
  expoAccessToken: process.env.EXPO_ACCESS_TOKEN || undefined,
  /** Clé de chiffrement des données privées (32 octets en base64). */
  dataEncryptionKey: process.env.DATA_ENCRYPTION_KEY || undefined,
};
