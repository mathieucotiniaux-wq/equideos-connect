import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router";
import type { AccountStatus } from "@equideos/shared";
import { api } from "../api";
import { Badge, ErrorBox, History, ReasonAction, type HistoryEntry } from "../components";
import { ACCOUNT_STATUS_LABELS, DECISION_LABELS, date, dateTime } from "../format";
import { statusTone, type AccountRow } from "./Accounts";

interface AccountDetail extends AccountRow {
  identity: { lastName: string | null; firstName: string | null; phone: string | null; customerVerified: boolean } | null;
  counts: { orders: number; openReportsAgainst: number; blockedBy: number };
  history: HistoryEntry[];
  allowedDecisions: AccountStatus[];
}

export function AccountDetailPage() {
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["account", id], queryFn: () => api<AccountDetail>(`/v1/admin/accounts/${id}`) });
  const decide = useMutation({
    mutationFn: (v: { status: AccountStatus; reason?: string }) => api<AccountDetail>(`/v1/admin/accounts/${id}/status`, { method: "POST", body: v }),
    onSuccess: (data) => {
      qc.setQueryData(["account", id], data);
      void qc.invalidateQueries({ queryKey: ["accounts"] });
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
  const a = q.data;
  return (
    <>
      <p>
        <Link to="/comptes">← Comptes</Link>
      </p>
      <ErrorBox error={q.error} />
      {a ? (
        <>
          <h1>
            {a.pseudo} <Badge tone={statusTone(a.status)}>{ACCOUNT_STATUS_LABELS[a.status]}</Badge>
          </h1>
          <div className="grid2">
            <section className="card">
              <h2>Compte</h2>
              <dl>
                <dt>E-mail</dt>
                <dd>{a.email}</dd>
                <dt>Commune</dt>
                <dd>
                  {a.commune} · {a.postalCode}
                </dd>
                <dt>Inscription</dt>
                <dd>{dateTime(a.createdAt)}</dd>
                <dt>Validation</dt>
                <dd>{date(a.validatedAt)}</dd>
                <dt>Dernière activité</dt>
                <dd>{dateTime(a.lastActiveAt)}</dd>
                <dt>Identité privée</dt>
                <dd>
                  {a.identity && (a.identity.firstName || a.identity.lastName)
                    ? `${a.identity.firstName ?? ""} ${a.identity.lastName ?? ""}`.trim()
                    : "Non renseignée"}
                  {a.identity?.customerVerified ? <Badge tone="green">Client Équidéos vérifié</Badge> : null}
                </dd>
              </dl>
            </section>
            <section className="card">
              <h2>Activité</h2>
              <dl>
                <dt>Commandes groupées</dt>
                <dd>{a.counts.orders}</dd>
                <dt>Signalements en cours contre ses messages</dt>
                <dd>{a.counts.openReportsAgainst}</dd>
                <dt>Bloqué par</dt>
                <dd>
                  {a.counts.blockedBy} membre{a.counts.blockedBy > 1 ? "s" : ""}
                </dd>
              </dl>
              <h2>Décision</h2>
              <ErrorBox error={decide.error} />
              {a.allowedDecisions.length === 0 ? <p className="muted">Aucune décision possible sur ce compte.</p> : null}
              <div className="actions">
                {a.allowedDecisions.map((s) =>
                  s === "validated" ? (
                    <ReasonAction
                      key={s}
                      label={a.status === "pending" ? "Valider" : "Réactiver"}
                      placeholder="Ex. vérifié par téléphone"
                      optional
                      busy={decide.isPending}
                      onSubmit={(reason) => decide.mutate({ status: s, ...(reason ? { reason } : {}) })}
                    />
                  ) : (
                    <ReasonAction
                      key={s}
                      label={DECISION_LABELS[s] ?? s}
                      placeholder="Ex. adresse e-mail jetable"
                      danger
                      busy={decide.isPending}
                      onSubmit={(reason) => decide.mutate({ status: s, reason })}
                    />
                  ),
                )}
              </div>
            </section>
          </div>
          <section className="card">
            <h2>Journal du compte</h2>
            <History items={a.history} />
          </section>
        </>
      ) : null}
    </>
  );
}
