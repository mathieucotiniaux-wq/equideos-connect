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
};
