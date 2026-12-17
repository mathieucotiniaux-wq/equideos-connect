/**
 * Identifiant EC : 6 caractères faciles à dicter, sans O, 0, I ni 1 (32 symboles).
 * Exemple : EC-7K4P2Q.
 */
export const EC_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const EC_CODE_LENGTH = 6;
const EC_PATTERN = new RegExp(`^EC-[${EC_ALPHABET}]{${EC_CODE_LENGTH}}$`);

/** `randomBytes` doit renvoyer des octets cryptographiquement aléatoires. */
export function generateEcCode(randomBytes: (n: number) => Uint8Array = defaultRandomBytes): string {
  const bytes = randomBytes(EC_CODE_LENGTH);
  let code = "";
  for (const b of bytes) code += EC_ALPHABET.charAt(b % EC_ALPHABET.length); // 256 % 32 = 0 : pas de biais
  return `EC-${code}`;
}

export function isValidEcCode(value: string): boolean {
  return EC_PATTERN.test(value);
}

/** Tolère la saisie « ec 7k4p2q » et la remet en forme. */
export function normalizeEcCode(value: string): string | null {
  const raw = value.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^EC/, "");
  const code = `EC-${raw}`;
  return isValidEcCode(code) ? code : null;
}

function defaultRandomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  globalThis.crypto.getRandomValues(out);
  return out;
}
