import { useQuery } from "@tanstack/react-query";
import { Stack, useLocalSearchParams } from "expo-router";
import { LEGAL_DOCUMENTS, type LegalDocument } from "@equideos/shared";
import { Markdown } from "../../components/markdown";
import { ErrorState, Loading, P, Screen, Title } from "../../components/ui";
import { api } from "../../lib/api";

interface LegalText {
  document: LegalDocument;
  title: string;
  version: string;
  markdown: string;
}

/** CGU ou politique de confidentialité, lisibles sans être connecté. */
export default function Legal() {
  const { doc } = useLocalSearchParams<{ doc: string }>();
  const valid = (LEGAL_DOCUMENTS as readonly string[]).includes(doc) ? (doc as LegalDocument) : "cgu";
  const q = useQuery({ queryKey: ["legal", valid], queryFn: () => api<LegalText>(`/v1/legal/${valid}`) });
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorState message={(q.error as Error)?.message ?? "Texte indisponible."} onRetry={() => void q.refetch()} />;
  return (
    <Screen>
      <Stack.Screen options={{ title: q.data.title }} />
      <Title>{q.data.title}</Title>
      <P small muted>Édité par Vital Concept, sous la marque Équidéos · version {q.data.version}</P>
      <Markdown source={q.data.markdown} />
    </Screen>
  );
}
