import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { CONTEST_CHANNEL_LABELS, MODERATION_REVERSAL_EFFECTS, type ContestChannel, type ModerationKind } from "@equideos/shared";
import { api } from "../api";
import { Badge, ErrorBox, ReasonAction } from "../components";
import { dateTime } from "../format";

interface Row {
  id: string;
  kind: ModerationKind;
  label: string;
  reason: string;
  decidedAt: string;
  decidedBy: string | null;
  contestDeadlineAt: string;
  subject: { id: string; pseudo: string | null };
  contest: { at: string; text: string; channel: ContestChannel } | null;
  answer: { at: string; outcome: "maintained" | "reversed"; reason: string; by: string | null } | null;
  ownDecision: boolean;
}

const TABS = [
  { key: "open", label: "Contestations à traiter" },
  { key: "closed", label: "Contestations traitées" },
  { key: "all", label: "Toutes les décisions" },
] as const;

/**
 * Décisions de modération et contestations (CGU, DSA) : chaque retrait, masquage ou suspension est motivé et contestable
 * 6 mois. Une autre personne que celle qui a décidé réexamine ; sa réponse motivée est envoyée au membre.
 */
export function DecisionsPage() {
  const [params, setParams] = useSearchParams();
  const tab = (params.get("onglet") ?? "open") as (typeof TABS)[number]["key"];
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["moderation", tab], queryFn: () => api<{ items: Row[] }>(`/v1/admin/moderation?state=${tab}`) });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["moderation"] });
    void qc.invalidateQueries({ queryKey: ["dashboard"] });
  };
  const decide = useMutation({
    mutationFn: (v: { id: string; outcome: "maintained" | "reversed"; reason: string }) =>
      api(`/v1/admin/moderation/${v.id}/decision`, { method: "POST", body: { outcome: v.outcome, reason: v.reason } }),
    onSuccess: refresh,
  });
  const record = useMutation({
    mutationFn: (v: { id: string; text: string; channel: "email" | "phone" }) =>
      api(`/v1/admin/moderation/${v.id}/contest`, { method: "POST", body: { text: v.text, channel: v.channel } }),
    onSuccess: refresh,
  });
  return (
    <>
      <h1>Décisions et contestations</h1>
      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t.key} role="tab" aria-selected={tab === t.key} className={tab === t.key ? "tab active" : "tab"} onClick={() => setParams(t.key === "open" ? {} : { onglet: t.key })}>
            {t.label}
          </button>
        ))}
      </div>
      <p className="muted">
        Le membre conteste dans l'app pendant 6 mois, ou par téléphone / e-mail : saisissez alors sa contestation depuis « Toutes les décisions ». Une autre personne
        que celle qui a décidé réexamine. Votre réponse et son motif sont envoyés au membre.
      </p>
      <ErrorBox error={q.error ?? decide.error ?? record.error} />
      {q.data && q.data.items.length === 0 ? <p className="muted">{tab === "open" ? "Aucune contestation à traiter." : "Rien pour l'instant."}</p> : null}
      {q.data?.items.map((r) => (
        <article key={r.id} className="card report">
          <header className="row between">
            <span>
              <strong>{r.label}</strong> · <Link to={`/comptes/${r.subject.id}`}>{r.subject.pseudo ?? "Membre supprimé"}</Link>
            </span>
            <span className="small muted">
              décidé le {dateTime(r.decidedAt)} par {r.decidedBy ?? "le système"}
            </span>
          </header>
          <p className="small">Motif de la décision : {r.reason}</p>
          {r.contest ? (
            <blockquote>
              Contestation {CONTEST_CHANNEL_LABELS[r.contest.channel]} le {dateTime(r.contest.at)} : {r.contest.text}
            </blockquote>
          ) : null}
          {r.answer ? (
            <p>
              <Badge tone={r.answer.outcome === "reversed" ? "green" : "neutral"}>{r.answer.outcome === "reversed" ? "Décision annulée" : "Décision maintenue"}</Badge>{" "}
              <span className="small muted">
                le {dateTime(r.answer.at)} par {r.answer.by} : {r.answer.reason}
              </span>
            </p>
          ) : null}
          {r.contest && !r.answer ? (
            r.ownDecision ? (
              <p className="small muted">Vous avez pris cette décision : une autre personne du service client doit la réexaminer.</p>
            ) : (
              <>
                <p className="small muted">Si vous annulez : {MODERATION_REVERSAL_EFFECTS[r.kind]}</p>
                <div className="actions">
                  <ReasonAction label="Maintenir la décision" placeholder="Ex. la photo montre bien un sac ouvert" danger={false} busy={decide.isPending} onSubmit={(reason) => decide.mutate({ id: r.id, outcome: "maintained", reason })} />
                  <ReasonAction label="Annuler la décision" placeholder="Ex. le membre a envoyé une photo du sac fermé" danger busy={decide.isPending} onSubmit={(reason) => decide.mutate({ id: r.id, outcome: "reversed", reason })} />
                </div>
              </>
            )
          ) : null}
          {!r.contest && new Date(r.contestDeadlineAt) > new Date() ? <RecordContest busy={record.isPending} onSubmit={(text, channel) => record.mutate({ id: r.id, text, channel })} /> : null}
        </article>
      ))}
    </>
  );
}

/** Saisie d'une contestation reçue par téléphone ou e-mail. */
function RecordContest({ busy, onSubmit }: { busy: boolean; onSubmit: (text: string, channel: "email" | "phone") => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [channel, setChannel] = useState<"email" | "phone">("phone");
  if (!open)
    return (
      <button className="btn btn-ghost" onClick={() => setOpen(true)}>
        Saisir une contestation reçue par téléphone ou e-mail
      </button>
    );
  return (
    <form
      className="reason-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim().length >= 10) onSubmit(text.trim(), channel);
      }}
    >
      <label>
        Reçue
        <select value={channel} onChange={(e) => setChannel(e.target.value as "email" | "phone")}>
          <option value="phone">par téléphone</option>
          <option value="email">par e-mail</option>
        </select>
      </label>
      <label>
        Ce que dit le membre
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} autoFocus placeholder="Ex. le membre dit n'avoir jamais vendu de médicament" />
      </label>
      <div className="row">
        <button type="submit" className="btn btn-primary" disabled={text.trim().length < 10 || busy}>
          {busy ? "…" : "Enregistrer la contestation"}
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
          Annuler
        </button>
      </div>
    </form>
  );
}
