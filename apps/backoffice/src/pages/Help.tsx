import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import { HELP_CATEGORY_RULES, HELP_CLOSE_REASON_LABELS, HELP_KIND_NOUNS, formatQuantity, type HelpCategory, type HelpCloseReason, type HelpKind, type HelpStatus, type HelpUnit } from "@equideos/shared";
import { API_URL, api } from "../api";
import { Badge, ErrorBox, ReasonAction } from "../components";
import { dateTime } from "../format";

interface HelpRow {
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
  reviewWords: string[];
  reviewed: boolean;
  commune: string;
  initiator: { id: string; pseudo: string };
  createdAt: string;
  deadlineAt: string;
  activeResponses: number;
  photos: string[];
}

const TABS = [
  ["queue", "À vérifier"],
  ["open", "Ouvertes"],
  ["closed", "Fermées"],
] as const;

/**
 * Se dépanner : file de modération. Catégorie « Autre » : publiée seulement après validation (sous 2 jours ouvrés).
 * Mot à vérifier : l'annonce est déjà en ligne, on la valide ou on la retire. Le CRC ne lit pas les conversations.
 */
export function HelpPage() {
  const [params, setParams] = useSearchParams();
  const tab = (params.get("onglet") ?? "queue") as (typeof TABS)[number][0];
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["help", tab], queryFn: () => api<{ items: HelpRow[] }>(`/v1/admin/help?state=${tab}`) });
  const moderate = useMutation({
    mutationFn: (v: { id: string; decision: "approve" | "refuse" | "remove"; reason?: string }) =>
      api(`/v1/admin/help/${v.id}/moderation`, { method: "POST", body: { decision: v.decision, reason: v.reason } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["help"] });
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });

  return (
    <>
      <h1>Se dépanner</h1>
      <div className="tabs" role="tablist">
        {TABS.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "tab active" : "tab"} onClick={() => setParams(k === "queue" ? {} : { onglet: k })}>
            {label}
          </button>
        ))}
      </div>
      <ErrorBox error={q.error ?? moderate.error} />
      {tab === "queue" ? (
        <p className="muted">
          « Autre » : l'annonce attend votre accord pour être publiée. Mot à vérifier : elle est déjà visible ; validez-la ou retirez-la. Un refus ou un retrait exige un
          motif, envoyé au membre. Liste des mots à valider par le juriste.
        </p>
      ) : null}
      {q.data && q.data.items.length === 0 ? <p className="muted">{tab === "queue" ? "Rien à vérifier." : "Aucune annonce."}</p> : null}
      {q.data?.items.map((h) => (
        <article key={h.id} className="card report">
          <header className="row between">
            <span>
              <Badge tone="blue">{HELP_KIND_NOUNS[h.kind]}</Badge> <strong>{h.product}</strong> · {formatQuantity(h.quantity, h.unit)} · {HELP_CATEGORY_RULES[h.category].label}
              {h.urgent ? (
                <>
                  {" "}
                  <Badge tone="red">Urgente</Badge>
                </>
              ) : null}
            </span>
            <span className="small muted">publiée le {dateTime(h.createdAt)}</span>
          </header>
          <p className="small">
            Par <Link to={`/comptes/${h.initiator.id}`}>{h.initiator.pseudo}</Link> · {h.commune} · {h.activeResponses} réponse{h.activeResponses > 1 ? "s" : ""} en cours
            {h.dlc ? ` · DLC ${h.dlc.split("-").reverse().join("/")}` : ""}
            {h.sealed ? " · emballage fermé" : ""}
            {h.status !== "closed" ? ` · jusqu'au ${dateTime(h.deadlineAt)}` : ""}
          </p>
          {h.description ? <blockquote>{h.description}</blockquote> : null}
          {h.photos.length ? (
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              {h.photos.map((u, i) => (
                <a key={u} href={`${API_URL}${u}`} target="_blank" rel="noreferrer">
                  <img src={`${API_URL}${u}`} alt={`Photo ${i + 1}`} style={{ height: 120, borderRadius: 8, border: "1px solid #E3E5E8" }} />
                </a>
              ))}
            </div>
          ) : null}
          {h.reviewWords.length ? (
            <p className="small">
              Mots à vérifier : {h.reviewWords.map((w) => <Badge key={w} tone="orange">{w}</Badge>)} {h.reviewed ? <span className="muted">· vérifiée</span> : null}
            </p>
          ) : null}
          {h.status === "closed" ? (
            <p className="small">
              <Badge>{h.closeReason ? HELP_CLOSE_REASON_LABELS[h.closeReason] : "Fermée"}</Badge> {h.closeNote ?? ""}
            </p>
          ) : (
            <div className="actions">
              {h.status === "pending_review" ? (
                <>
                  <button className="btn" disabled={moderate.isPending} onClick={() => moderate.mutate({ id: h.id, decision: "approve" })}>
                    Publier
                  </button>
                  <ReasonAction label="Refuser" placeholder="Ex. petit matériel, hors des catégories du service" danger busy={moderate.isPending} onSubmit={(reason) => moderate.mutate({ id: h.id, decision: "refuse", reason })} />
                </>
              ) : (
                <>
                  {h.reviewWords.length && !h.reviewed ? (
                    <button className="btn" disabled={moderate.isPending} onClick={() => moderate.mutate({ id: h.id, decision: "approve" })}>
                      Rien à redire
                    </button>
                  ) : null}
                  <ReasonAction label="Retirer l'annonce" placeholder="Ex. produit de soin, interdit dans l'app" danger busy={moderate.isPending} onSubmit={(reason) => moderate.mutate({ id: h.id, decision: "remove", reason })} />
                </>
              )}
            </div>
          )}
        </article>
      ))}
    </>
  );
}
