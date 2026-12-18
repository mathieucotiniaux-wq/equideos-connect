import { Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { ConversationView } from "../../../../components/conversation-view";
import { colors } from "../../../../lib/theme";

/** Conversation privée d'une réponse : l'auteur de l'annonce et le membre qui répond, personne d'autre. */
export default function FoalConversation() {
  const { id, responseId } = useLocalSearchParams<{ id: string; responseId: string }>();
  const [other, setOther] = useState<string | null>(null);
  return (
    <>
      <Stack.Screen options={{ title: other ? `Avec ${other}` : "Conversation" }} />
      <ConversationView
        endpoint={`/v1/foals/${id}/responses/${responseId}/messages`}
        invalidate={[["foal-conversations"], ["foal-item", id]]}
        note="Conversation privée, à deux. Le prêt (transport, vétérinaire, papiers, contrepartie) se règle entre vous, hors de l'app. Un message peut être signalé au service client."
        placeholder="Écrire…"
        closedNote="Conversation en lecture seule. L'historique reste consultable."
        mineColor={colors.tealSoft}
        onPage={(p) => setOther(typeof p.otherPseudo === "string" ? p.otherPseudo : null)}
      />
    </>
  );
}
