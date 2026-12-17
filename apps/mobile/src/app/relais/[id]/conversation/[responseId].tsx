import { Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { ConversationView } from "../../../../components/conversation-view";
import { colors } from "../../../../lib/theme";

/** Conversation privée d'une réponse : l'initiateur et le candidat, personne d'autre. */
export default function RelayConversation() {
  const { id, responseId } = useLocalSearchParams<{ id: string; responseId: string }>();
  const [other, setOther] = useState<string | null>(null);
  return (
    <>
      <Stack.Screen options={{ title: other ? `Avec ${other}` : "Conversation" }} />
      <ConversationView
        endpoint={`/v1/relays/${id}/responses/${responseId}/messages`}
        invalidate={[["relay-conversations"], ["relay", id]]}
        note="Conversation privée, à deux. Donnez l'adresse et les consignes d'accès seulement une fois le relais confirmé. Un message peut être signalé au service client."
        placeholder="Écrire…"
        closedNote="Conversation en lecture seule. L'historique reste consultable."
        mineColor={colors.greenSoft}
        onPage={(p) => setOther(typeof p.otherPseudo === "string" ? p.otherPseudo : null)}
      />
    </>
  );
}
