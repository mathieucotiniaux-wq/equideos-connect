/** Règles chiffrées de Commander ensemble (voir la spécification technique). */
export const MAX_ESTIMATE_CENTS = 500_000; // 5 000 € HT par participant (décidé le 17/12/2026)
export const DEADLINE_MIN_DAYS = 3; // date limite au moins 3 jours après la publication
export const DEADLINE_MAX_DAYS = 60; // et au plus 60 jours après la publication
export const MAP_HIDE_AFTER_HOURS = 48; // retrait de la carte 48 h après la date limite
export const AUTO_TERMINATE_DAYS = 7; // « Terminée » 7 jours après la livraison déclarée
export const REMINDER_BEFORE_DAYS = 15; // rappel J-15
export const REMINDER_AFTER_DAYS = 15; // rappel J+15
export const FORCED_CLOSE_AFTER_DAYS = 30; // clôture forcée J+30
export const EXTENSION_REMINDER_HOURS = 48; // rappel de vote 48 h avant la date limite
export const PARIS_TZ = "Europe/Paris";
export const CRC_PHONE = "02\u00a096\u00a028\u00a036\u00a098";
export const EQUIDEOS_URL = "https://www.equideos.fr";
export const MESSAGE_MAX_LENGTH = 2000; // caractères par message de conversation
export const MESSAGE_PAGE_SIZE = 50;
/** Une seule notification « nouveau message » par conversation et par membre dans cette fenêtre. */
export const MESSAGE_NOTIFY_WINDOW_MINUTES = 15;
