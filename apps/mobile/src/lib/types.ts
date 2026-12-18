import type { GroupOrderAction, GroupOrderStatus, ParticipationStatus } from "@equideos/shared";

export interface Me {
  email: string;
  status: "pending" | "validated" | "refused" | "suspended" | "banned" | "anonymized";
  roles: string[];
  pseudo: string;
  bio: string | null;
  postalCode: string;
  radiusKm: number;
  /** Ma structure : sport, loisir, élevage, retraite. */
  activities: string[];
  /** Agit pour son activité professionnelle : mention « Professionnel ». */
  professional?: boolean;
  /** Textes juridiques dont la nouvelle version reste à accepter. */
  pendingDocuments?: ("cgu" | "privacy")[];
}

export interface OrderSummary {
  id: string;
  ecCode: string;
  status: GroupOrderStatus;
  commune: string;
  distanceKm: number | null;
  deadline: string;
  zone: string;
  thresholdCents: number;
  totals: { totalCents: number; placedCents: number; paidCents: number };
  participantCount: number;
  me: { status: ParticipationStatus; isInitiator: boolean; isReceiver: boolean } | null;
}

export interface OrderView extends Omit<OrderSummary, "me"> {
  description: string | null;
  receiverLater: boolean;
  participants: { pseudo: string; roles: ("initiator" | "receiver")[]; status: ParticipationStatus; isMe: boolean }[] | null;
  me: (NonNullable<OrderSummary["me"]> & { estimateCents: number; nextReminder: string | null }) | null;
  pendingExtension: { id: string; proposedDeadline: string; message: string | null; myVote: boolean | null } | null;
  pendingProposalForMe: { id: string; role: "receiver" | "initiator" } | null;
  progress: { placedCount: number; paidCount: number };
  allowedActions: GroupOrderAction[];
  conversation: { unread: number; canWrite: boolean } | null;
}

export interface TodoItem {
  kind: "declare_placed" | "declare_paid" | "vote_extension" | "answer_role" | "declare_delivered";
  orderId: string;
  ecCode: string;
  commune: string;
}

export interface MessageView {
  seq: number;
  id: string;
  kind: "text" | "system";
  author: { pseudo: string; isMe: boolean; roles: ("initiator" | "receiver")[] } | null;
  body: string | null;
  hidden: boolean;
  createdAt: string;
}

export interface MessagePage {
  items: MessageView[];
  hasMore: boolean;
  canWrite: boolean;
  lastReadSeq: number;
}

export interface ConversationSummary {
  orderId: string;
  ecCode: string;
  commune: string;
  status: GroupOrderStatus;
  canWrite: boolean;
  unread: number;
  lastMessage: { preview: string | null; system: boolean; at: string } | null;
}

/* Trouver un relais */
import type { RelayAction, RelayExperience, RelayResponseStatus, RelayStatus, RelayTask } from "@equideos/shared";

export interface TrustCounters {
  relaysDone: number;
  helpsResolved: number;
  lateCancellations: number;
}

export interface RelaySummary {
  id: string;
  service: "relay";
  status: RelayStatus;
  tasks: RelayTask[];
  horseCount: number;
  experience: RelayExperience;
  commune: string;
  distanceKm: number | null;
  firstSlotAt: string;
  endsAt: string;
  slotCount: number;
  urgent: boolean;
  me: { isInitiator: boolean; response: RelayResponseStatus | null } | null;
}

export interface RelaySlot {
  id: string;
  startsAt: string;
  endsAt: string;
}

export interface RelayView {
  id: string;
  status: RelayStatus;
  tasks: RelayTask[];
  description: string;
  horseCount: number;
  experience: RelayExperience;
  constraints: string | null;
  commune: string;
  distanceKm: number | null;
  slots: RelaySlot[];
  firstSlotAt: string;
  endsAt: string;
  urgent: boolean;
  initiator: { pseudo: string; professional?: boolean; counters: TrustCounters; isMe: boolean };
  confirmDeadlineAt: string | null;
  cancelReason: string | null;
  doneAt: string | null;
  contested: boolean;
  me: {
    responseId: string;
    status: RelayResponseStatus;
    message: string;
    slotIds: string[] | null;
    needsReview: boolean;
    conversation: { unread: number; canWrite: boolean };
  } | null;
  responses:
    | {
        id: string;
        pseudo: string;
        counters: TrustCounters;
        status: RelayResponseStatus;
        message: string;
        slotIds: string[] | null;
        needsReview: boolean;
        createdAt: string;
        conversation: { unread: number; canWrite: boolean };
      }[]
    | null;
  allowedActions: RelayAction[];
}

export interface RelayConversationSummary {
  relayId: string;
  responseId: string;
  otherPseudo: string;
  commune: string;
  status: RelayStatus;
  isInitiator: boolean;
  canWrite: boolean;
  unread: number;
  lastMessage: { preview: string | null; system: boolean; at: string } | null;
}

export interface PublicProfile {
  pseudo: string;
  bio: string | null;
  commune: string;
  memberSince: string;
  isMe: boolean;
  professional?: boolean;
  counters: TrustCounters;
  reviews: PublicReview[];
}

/* Avis entre membres */
export interface PublicReview {
  id: string;
  service: "relay" | "help" | "adopt_my_foal";
  serviceLabel: string;
  author: string;
  body: string;
  exchangedAt: string;
  publishedAt: string;
  reply: { body: string; at: string } | null;
  canReply: boolean;
  canReport: boolean;
  reported: boolean;
}
export interface PendingReview {
  interactionId: string;
  service: "relay" | "help" | "adopt_my_foal";
  serviceLabel: string;
  subject: { id: string; pseudo: string };
  commune: string;
  endedAt: string;
  deadlineAt: string;
  theyWrote: boolean;
}

/* Se dépanner */
import type { HelpAction, HelpCategory, HelpCloseReason, HelpKind, HelpResponseStatus, HelpStatus, HelpUnit } from "@equideos/shared";

export interface HelpSummary {
  id: string;
  service: "help";
  kind: HelpKind;
  status: HelpStatus;
  closeReason: HelpCloseReason | null;
  category: HelpCategory;
  product: string;
  quantity: number;
  unit: HelpUnit;
  commune: string;
  distanceKm: number | null;
  deadlineAt: string;
  dlc: string | null;
  urgent: boolean;
  exchangeInProgress: boolean;
  responseCount: number | null;
  photo: { url: string } | null;
  me: { isInitiator: boolean; response: HelpResponseStatus | null } | null;
}

export interface HelpView {
  id: string;
  kind: HelpKind;
  status: HelpStatus;
  closeReason: HelpCloseReason | null;
  closeNote: string | null;
  category: HelpCategory;
  product: string;
  quantity: number;
  unit: HelpUnit;
  description: string | null;
  dlc: string | null;
  sealed: boolean;
  urgent: boolean;
  deadlineDay: string;
  deadlineAt: string;
  extended: boolean;
  publishedAt: string | null;
  commune: string;
  distanceKm: number | null;
  exchangeInProgress: boolean;
  photos: { id: string; url: string; width: number; height: number }[];
  initiator: { pseudo: string; professional?: boolean; counters: TrustCounters; isMe: boolean };
  underReview: boolean;
  me: {
    responseId: string;
    status: HelpResponseStatus;
    message: string;
    quantity: number | null;
    conversation: { unread: number; canWrite: boolean };
  } | null;
  responses:
    | {
        id: string;
        pseudo: string;
        counters: TrustCounters;
        status: HelpResponseStatus;
        message: string;
        quantity: number | null;
        createdAt: string;
        conversation: { unread: number; canWrite: boolean };
      }[]
    | null;
  allowedActions: HelpAction[];
}

export interface HelpConversationSummary {
  helpId: string;
  responseId: string;
  otherPseudo: string;
  commune: string;
  kind: HelpKind;
  product: string;
  status: HelpStatus;
  isInitiator: boolean;
  canWrite: boolean;
  unread: number;
  lastMessage: { preview: string | null; system: boolean; at: string } | null;
}

/* Adopt my foal */
import type { FoalAction, FoalKind, FoalResponseStatus, FoalSize, FoalStatus, FoalTravel, FoalTristate } from "@equideos/shared";

export interface FoalSummary {
  id: string;
  service: "adopt_my_foal";
  kind: FoalKind;
  status: FoalStatus;
  size: FoalSize;
  sex: string | null;
  breed: string | null;
  /** Âge du poulain en jours, ou jours depuis la perte pour une poulinière. */
  days: number;
  commune: string;
  distanceKm: number | null;
  deadlineAt: string;
  hasProposal: boolean;
  responseCount: number | null;
  photo: { url: string } | null;
  me: { isInitiator: boolean; response: FoalResponseStatus | null } | null;
}

export interface FoalView {
  id: string;
  kind: FoalKind;
  status: FoalStatus;
  closeNote: string | null;
  eventDate: string;
  days: number;
  sex: "male" | "female" | null;
  size: FoalSize;
  breed: string | null;
  colostrum: FoalTristate | null;
  feeding: string | null;
  vetFollowed: boolean;
  mareAge: number | null;
  lactating: boolean;
  nursedBefore: FoalTristate | null;
  vaccinated: boolean;
  dewormed: boolean;
  travel: FoalTravel;
  maxDistanceKm: number;
  description: string;
  deadlineAt: string;
  publishedAt: string | null;
  matchedAt: string | null;
  commune: string;
  distanceKm: number | null;
  photos: { id: string; url: string; width: number; height: number }[];
  initiator: { pseudo: string; professional?: boolean; counters: TrustCounters; isMe: boolean };
  me: {
    responseId: string;
    status: FoalResponseStatus;
    message: string;
    proposalDeadline: string | null;
    conversation: { unread: number; canWrite: boolean };
  } | null;
  responses:
    | {
        id: string;
        pseudo: string;
        counters: TrustCounters;
        status: FoalResponseStatus;
        message: string;
        createdAt: string;
        proposalDeadline: string | null;
        conversation: { unread: number; canWrite: boolean };
      }[]
    | null;
  allowedActions: FoalAction[];
}

export interface FoalConversationSummary {
  foalId: string;
  responseId: string;
  otherPseudo: string;
  commune: string;
  kind: FoalKind;
  status: FoalStatus;
  isInitiator: boolean;
  canWrite: boolean;
  unread: number;
  lastMessage: { preview: string | null; system: boolean; at: string } | null;
}

export interface ModerationDecision {
  id: string;
  kind: string;
  label: string;
  reason: string;
  decidedAt: string;
  contestDeadlineAt: string;
  canContest: boolean;
  status: "decided" | "contested" | "maintained" | "reversed";
  contest: { at: string; text: string; channel: "app" | "email" | "phone" } | null;
  answer: { at: string; outcome: "maintained" | "reversed"; reason: string } | null;
}
