import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import { api } from "../api";
import { Badge, ErrorBox, ReasonAction } from "../components";
import { dateTime } from "../format";

interface PostReport {
  id: string;
  interactionId: string;
  service: "relay" | "help" | "adopt_my_foal";
  reasonLabel: string;
  note: string | null;
  createdAt: string;
  handledAt: string | null;
  decision: "removed" | "dismissed" | null;
  decisionReason: string | null;
  reporter: string;
  author: { id: string; pseudo: string };
  commune: string;
  title: string | null;
  text: string | null;
  open: boolean;
  canRemove: boolean;
  reports: number;
}

const SERVICE: Record<string, { label: string; tone: "orange" | "green" | "blue" | "teal"; to: string }> = {
  group_order: { label: "Commander ensemble", tone: "orange", to: "/commandes" },
  relay: { label: "Relais", tone: "green", to: "/relais" },
  help: { label: "Dépannage", tone: "blue", to: "/depannage" },
  adopt_my_foal: { label: "Adopt my foal", tone: "teal", to: "/adopt-my-foal" },
};

interface ReviewReport {
  id: string;
  serviceLabel: string;
  service: string;
  body: string;
  reply: string | null;
  reportReason: string;
  reportedAt: string;
  handledAt: string | null;
  decision: "hidden" | "dismissed" | null;
  hiddenReason: string | null;
  author: { id: string; pseudo: string };
  subject: { id: string; pseudo: string };
}

interface Report {
  id: string;
  createdAt: string;
  reason: string;
  handledAt: string | null;
  decision: string | null;
  message: { id: string; body: string; hidden: boolean; createdAt: string };
  author: { id: string; pseudo: string };
  reporter: string;
  service: string;
  order: { id: string; ecCode: string | null };
  reportsOnMessage: number;
}

export function ReportsPage() {
  const [params, setParams] = useSearchParams();
  const state = params.get("etat") === "traites" ? "handled" : "open";
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["reports", state], queryFn: () => api<{ items: Report[] }>(`/v1/admin/reports?state=${state}`) });
  const posts = useQuery({ queryKey: ["post-reports", state], queryFn: () => api<{ items: PostReport[] }>(`/v1/admin/post-reports?state=${state}`) });
  const decidePost = useMutation({
    mutationFn: (v: { id: string; decision: "remove" | "dismiss"; reason: string }) =>
      api(`/v1/admin/post-reports/${v.id}/decision`, { method: "POST", body: { decision: v.decision, reason: v.reason } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["post-reports"] });
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
  const reviews = useQuery({ queryKey: ["review-reports", state], queryFn: () => api<{ items: ReviewReport[] }>(`/v1/admin/review-reports?state=${state}`) });
  const decideReview = useMutation({
    mutationFn: (v: { id: string; decision: "hide" | "dismiss"; reason: string }) =>
      api(`/v1/admin/review-reports/${v.id}/decision`, { method: "POST", body: { decision: v.decision, reason: v.reason } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["review-reports"] });
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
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
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={state === "open"} className={state === "open" ? "tab active" : "tab"} onClick={() => setParams({})}>
          À traiter
        </button>
        <button role="tab" aria-selected={state === "handled"} className={state === "handled" ? "tab active" : "tab"} onClick={() => setParams({ etat: "traites" })}>
          Traités
        </button>
      </div>
      <h2>Annonces signalées</h2>
      <ErrorBox error={posts.error ?? decidePost.error} />
      {posts.data && posts.data.items.length === 0 ? <p className="muted">{state === "open" ? "Aucune annonce signalée à traiter." : "Aucune annonce signalée traitée."}</p> : null}
      {posts.data?.items.map((r) => {
        const svc = SERVICE[r.service]!;
        return (
          <article key={r.id} className="card report">
            <header className="row between">
              <span>
                <Badge tone={svc.tone}>{svc.label}</Badge> Signalée par <strong>{r.reporter}</strong> le {dateTime(r.createdAt)}
                {r.reports > 1 ? <Badge tone="red">{r.reports} signalements sur cette annonce</Badge> : null}
              </span>
              {r.decision ? <Badge tone={r.decision === "removed" ? "red" : "neutral"}>{r.decision === "removed" ? "Annonce retirée" : "Classé sans suite"}</Badge> : null}
            </header>
            <p className="small">
              Motif : <strong>{r.reasonLabel}</strong>
              {r.note ? ` · « ${r.note} »` : ""}
            </p>
            <blockquote>
              <p className="small muted">
                <Link to={`/comptes/${r.author.id}`}>{r.author.pseudo}</Link> · {r.commune}
                {r.open ? "" : " · annonce close"}
              </p>
              {r.title ? <strong>{r.title}</strong> : null}
              {r.text ? <p>{r.text}</p> : null}
            </blockquote>
            {r.handledAt && r.decisionReason ? <p className="small muted">Décision : {r.decisionReason}</p> : null}
            {!r.handledAt ? (
              <div className="actions">
                {r.canRemove ? (
                  <ReasonAction label="Retirer l'annonce" placeholder="Ex. vente déguisée" danger busy={decidePost.isPending} onSubmit={(reason) => decidePost.mutate({ id: r.id, decision: "remove", reason })} />
                ) : r.service === "relay" ? (
                  <p className="small muted">Une demande de relais ne se retire pas d'ici : appelez les membres concernés, puis classez le signalement.</p>
                ) : null}
                <ReasonAction label="Classer sans suite" placeholder="Ex. annonce conforme" busy={decidePost.isPending} onSubmit={(reason) => decidePost.mutate({ id: r.id, decision: "dismiss", reason })} />
              </div>
            ) : null}
          </article>
        );
      })}

      <h2>Avis signalés</h2>
      <p className="muted">Seule la personne visée par un avis peut le signaler. Masquer l'avis prévient son auteur avec votre motif.</p>
      <ErrorBox error={reviews.error ?? decideReview.error} />
      {reviews.data && reviews.data.items.length === 0 ? <p className="muted">{state === "open" ? "Aucun avis signalé à traiter." : "Aucun avis signalé traité."}</p> : null}
      {reviews.data?.items.map((r) => {
        const svc = SERVICE[r.service] ?? SERVICE.relay!;
        return (
          <article key={r.id} className="card report">
            <header className="row between">
              <span>
                <Badge tone={svc.tone}>{r.serviceLabel}</Badge> Signalé par <strong>{r.subject.pseudo}</strong> le {dateTime(r.reportedAt)}
              </span>
              {r.decision ? <Badge tone={r.decision === "hidden" ? "red" : "neutral"}>{r.decision === "hidden" ? "Avis masqué" : "Classé sans suite"}</Badge> : null}
            </header>
            <p className="small">Motif du signalement : {r.reportReason}</p>
            <blockquote>
              <p className="small muted">
                Avis de <Link to={`/comptes/${r.author.id}`}>{r.author.pseudo}</Link> sur <Link to={`/comptes/${r.subject.id}`}>{r.subject.pseudo}</Link>
              </p>
              {r.body}
              {r.reply ? <p className="small muted">Réponse : {r.reply}</p> : null}
            </blockquote>
            {r.handledAt && r.hiddenReason ? <p className="small muted">Motif du masquage : {r.hiddenReason}</p> : null}
            {!r.handledAt ? (
              <div className="actions">
                <ReasonAction label="Masquer l'avis" placeholder="Ex. propos sans lien avec l'échange" danger busy={decideReview.isPending} onSubmit={(reason) => decideReview.mutate({ id: r.id, decision: "hide", reason })} />
                <ReasonAction label="Classer sans suite" placeholder="Ex. avis factuel" busy={decideReview.isPending} onSubmit={(reason) => decideReview.mutate({ id: r.id, decision: "dismiss", reason })} />
              </div>
            ) : null}
          </article>
        );
      })}

      <h2>Messages signalés</h2>
      <p className="muted">Vous ne voyez que le message signalé, jamais le reste de la conversation.</p>
      <ErrorBox error={q.error ?? decide.error} />
      {q.data && q.data.items.length === 0 ? <p className="muted">{state === "open" ? "Aucun message signalé à traiter." : "Aucun message signalé traité."}</p> : null}
      {q.data?.items.map((r) => (
        <article key={r.id} className="card report">
          <header className="row between">
            <span>
              Signalé par <strong>{r.reporter}</strong> le {dateTime(r.createdAt)} · <Badge tone={(SERVICE[r.service] ?? SERVICE.group_order!).tone}>{(SERVICE[r.service] ?? SERVICE.group_order!).label}</Badge>
              {r.order.ecCode ? <> commande <span className="mono">{r.order.ecCode}</span></> : null}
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
