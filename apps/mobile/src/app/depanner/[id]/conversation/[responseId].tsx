import { Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { ConversationView } from "../../../../components/conversation-view";
import { colors } from "../../../../lib/theme";

/** Conversation privée d'une réponse : l'initiateur et le membre qui répond, personne d'autre. */
export default function HelpConversation() {
  const { id, responseId } = useLocalSearchParams<{ id: string; responseId: string }>();
  const [other, setOther] = useState<string | null>(null);
  return (
    <>
      <Stack.Screen options={{ title: other ? `Avec ${other}` : "Conversation" }} />
      <ConversationView
        endpoint={`/v1/help/${id}/responses/${responseId}/messages`}
        invalidate={[["help-conversations"], ["help-item", id]]}
        note="Conversation privée, à deux. Convenez ici du lieu de remise et de l'éventuelle contrepartie : l'app ne gère ni prix ni paiement. Un message peut être signalé au service client."
        placeholder="Écrire…"
        closedNote="Conversation en lecture seule. L'historique reste consultable."
        mineColor={colors.blueSoft}
        onPage={(p) => setOther(typeof p.otherPseudo === "string" ? p.otherPseudo : null)}
      />
    </>
  );
}
