import type { GroupOrderAction, GroupOrderStatus, ParticipationStatus } from "@equideos/shared";

export interface Me {
  email: string;
  status: "pending" | "validated" | "refused" | "suspended" | "banned" | "anonymized";
  roles: string[];
  pseudo: string;
  bio: string | null;
  postalCode: string;
  radiusKm: number;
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
