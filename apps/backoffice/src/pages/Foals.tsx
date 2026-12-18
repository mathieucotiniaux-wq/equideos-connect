import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import { FOAL_KIND_LABELS, FOAL_STATUS_LABELS, type FoalKind, type FoalStatus } from "@equideos/shared";
import { API_URL, api } from "../api";
import { Badge, ErrorBox, ReasonAction } from "../components";
import { dateTime } from "../format";

interface FoalRow {
  id: string;
  kind: FoalKind;
  status: FoalStatus;
  description: string;
  breed: string | null;
  days: number;
  closeNote: string | null;
  commune: string;
  initiator: { id: string; pseudo: string };
  publishedAt: string | null;
  closedAt: string | null;
  deadlineAt: string;
  responses: number;
  photos: { id: string; url: string }[];
}

const TABS = [
  ["open", "Publiées"],
  ["closed", "Closes"],
] as const;

/**
 * Adopt my foal : annonces publiées et closes. Le service client retire, avec un motif envoyé au membre, une annonce
 * de vente ou qui n'est pas un prêt de nourrice. Il ne lit pas les conversations et ne tranche pas le prêt.
 */
export function FoalsPage() {
  const [params, setParams] = useSearchParams();
  const tab = (params.get("onglet") ?? "open") as (typeof TABS)[number][0];
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["foals", tab], queryFn: () => api<{ items: FoalRow[] }>(`/v1/admin/foals?state=${tab}`) });
  const remove = useMutation({
    mutationFn: (v: { id: string; reason: string }) => api(`/v1/admin/foals/${v.id}/remove`, { method: "POST", body: { reason: v.reason } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["foals"] });
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });

  return (
    <>
      <h1>Adopt my foal</h1>
      <div className="tabs" role="tablist">
        {TABS.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "tab active" : "tab"} onClick={() => setParams(k === "open" ? {} : { onglet: k })}>
            {label}
          </button>
        ))}
      </div>
      <ErrorBox error={q.error ?? remove.error} />
      <p className="muted">
        L'app met en relation un poulain orphelin et une poulinière, puis s'arrête : le prêt se règle entre propriétaires. Les mots de vente sont bloqués à la publication ; retirez toute
        annonce qui n'est pas un prêt de nourrice. Le motif est envoyé au membre.
      </p>
      {q.data && q.data.items.length === 0 ? <p className="muted">Aucune annonce.</p> : null}
      {q.data?.items.map((f) => (
        <article key={f.id} className="card report">
          <header className="row between">
            <span>
              <Badge tone="teal">{FOAL_KIND_LABELS[f.kind]}</Badge>{" "}
              <strong>{f.kind === "orphan" ? `Poulain de ${f.days} jour${f.days > 1 ? "s" : ""}` : `Perte il y a ${f.days} jour${f.days > 1 ? "s" : ""}`}</strong>
              {f.breed ? ` · ${f.breed}` : ""}
              {f.status !== "open" ? <Badge>{FOAL_STATUS_LABELS[f.status]}</Badge> : null}
            </span>
            <span className="small muted">{f.publishedAt ? `publiée le ${dateTime(f.publishedAt)}` : ""}</span>
          </header>
          <p className="small">
            Par <Link to={`/comptes/${f.initiator.id}`}>{f.initiator.pseudo}</Link> · {f.commune} · {f.responses} réponse{f.responses > 1 ? "s" : ""}
            {f.status === "open" ? ` · jusqu'au ${dateTime(f.deadlineAt)}` : f.closedAt ? ` · close le ${dateTime(f.closedAt)}` : ""}
          </p>
          <blockquote>{f.description}</blockquote>
          {f.photos.length ? (
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              {f.photos.map((p, i) => (
                <a key={p.id} href={`${API_URL}${p.url}`} target="_blank" rel="noreferrer">
                  <img src={`${API_URL}${p.url}`} alt={`Photo ${i + 1}`} style={{ height: 120, borderRadius: 8, border: "1px solid #E3E5E8" }} />
                </a>
              ))}
            </div>
          ) : null}
          {f.closeNote ? <p className="small">Motif : {f.closeNote}</p> : null}
          {f.status === "open" ? (
            <div className="actions">
              <ReasonAction label="Retirer l'annonce" placeholder="Ex. annonce de vente, pas un prêt de nourrice" danger busy={remove.isPending} onSubmit={(reason) => remove.mutate({ id: f.id, reason })} />
            </div>
          ) : null}
        </article>
      ))}
    </>
  );
}
