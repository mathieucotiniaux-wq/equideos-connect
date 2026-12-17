import { useLocalSearchParams } from "expo-router";
import { ConversationView } from "../../../components/conversation-view";

/** Conversation de groupe d'une commande groupée. */
export default function Conversation() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <ConversationView
      endpoint={`/v1/group-orders/${id}/messages`}
      invalidate={[["conversations"], ["group-order", id]]}
      note="Visible uniquement par les participants de cette commande. Restez courtois : un message peut être signalé au service client."
      placeholder="Écrire aux participants…"
      closedNote="La conversation est fermée : cette commande est terminée ou close. L'historique reste consultable."
    />
  );
}
