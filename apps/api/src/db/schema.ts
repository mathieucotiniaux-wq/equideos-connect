/**
 * Schéma de la base (voir « Base de données » dans la spécification technique).
 * Conventions : uuid v7, dates en timestamptz (UTC), montants en centimes HT, aucune suppression physique.
 * Les déclencheurs et les droits du rôle applicatif sont dans la migration SQL manuelle qui suit la migration générée.
 */
import { sql } from "drizzle-orm";
import {
  bigserial,
  boolean,
  check,
  customType,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import {
  ACCOUNT_ROLES,
  ACCOUNT_STATUSES,
  EXTENSION_STATUSES,
  GROUP_ORDER_STATUSES,
  HELP_CATEGORIES,
  HELP_CLOSE_REASONS,
  HELP_KINDS,
  HELP_RESPONSE_STATUSES,
  HELP_STATUSES,
  HELP_UNITS,
  FOAL_KINDS,
  FOAL_RESPONSE_STATUSES,
  FOAL_STATUSES,
  MAX_ESTIMATE_CENTS,
  PARTICIPATION_STATUSES,
  PROPOSAL_ROLES,
  RELAY_EXPERIENCES,
  RELAY_RESPONSE_STATUSES,
  RELAY_STATUSES,
  SERVICES,
} from "@equideos/shared";
import { uuidv7 } from "../lib/uuid";

const citext = customType<{ data: string }>({ dataType: () => "citext" });
const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });
/** Point géographique calculé par la base depuis lat/lon ; jamais lu directement par le serveur. */
const geographyPoint = customType<{ data: string }>({ dataType: () => "geography(Point,4326)" });

const id = () => uuid("id").primaryKey().$defaultFn(uuidv7);
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const createdAt = () => ts("created_at").notNull().defaultNow();
const pointFrom = (lon: string, lat: string) =>
  geographyPoint("approx_point").generatedAlwaysAs(sql.raw(`ST_SetSRID(ST_MakePoint(${lon}, ${lat}), 4326)::geography`));

export const accountStatus = pgEnum("account_status", ACCOUNT_STATUSES);
export const accountRole = pgEnum("account_role", ACCOUNT_ROLES);
export const serviceType = pgEnum("service_type", SERVICES);
export const groupOrderStatus = pgEnum("group_order_status", GROUP_ORDER_STATUSES);
export const participationStatus = pgEnum("participation_status", PARTICIPATION_STATUSES);
export const proposalRole = pgEnum("proposal_role", PROPOSAL_ROLES);
export const extensionStatus = pgEnum("extension_status", EXTENSION_STATUSES);
export const relayStatus = pgEnum("relay_status", RELAY_STATUSES);
export const relayResponseStatus = pgEnum("relay_response_status", RELAY_RESPONSE_STATUSES);
export const relayExperience = pgEnum("relay_experience", RELAY_EXPERIENCES);
export const helpKind = pgEnum("help_kind", HELP_KINDS);
export const helpStatus = pgEnum("help_status", HELP_STATUSES);
export const helpCloseReason = pgEnum("help_close_reason", HELP_CLOSE_REASONS);
export const helpCategory = pgEnum("help_category", HELP_CATEGORIES);
export const helpUnit = pgEnum("help_unit", HELP_UNITS);
export const helpResponseStatus = pgEnum("help_response_status", HELP_RESPONSE_STATUSES);
export const foalKind = pgEnum("foal_kind", FOAL_KINDS);
export const foalStatus = pgEnum("foal_status", FOAL_STATUSES);
export const foalResponseStatus = pgEnum("foal_response_status", FOAL_RESPONSE_STATUSES);

/* ───────────── Socle commun ───────────── */

export const account = pgTable("account", {
  id: id(),
  email: citext("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  status: accountStatus("status").notNull().default("pending"),
  roles: accountRole("roles").array().notNull().default(sql`'{member}'::account_role[]`),
  adultDeclared: boolean("adult_declared").notNull(),
  newsletter: boolean("newsletter").notNull().default(false),
  lastActiveAt: ts("last_active_at"),
  validatedAt: ts("validated_at"),
  anonymizedAt: ts("anonymized_at"),
  createdAt: createdAt(),
  version: integer("version").notNull().default(1),
});

export const commune = pgTable(
  "commune",
  {
    insee: text("insee").primaryKey(),
    name: text("name").notNull(),
    department: text("department").notNull(),
    postalCodes: text("postal_codes").array().notNull(),
    lat: doublePrecision("lat").notNull(),
    lon: doublePrecision("lon").notNull(),
    centroid: geographyPoint("centroid").generatedAlwaysAs(sql`ST_SetSRID(ST_MakePoint(lon, lat), 4326)::geography`),
  },
  (t) => [index("commune_postal_codes_idx").using("gin", t.postalCodes)],
);

export const profile = pgTable(
  "profile",
  {
    accountId: uuid("account_id").primaryKey().references(() => account.id),
    pseudo: citext("pseudo").notNull().unique(),
    bio: text("bio"),
    avatarKey: text("avatar_key"),
    postalCode: text("postal_code").notNull(),
    communeInsee: text("commune_insee").notNull().references(() => commune.insee),
    lat: doublePrecision("lat").notNull(),
    lon: doublePrecision("lon").notNull(),
    approxPoint: pointFrom("lon", "lat"),
    radiusKm: integer("radius_km").notNull().default(30),
    /** Ma structure : sport, loisir, élevage, retraite (alertes « Poulain orphelin » aux éleveurs). */
    activities: text("activities").array().notNull().default(sql`'{}'::text[]`),
    /** Agit pour son activité professionnelle (éleveur, pension…) : mention « Professionnel » visible des membres. */
    professional: boolean("professional").notNull().default(false),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check("profile_radius_km_check", sql`${t.radiusKm} BETWEEN 5 AND 100`),
    check("profile_activities_check", sql`${t.activities} <@ ARRAY['sport','leisure','breeding','retirement']::text[]`),
    index("profile_point_idx").using("gist", t.approxPoint),
  ],
);

export const privateIdentity = pgTable("private_identity", {
  accountId: uuid("account_id").primaryKey().references(() => account.id),
  lastName: text("last_name"),
  firstName: text("first_name"),
  phone: text("phone"),
  customerNumberEnc: text("customer_number_enc"),
  customerVerifiedAt: ts("customer_verified_at"),
});

export const session = pgTable(
  "session",
  {
    id: id(),
    accountId: uuid("account_id").notNull().references(() => account.id),
    tokenHash: text("token_hash").notNull().unique(),
    deviceLabel: text("device_label"),
    pushToken: text("push_token"),
    createdAt: createdAt(),
    lastUsedAt: ts("last_used_at").notNull().defaultNow(),
    expiresAt: ts("expires_at").notNull(),
    revokedAt: ts("revoked_at"),
  },
  (t) => [index("session_account_idx").on(t.accountId)],
);

/**
 * Archive légale à accès restreint après la fermeture d'un compte (décret n° 2021-1362) :
 * identité 5 ans, coordonnées 1 an. Les champs sont vidés à leur échéance par le job de conservation.
 */
export const legalArchive = pgTable("legal_archive", {
  accountId: uuid("account_id").primaryKey().references(() => account.id),
  closedAt: ts("closed_at").notNull(),
  closedBy: text("closed_by").notNull(),
  lastName: text("last_name"),
  firstName: text("first_name"),
  identityPurgeAt: ts("identity_purge_at").notNull(),
  email: text("email"),
  phone: text("phone"),
  pseudo: text("pseudo"),
  contactPurgeAt: ts("contact_purge_at").notNull(),
});

/** Données techniques de connexion, gardées 1 an (obligation des hébergeurs). */
export const connectionLog = pgTable(
  "connection_log",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    accountId: uuid("account_id").notNull().references(() => account.id),
    at: ts("at").notNull().defaultNow(),
    ip: text("ip"),
    userAgent: text("user_agent"),
  },
  (t) => [index("connection_log_at_idx").on(t.at), index("connection_log_account_idx").on(t.accountId)],
);

export const consent = pgTable("consent", {
  id: id(),
  accountId: uuid("account_id").notNull().references(() => account.id),
  document: text("document").notNull(),
  version: text("version").notNull(),
  acceptedAt: ts("accepted_at").notNull().defaultNow(),
});

export const block = pgTable(
  "block",
  {
    blockerId: uuid("blocker_id").notNull().references(() => account.id),
    blockedId: uuid("blocked_id").notNull().references(() => account.id),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.blockerId, t.blockedId] })],
);

export const auditLog = pgTable(
  "audit_log",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    at: ts("at").notNull().defaultNow(),
    actorId: uuid("actor_id"),
    actorRole: text("actor_role").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id").notNull(),
    action: text("action").notNull(),
    before: jsonb("before"),
    after: jsonb("after"),
    reason: text("reason"),
    requestId: text("request_id"),
  },
  (t) => [index("audit_entity_idx").on(t.entityType, t.entityId)],
);

/* ───────────── Référentiels de franco ───────────── */

export const deliveryZone = pgTable("delivery_zone", {
  id: id(),
  code: text("code").notNull().unique(),
  label: text("label").notNull(),
  active: boolean("active").notNull().default(true),
});

export const francoGridVersion = pgTable("franco_grid_version", {
  id: id(),
  effectiveFrom: ts("effective_from").notNull(),
  effectiveTo: ts("effective_to"),
  note: text("note"),
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
});

export const francoThreshold = pgTable(
  "franco_threshold",
  {
    gridVersionId: uuid("grid_version_id").notNull().references(() => francoGridVersion.id),
    zoneId: uuid("zone_id").notNull().references(() => deliveryZone.id),
    /** null = pas de commande groupée possible dans cette zone (zone 4). */
    thresholdCents: integer("threshold_cents"),
  },
  (t) => [primaryKey({ columns: [t.gridVersionId, t.zoneId] })],
);

export const postalZoneRule = pgTable(
  "postal_zone_rule",
  {
    gridVersionId: uuid("grid_version_id").notNull().references(() => francoGridVersion.id),
    /** Département (« 22 », « 2A ») ou code postal complet (« 22600 ») ; le plus précis l'emporte. */
    prefix: text("prefix").notNull(),
    zoneId: uuid("zone_id").notNull().references(() => deliveryZone.id),
  },
  (t) => [primaryKey({ columns: [t.gridVersionId, t.prefix] })],
);

/* ───────────── Interactions (socle des 4 services) ───────────── */

export const interaction = pgTable(
  "interaction",
  {
    id: id(),
    service: serviceType("service").notNull(),
    initiatorId: uuid("initiator_id").notNull().references(() => account.id),
    /** Statut propre au service ; pour Commander ensemble, voir group_order.status. */
    communeInsee: text("commune_insee").notNull().references(() => commune.insee),
    lat: doublePrecision("lat").notNull(),
    lon: doublePrecision("lon").notNull(),
    approxPoint: pointFrom("lon", "lat"),
    deadlineAt: ts("deadline_at").notNull(),
    createdAt: createdAt(),
    publishedAt: ts("published_at"),
    closedAt: ts("closed_at"),
    /** Textes effacés 12 mois après la clôture (politique de confidentialité). */
    textPurgedAt: ts("text_purged_at"),
    archivedAt: ts("archived_at"),
    version: integer("version").notNull().default(1),
  },
  (t) => [index("interaction_point_idx").using("gist", t.approxPoint), index("interaction_service_deadline_idx").on(t.service, t.deadlineAt)],
);

export const participation = pgTable(
  "participation",
  {
    id: id(),
    interactionId: uuid("interaction_id").notNull().references(() => interaction.id),
    accountId: uuid("account_id").notNull().references(() => account.id),
    status: participationStatus("status").notNull(),
    joinedAt: ts("joined_at").notNull().defaultNow(),
    endedAt: ts("ended_at"),
    endReason: text("end_reason"),
  },
  (t) => [
    uniqueIndex("participation_one_active_idx")
      .on(t.interactionId, t.accountId)
      .where(sql`status IN ('interested', 'placed', 'paid')`),
    index("participation_account_idx").on(t.accountId, t.status),
    index("participation_interaction_idx").on(t.interactionId),
  ],
);

/* ───────────── Commander ensemble ───────────── */

export const groupOrder = pgTable(
  "group_order",
  {
    interactionId: uuid("interaction_id").primaryKey().references(() => interaction.id),
    ecCode: text("ec_code").notNull().unique(),
    status: groupOrderStatus("status").notNull().default("draft"),
    deliveryPostalCode: text("delivery_postal_code").notNull(),
    zoneId: uuid("zone_id").notNull().references(() => deliveryZone.id),
    gridVersionId: uuid("grid_version_id").notNull().references(() => francoGridVersion.id),
    thresholdCents: integer("threshold_cents").notNull(),
    receiverId: uuid("receiver_id").notNull().references(() => account.id),
    receiverLater: boolean("receiver_later").notNull().default(false),
    description: text("description"),
    totalCents: integer("total_cents").notNull().default(0),
    placedCents: integer("placed_cents").notNull().default(0),
    paidCents: integer("paid_cents").notNull().default(0),
    participantCount: integer("participant_count").notNull().default(0),
    francoReachedAt: ts("franco_reached_at"),
    completedAt: ts("completed_at"),
    deliveredAt: ts("delivered_at"),
    terminatedAt: ts("terminated_at"),
    forcedClosedAt: ts("forced_closed_at"),
    cancelReason: text("cancel_reason"),
  },
  (t) => [
    check("group_order_threshold_check", sql`${t.thresholdCents} > 0`),
    check("group_order_totals_check", sql`${t.totalCents} >= 0 AND ${t.placedCents} >= 0 AND ${t.paidCents} >= 0`),
    index("group_order_status_idx").on(t.status),
  ],
);

export const groupOrderParticipation = pgTable(
  "group_order_participation",
  {
    participationId: uuid("participation_id").primaryKey().references(() => participation.id),
    estimateCents: integer("estimate_cents").notNull(),
    placedAt: ts("placed_at"),
    paidAt: ts("paid_at"),
  },
  (t) => [check("gop_estimate_check", sql`${t.estimateCents} > 0 AND ${t.estimateCents} <= ${sql.raw(String(MAX_ESTIMATE_CENTS))}`)],
);

export const roleProposal = pgTable(
  "role_proposal",
  {
    id: id(),
    interactionId: uuid("interaction_id").notNull().references(() => interaction.id),
    role: proposalRole("role").notNull(),
    candidateId: uuid("candidate_id").notNull().references(() => account.id),
    proposedBy: uuid("proposed_by").notNull().references(() => account.id),
    createdAt: createdAt(),
    answer: text("answer"),
    answeredAt: ts("answered_at"),
    revokedAt: ts("revoked_at"),
  },
  (t) => [
    uniqueIndex("role_proposal_one_pending_idx")
      .on(t.interactionId, t.role)
      .where(sql`answer IS NULL AND revoked_at IS NULL`),
    check("role_proposal_answer_check", sql`${t.answer} IS NULL OR ${t.answer} IN ('accepted', 'declined')`),
  ],
);

export const deadlineExtension = pgTable(
  "deadline_extension",
  {
    id: id(),
    interactionId: uuid("interaction_id").notNull().references(() => interaction.id),
    currentDeadlineAt: ts("current_deadline_at").notNull(),
    proposedDeadlineAt: ts("proposed_deadline_at").notNull(),
    message: text("message"),
    status: extensionStatus("status").notNull().default("pending"),
    createdAt: createdAt(),
    decidedAt: ts("decided_at"),
  },
  (t) => [uniqueIndex("deadline_extension_one_pending_idx").on(t.interactionId).where(sql`status = 'pending'`)],
);

export const deadlineExtensionVote = pgTable(
  "deadline_extension_vote",
  {
    extensionId: uuid("extension_id").notNull().references(() => deadlineExtension.id),
    accountId: uuid("account_id").notNull().references(() => account.id),
    accept: boolean("accept").notNull(),
    votedAt: ts("voted_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.extensionId, t.accountId] })],
);

/* ───────────── Notifications ───────────── */

export const notification = pgTable(
  "notification",
  {
    id: id(),
    accountId: uuid("account_id").notNull().references(() => account.id),
    event: text("event").notNull(),
    interactionId: uuid("interaction_id").references(() => interaction.id),
    payload: jsonb("payload").notNull().default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
    readAt: ts("read_at"),
    pushStatus: text("push_status").notNull().default("pending"),
    emailStatus: text("email_status").notNull().default("none"),
    attempts: integer("attempts").notNull().default(0),
    sentAt: ts("sent_at"),
    /** Prochaine tentative d'envoi (réservation par le travailleur, puis attente croissante après un échec). */
    nextAttemptAt: ts("next_attempt_at"),
    lastError: text("last_error"),
    /** Clé anti-doublon : un même rappel n'est jamais envoyé deux fois. */
    dedupeKey: text("dedupe_key").unique(),
  },
  (t) => [index("notification_account_idx").on(t.accountId, t.createdAt), index("notification_pending_idx").on(t.pushStatus), index("notification_outbox_idx").on(t.nextAttemptAt).where(sql`push_status = 'pending' OR email_status = 'pending'`)],
);

export const notificationPreference = pgTable(
  "notification_preference",
  {
    accountId: uuid("account_id").notNull().references(() => account.id),
    service: serviceType("service").notNull(),
    event: text("event").notNull(),
    push: boolean("push").notNull(),
    email: boolean("email").notNull(),
    radiusKm: integer("radius_km"),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.service, t.event] })],
);

/** Réponses mémorisées des actions envoyées avec un en-tête Idempotency-Key. */
export const idempotencyKey = pgTable(
  "idempotency_key",
  {
    accountId: uuid("account_id").notNull().references(() => account.id),
    key: text("key").notNull(),
    route: text("route").notNull(),
    statusCode: integer("status_code").notNull(),
    response: jsonb("response"),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.key] })],
);

/* ───────────── Conversations (socle : une conversation de groupe par interaction) ───────────── */

export const conversation = pgTable(
  "conversation",
  {
    id: id(),
    interactionId: uuid("interaction_id").notNull().references(() => interaction.id),
    /** « group » pour Commander ensemble ; « private » : une conversation à deux par réponse (relais, dépannage). */
    kind: text("kind").notNull().default("group"),
    /** Pour une conversation privée : la participation (réponse) qu'elle accompagne. */
    participationId: uuid("participation_id").references(() => participation.id),
    createdAt: createdAt(),
    lastMessageAt: ts("last_message_at"),
  },
  (t) => [
    uniqueIndex("conversation_one_group_idx").on(t.interactionId).where(sql`kind = 'group'`),
    uniqueIndex("conversation_one_private_idx").on(t.participationId).where(sql`kind = 'private'`),
    check("conversation_kind_check", sql`${t.kind} IN ('group', 'private')`),
    check("conversation_private_check", sql`(${t.kind} = 'private') = (${t.participationId} IS NOT NULL)`),
  ],
);

export const conversationMessage = pgTable(
  "conversation_message",
  {
    id: id(),
    /** Ordre d'arrivée, sert de curseur de pagination. */
    seq: bigserial("seq", { mode: "number" }).notNull().unique(),
    conversationId: uuid("conversation_id").notNull().references(() => conversation.id),
    /** Nul pour un message du système (« Claire_M a rejoint la commande »). */
    authorId: uuid("author_id").references(() => account.id),
    kind: text("kind").notNull().default("text"),
    body: text("body").notNull(),
    createdAt: createdAt(),
    /** Masqué par le CRC après signalement : le texte n'est plus servi, la trace reste. */
    hiddenAt: ts("hidden_at"),
    hiddenBy: uuid("hidden_by").references(() => account.id),
    hiddenReason: text("hidden_reason"),
    /** Texte effacé 12 mois après la fin de l'échange (politique de confidentialité). */
    purgedAt: ts("purged_at"),
  },
  (t) => [
    index("conversation_message_conv_idx").on(t.conversationId, t.seq),
    check("conversation_message_kind_check", sql`${t.kind} IN ('text', 'system')`),
    check("conversation_message_body_check", sql`char_length(${t.body}) BETWEEN 1 AND 2000`),
    check("conversation_message_author_check", sql`(${t.kind} = 'system') = (${t.authorId} IS NULL)`),
  ],
);

export const conversationRead = pgTable(
  "conversation_read",
  {
    conversationId: uuid("conversation_id").notNull().references(() => conversation.id),
    accountId: uuid("account_id").notNull().references(() => account.id),
    lastReadSeq: integer("last_read_seq").notNull().default(0),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.conversationId, t.accountId] })],
);

export const messageReport = pgTable(
  "message_report",
  {
    id: id(),
    messageId: uuid("message_id").notNull().references(() => conversationMessage.id),
    reporterId: uuid("reporter_id").notNull().references(() => account.id),
    reason: text("reason").notNull(),
    createdAt: createdAt(),
    handledAt: ts("handled_at"),
    handledBy: uuid("handled_by").references(() => account.id),
    decision: text("decision"),
  },
  (t) => [
    uniqueIndex("message_report_once_idx").on(t.messageId, t.reporterId),
    index("message_report_open_idx").on(t.createdAt).where(sql`handled_at IS NULL`),
  ],
);

/** Signalement d'une annonce (relais, dépannage, Adopt my foal) par un membre ; traité par le service client. */
export const interactionReport = pgTable(
  "interaction_report",
  {
    id: id(),
    interactionId: uuid("interaction_id").notNull().references(() => interaction.id),
    reporterId: uuid("reporter_id").notNull().references(() => account.id),
    reason: text("reason").notNull(),
    note: text("note"),
    createdAt: createdAt(),
    handledAt: ts("handled_at"),
    handledBy: uuid("handled_by").references(() => account.id),
    /** removed : annonce retirée ; dismissed : classé sans suite. */
    decision: text("decision"),
    decisionReason: text("decision_reason"),
  },
  (t) => [
    uniqueIndex("interaction_report_once_idx").on(t.interactionId, t.reporterId),
    index("interaction_report_open_idx").on(t.createdAt).where(sql`handled_at IS NULL`),
    check("interaction_report_decision_check", sql`${t.decision} IS NULL OR ${t.decision} IN ('removed', 'dismissed')`),
  ],
);

/**
 * Avis entre les deux membres d'un échange abouti (relais réalisé, dépannage résolu, mise en relation Adopt my foal).
 * Texte court sans note. Publié quand les deux ont écrit (published_at) ou à deadline_at ; visible 36 mois.
 */
export const review = pgTable(
  "review",
  {
    id: id(),
    interactionId: uuid("interaction_id").notNull().references(() => interaction.id),
    authorId: uuid("author_id").notNull().references(() => account.id),
    subjectId: uuid("subject_id").notNull().references(() => account.id),
    body: text("body").notNull(),
    createdAt: createdAt(),
    /** Fin de la période d'écriture (fin de l'échange + 14 jours) : l'avis est publié à cette date au plus tard. */
    deadlineAt: ts("deadline_at").notNull(),
    /** Renseigné quand les deux membres ont écrit : publication anticipée. */
    publishedAt: ts("published_at"),
    replyBody: text("reply_body"),
    replyAt: ts("reply_at"),
    reportedAt: ts("reported_at"),
    reportReason: text("report_reason"),
    reportHandledAt: ts("report_handled_at"),
    reportHandledBy: uuid("report_handled_by").references(() => account.id),
    /** hidden : masqué par le CRC ; dismissed : signalement classé sans suite. */
    reportDecision: text("report_decision"),
    hiddenAt: ts("hidden_at"),
    hiddenReason: text("hidden_reason"),
  },
  (t) => [
    uniqueIndex("review_once_idx").on(t.interactionId, t.authorId, t.subjectId),
    index("review_subject_idx").on(t.subjectId),
    index("review_reported_idx").on(t.reportedAt).where(sql`reported_at IS NOT NULL AND report_handled_at IS NULL`),
    check("review_body_check", sql`char_length(${t.body}) BETWEEN 10 AND 300`),
    check("review_reply_check", sql`${t.replyBody} IS NULL OR char_length(${t.replyBody}) BETWEEN 10 AND 300`),
    check("review_not_self_check", sql`${t.authorId} <> ${t.subjectId}`),
    check("review_decision_check", sql`${t.reportDecision} IS NULL OR ${t.reportDecision} IN ('hidden', 'dismissed')`),
  ],
);

/* ───────────── Trouver un relais ───────────── */

export const relayRequest = pgTable(
  "relay_request",
  {
    interactionId: uuid("interaction_id").primaryKey().references(() => interaction.id),
    status: relayStatus("status").notNull().default("published"),
    tasks: text("tasks").array().notNull(),
    description: text("description").notNull(),
    horseCount: integer("horse_count").notNull(),
    experience: relayExperience("experience").notNull(),
    constraints: text("constraints"),
    /** Début du premier créneau actif (copie tenue à jour, pour la carte et les échéances). */
    firstSlotAt: ts("first_slot_at").notNull(),
    warningVersion: text("warning_version").notNull(),
    warningAcceptedAt: ts("warning_accepted_at").notNull(),
    selectedParticipationId: uuid("selected_participation_id").references(() => participation.id),
    selectedAt: ts("selected_at"),
    confirmDeadlineAt: ts("confirm_deadline_at"),
    confirmedAt: ts("confirmed_at"),
    doneAt: ts("done_at"),
    contestedAt: ts("contested_at"),
    contestReason: text("contest_reason"),
    /** Décision du CRC sur la contestation : « upheld » (réalisé maintenu) ou « overturned » (clôturé sans déclaration). */
    contestDecision: text("contest_decision"),
    contestResolvedAt: ts("contest_resolved_at"),
    contestResolvedBy: uuid("contest_resolved_by").references(() => account.id),
    cancelReason: text("cancel_reason"),
    firstResponseAt: ts("first_response_at"),
  },
  (t) => [
    check("relay_horse_count_check", sql`${t.horseCount} BETWEEN 1 AND 10`),
    check("relay_tasks_check", sql`cardinality(${t.tasks}) >= 1`),
    index("relay_request_status_idx").on(t.status),
  ],
);

/** Créneaux d'une demande. Un créneau modifié n'est pas effacé : il est remplacé (removed_at). */
export const relaySlot = pgTable(
  "relay_slot",
  {
    id: id(),
    interactionId: uuid("interaction_id").notNull().references(() => interaction.id),
    startsAt: ts("starts_at").notNull(),
    endsAt: ts("ends_at").notNull(),
    removedAt: ts("removed_at"),
  },
  (t) => [check("relay_slot_order_check", sql`${t.endsAt} > ${t.startsAt}`), index("relay_slot_interaction_idx").on(t.interactionId, t.startsAt)],
);

/** Réponse d'un candidat : complète sa participation (socle). */
export const relayResponse = pgTable(
  "relay_response",
  {
    participationId: uuid("participation_id").primaryKey().references(() => participation.id),
    status: relayResponseStatus("status").notNull().default("sent"),
    message: text("message").notNull(),
    /** Créneaux couverts ; NULL = tous. */
    slotIds: uuid("slot_ids").array(),
    /** La demande a changé depuis la réponse : le candidat la garde, la corrige ou la retire. */
    needsReview: boolean("needs_review").notNull().default(false),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    selectedAt: ts("selected_at"),
    confirmedAt: ts("confirmed_at"),
    endedAt: ts("ended_at"),
    endReason: text("end_reason"),
  },
  (t) => [check("relay_response_message_check", sql`char_length(${t.message}) BETWEEN 10 AND 500`)],
);

/**
 * Annulation ou désistement de dernière minute (moins de 24 h avant le premier créneau) : compté sur le profil public
 * pendant 12 mois, sans sanction. Le CRC peut l'écarter du compteur après contestation (motif tracé).
 */
export const lateCancellation = pgTable(
  "late_cancellation",
  {
    id: id(),
    accountId: uuid("account_id").notNull().references(() => account.id),
    interactionId: uuid("interaction_id").notNull().references(() => interaction.id),
    kind: text("kind").notNull(),
    createdAt: createdAt(),
    voidedAt: ts("voided_at"),
    voidedBy: uuid("voided_by").references(() => account.id),
    voidReason: text("void_reason"),
  },
  (t) => [
    check("late_cancellation_kind_check", sql`${t.kind} IN ('initiator_cancel', 'relay_back_out')`),
    index("late_cancellation_account_idx").on(t.accountId, t.createdAt),
  ],
);

/* ───────────── Se dépanner ───────────── */

/** Annonce de dépannage (demande ou offre) : complète l'interaction du socle. Jamais effacée. */
export const helpPost = pgTable(
  "help_post",
  {
    interactionId: uuid("interaction_id").primaryKey().references(() => interaction.id),
    kind: helpKind("kind").notNull(),
    status: helpStatus("status").notNull(),
    closeReason: helpCloseReason("close_reason"),
    /** Motif choisi à l'annulation (plus besoin, indisponible, autre) ou motif de la modération. */
    closeNote: text("close_note"),
    category: helpCategory("category").notNull(),
    product: text("product").notNull(),
    quantity: doublePrecision("quantity").notNull(),
    unit: helpUnit("unit").notNull(),
    description: text("description"),
    dlc: date("dlc", { mode: "string" }),
    sealed: boolean("sealed").notNull().default(false),
    urgent: boolean("urgent").notNull().default(false),
    /** Dernier jour choisi (heure de Paris) ; l'échéance réelle est interaction.deadline_at (jamais après la DLC). */
    deadlineDay: date("deadline_day", { mode: "string" }).notNull(),
    extendedAt: ts("extended_at"),
    /** Mots à vérifier trouvés à la publication ou à la modification : l'annonce passe dans la file du CRC. */
    reviewWords: text("review_words").array(),
    reviewedAt: ts("reviewed_at"),
    reviewedBy: uuid("reviewed_by").references(() => account.id),
    warningVersion: text("warning_version").notNull(),
    warningAcceptedAt: ts("warning_accepted_at").notNull(),
    firstResponseAt: ts("first_response_at"),
  },
  (t) => [
    check("help_product_check", sql`char_length(${t.product}) BETWEEN 3 AND 80`),
    check("help_quantity_check", sql`${t.quantity} > 0`),
    check("help_closed_check", sql`(${t.status} = 'closed') = (${t.closeReason} IS NOT NULL)`),
    index("help_post_status_idx").on(t.status),
  ],
);

/** Réponse d'un membre à une annonce : complète sa participation (socle). */
export const helpResponse = pgTable(
  "help_response",
  {
    participationId: uuid("participation_id").primaryKey().references(() => participation.id),
    status: helpResponseStatus("status").notNull().default("sent"),
    message: text("message").notNull(),
    quantity: doublePrecision("quantity"),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    retainedAt: ts("retained_at"),
    endedAt: ts("ended_at"),
    endReason: text("end_reason"),
  },
  (t) => [check("help_response_message_check", sql`char_length(${t.message}) BETWEEN 10 AND 500`)],
);

/**
 * Photos d'une offre (3 au plus), réencodées en WebP sans métadonnées. Le contenu est effacé dès que l'offre est fermée
 * (résolue, annulée, expirée ou retirée) : la ligne reste comme trace, sans image (décidé le 18/12/2026).
 */
export const helpPhoto = pgTable(
  "help_photo",
  {
    id: id(),
    interactionId: uuid("interaction_id").notNull().references(() => interaction.id),
    position: integer("position").notNull(),
    data: bytea("data"),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    bytes: integer("bytes").notNull(),
    createdAt: createdAt(),
    removedAt: ts("removed_at"),
    purgedAt: ts("purged_at"),
  },
  (t) => [index("help_photo_interaction_idx").on(t.interactionId, t.position), check("help_photo_purged_check", sql`(${t.purgedAt} IS NULL) OR (${t.data} IS NULL)`)],
);

/* ───────────── Adopt my foal ───────────── */

/**
 * Annonce « Poulain orphelin » ou « Poulinière à prêter » : complète l'interaction du socle. Jamais effacée.
 * L'application s'arrête à la mise en relation (état « matched ») : aucun suivi de l'adoption (décidé le 18/12/2026).
 */
export const foalPost = pgTable(
  "foal_post",
  {
    interactionId: uuid("interaction_id").primaryKey().references(() => interaction.id),
    kind: foalKind("kind").notNull(),
    status: foalStatus("status").notNull().default("open"),
    /** Motif d'annulation choisi, ou motif du retrait par le service client. */
    closeNote: text("close_note"),
    /** Orphelin : date de naissance ; poulinière : date de la mise bas ou de la perte. */
    eventDate: date("event_date", { mode: "string" }).notNull(),
    sex: text("sex"),
    size: text("size").notNull(),
    breed: text("breed"),
    colostrum: text("colostrum"),
    feeding: text("feeding"),
    vetFollowed: boolean("vet_followed").notNull().default(false),
    mareAge: integer("mare_age"),
    lactating: boolean("lactating").notNull().default(false),
    nursedBefore: text("nursed_before"),
    vaccinated: boolean("vaccinated").notNull().default(false),
    dewormed: boolean("dewormed").notNull().default(false),
    travel: text("travel").notNull(),
    maxDistanceKm: integer("max_distance_km").notNull(),
    description: text("description").notNull(),
    extendedCount: integer("extended_count").notNull().default(0),
    matchedResponseId: uuid("matched_response_id").references(() => participation.id),
    matchedAt: ts("matched_at"),
    removedBy: uuid("removed_by").references(() => account.id),
    warningVersion: text("warning_version").notNull(),
    warningAcceptedAt: ts("warning_accepted_at").notNull(),
    firstResponseAt: ts("first_response_at"),
  },
  (t) => [
    check("foal_description_check", sql`char_length(${t.description}) BETWEEN 20 AND 500`),
    check("foal_size_check", sql`${t.size} IN ('small', 'medium', 'large')`),
    check("foal_travel_check", sql`${t.travel} IN ('i_move', 'other_moves', 'both')`),
    check("foal_sex_check", sql`${t.sex} IS NULL OR ${t.sex} IN ('male', 'female')`),
    check("foal_tristate_check", sql`coalesce(${t.colostrum}, 'yes') IN ('yes', 'no', 'unknown') AND coalesce(${t.nursedBefore}, 'yes') IN ('yes', 'no', 'unknown')`),
    check(
      "foal_kind_fields_check",
      sql`(${t.kind} = 'orphan' AND ${t.sex} IS NOT NULL AND ${t.colostrum} IS NOT NULL) OR (${t.kind} = 'mare' AND ${t.lactating} AND ${t.mareAge} IS NOT NULL AND ${t.nursedBefore} IS NOT NULL)`,
    ),
    check("foal_matched_check", sql`(${t.status} = 'matched') = (${t.matchedResponseId} IS NOT NULL)`),
    index("foal_post_status_idx").on(t.status),
  ],
);

/** Réponse d'un membre à une annonce Adopt my foal : complète sa participation (socle). */
export const foalResponse = pgTable(
  "foal_response",
  {
    participationId: uuid("participation_id").primaryKey().references(() => participation.id),
    status: foalResponseStatus("status").notNull().default("sent"),
    message: text("message").notNull(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
    proposedAt: ts("proposed_at"),
    answeredAt: ts("answered_at"),
    endedAt: ts("ended_at"),
    endReason: text("end_reason"),
  },
  (t) => [check("foal_response_message_check", sql`char_length(${t.message}) BETWEEN 10 AND 500`)],
);

/* ───────────── Décisions de modération et contestations ───────────── */

/**
 * Toute décision du service client qui touche un membre (annonce retirée, message ou avis masqué, compte suspendu…).
 * Le membre peut la contester pendant 6 mois ; une autre personne du CRC réexamine et répond avec un motif.
 */
export const moderationDecision = pgTable(
  "moderation_decision",
  {
    id: id(),
    kind: text("kind").notNull(),
    subjectId: uuid("subject_id").notNull().references(() => account.id),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id").notNull(),
    interactionId: uuid("interaction_id").references(() => interaction.id),
    reason: text("reason").notNull(),
    decidedBy: uuid("decided_by").references(() => account.id),
    decidedAt: ts("decided_at").notNull(),
    contestDeadlineAt: ts("contest_deadline_at").notNull(),
    contestedAt: ts("contested_at"),
    contestText: text("contest_text"),
    contestChannel: text("contest_channel"),
    contestRecordedBy: uuid("contest_recorded_by").references(() => account.id),
    resolvedAt: ts("resolved_at"),
    resolvedBy: uuid("resolved_by").references(() => account.id),
    outcome: text("outcome"),
    outcomeReason: text("outcome_reason"),
  },
  (t) => [
    index("moderation_decision_subject_idx").on(t.subjectId),
    index("moderation_decision_open_idx").on(t.contestedAt).where(sql`contested_at IS NOT NULL AND resolved_at IS NULL`),
    check("moderation_channel_check", sql`${t.contestChannel} IS NULL OR ${t.contestChannel} IN ('app', 'email', 'phone')`),
    check("moderation_outcome_check", sql`${t.outcome} IS NULL OR ${t.outcome} IN ('maintained', 'reversed')`),
    check("moderation_contest_check", sql`(${t.contestedAt} IS NULL) = (${t.contestText} IS NULL)`),
    check("moderation_resolved_check", sql`${t.resolvedAt} IS NULL OR (${t.contestedAt} IS NOT NULL AND ${t.outcome} IS NOT NULL)`),
  ],
);
