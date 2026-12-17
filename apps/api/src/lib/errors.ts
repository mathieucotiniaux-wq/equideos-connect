/** Erreur métier renvoyée au format problem+json avec un code stable et un message français. */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export const notFound = () => new AppError(404, "NOT_FOUND", "Cette commande n'existe pas ou n'est plus visible.");
export const forbidden = (message = "Action réservée.") => new AppError(403, "FORBIDDEN", message);
export const unauthorized = () => new AppError(401, "UNAUTHENTICATED", "Connectez-vous pour continuer.");
