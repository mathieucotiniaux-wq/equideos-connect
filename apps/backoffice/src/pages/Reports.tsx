import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import { api } from "../api";
import { Badge, ErrorBox, ReasonAction } from "../components";
import { dateTime } from "../format";

interface Report {
  id: string;
  createdAt: string;
  reason: string;
  handledAt: string | null;
  decision: string | null;
  message: { id: string; body: string; hidden: boolean; createdAt: string };
  author: { id: string; pseudo: string };
  reporter: string;
  order: { id: string; ecCode: string };
  reportsOnMessage: number;
}

export function ReportsPage() {
  const [params, setParams] = useSearchParams();
  const state = params.get("etat") === "traites" ? "handled" : "open";
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["reports", state], queryFn: () => api<{ items: Report[] }>(`/v1/admin/reports?state=${state}`) });
  const decide = useMutation({
    mutationFn: (v: { id: string; decision: "hide" | "dismiss"; reason: string }) =>
      api(`/v1/admin/reports/${v.id}/decision`, { method: "POST", body: { decision: v.decision, reason: v.reason } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["reports"] });
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
  return (
    <>
      <h1>Signalements</h1>
      <p className="muted">Vous ne voyez que le message signalé, jamais le reste de la conversation.</p>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={state === "open"} className={state === "open" ? "tab active" : "tab"} onClick={() => setParams({})}>
          À traiter
        </button>
        <button role="tab" aria-selected={state === "handled"} className={state === "handled" ? "tab active" : "tab"} onClick={() => setParams({ etat: "traites" })}>
          Traités
        </button>
      </div>
      <ErrorBox error={q.error ?? decide.error} />
      {q.data && q.data.items.length === 0 ? <p className="muted">{state === "open" ? "Aucun signalement à traiter." : "Aucun signalement traité."}</p> : null}
      {q.data?.items.map((r) => (
        <article key={r.id} className="card report">
          <header className="row between">
            <span>
              Signalé par <strong>{r.reporter}</strong> le {dateTime(r.createdAt)} · commande <span className="mono">{r.order.ecCode}</span>
              {r.reportsOnMessage > 1 ? <Badge tone="red">{r.reportsOnMessage} signalements sur ce message</Badge> : null}
            </span>
            {r.decision ? <Badge tone={r.decision === "hidden" ? "red" : "neutral"}>{r.decision === "hidden" ? "Masqué" : "Classé sans suite"}</Badge> : null}
          </header>
          <p className="small">Motif du signalement : {r.reason}</p>
          <blockquote>
            <p className="small muted">
              <Link to={`/comptes/${r.author.id}`}>{r.author.pseudo}</Link>, le {dateTime(r.message.createdAt)}
              {r.message.hidden ? " · masqué" : ""}
            </p>
            {r.message.body}
          </blockquote>
          {!r.handledAt ? (
            <div className="actions">
              <ReasonAction label="Masquer le message" placeholder="Ex. propos insultants" danger busy={decide.isPending} onSubmit={(reason) => decide.mutate({ id: r.id, decision: "hide", reason })} />
              <ReasonAction label="Classer sans suite" placeholder="Ex. désaccord sans propos déplacé" busy={decide.isPending} onSubmit={(reason) => decide.mutate({ id: r.id, decision: "dismiss", reason })} />
            </div>
          ) : null}
        </article>
      ))}
    </>
  );
}
