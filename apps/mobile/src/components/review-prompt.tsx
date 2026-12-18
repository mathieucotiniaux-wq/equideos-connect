import { useQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { formatShortFr } from "@equideos/shared";
import { Button, Card, P } from "./ui";
import { api } from "../lib/api";
import type { PendingReview } from "../lib/types";

/** Sur la fiche d'un échange abouti : rappelle l'avis à laisser tant que les 14 jours ne sont pas passés. */
export function ReviewPrompt({ interactionId, color }: { interactionId: string; color: string }) {
  const q = useQuery({ queryKey: ["reviews-pending"], queryFn: () => api<{ items: PendingReview[] }>("/v1/reviews/pending") });
  const mine = (q.data?.items ?? []).filter((r) => r.interactionId === interactionId);
  if (mine.length === 0) return null;
  return (
    <Card accent={color}>
      <P>
        Échange abouti ! Laissez un avis à {mine.map((r) => r.subject.pseudo).join(", ")} avant le {formatShortFr(new Date(mine[0]!.deadlineAt))}.
      </P>
      <Button label="Laisser un avis" color={color} onPress={() => router.push("/avis")} />
    </Card>
  );
}
