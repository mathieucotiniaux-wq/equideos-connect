import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router";
import type { AccountStatus } from "@equideos/shared";
import { api } from "../api";
import { Badge, ErrorBox, History, ReasonAction, type HistoryEntry } from "../components";
import { ACCOUNT_STATUS_LABELS, DECISION_LABELS, date, dateTime } from "../format";
import { statusTone, type AccountRow } from "./Accounts";

interface AccountDetail extends AccountRow {
  identity: { lastName: string | null; firstName: string | null; phone: string | null; customerNumber: string | null; customerVerified: boolean } | null;
  counts: { orders: number; openReportsAgainst: number; blockedBy: number; relaysDone: number; helpsResolved: number; lateCancellations: number };
  history: HistoryEntry[];
  allowedDecisions: AccountStatus[];
}

export function AccountDetailPage() {
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["account", id], queryFn: () => api<AccountDetail>(`/v1/admin/accounts/${id}`) });
  const [exporting, setExporting] = useState(false);
  const exportData = async (reason: string) => {
    setExporting(true);
    try {
      const data = await api<unknown>(`/v1/admin/accounts/${id}/export?reason=${encodeURIComponent(reason)}`);
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `export-${q.data?.pseudo ?? id}.json`;
      link.click();
      URL.revokeObjectURL(url);
    } finally {
      setExporting(false);
    }
  };
  const decide = useMutation({
    mutationFn: (v: { status: AccountStatus; reason?: string }) => api<AccountDetail>(`/v1/admin/accounts/${id}/status`, { method: "POST", body: v }),
    onSuccess: (data) => {
      qc.setQueryData(["account", id], data);
      void qc.invalidateQueries({ queryKey: ["accounts"] });
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });
  const customer = useMutation({
    mutationFn: (v: { verified: boolean; reason?: string }) => api<AccountDetail>(`/v1/admin/accounts/${id}/customer`, { method: "POST", body: v }),
    onSuccess: (data) => qc.setQueryData(["account", id], data),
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
          <div className="actions">
            <ReasonAction
              label="Exporter ses données (RGPD)"
              placeholder="Ex. demande d'accès reçue par e-mail le …"
              busy={exporting}
              onSubmit={(reason) => void exportData(reason)}
            />
          </div>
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
                <dt>Statut</dt>
                <dd>{a.professional ? "Professionnel (déclaré par le membre)" : "Particulier"}</dd>
                <dt>Nom</dt>
                <dd>
                  {a.identity && (a.identity.firstName || a.identity.lastName)
                    ? `${a.identity.firstName ?? ""} ${a.identity.lastName ?? ""}`.trim()
                    : "Non renseigné"}
                </dd>
                <dt>Téléphone</dt>
                <dd>{a.identity?.phone ? formatPhone(a.identity.phone) : "Non renseigné"}</dd>
                <dt>N° client Équidéos</dt>
                <dd>
                  {a.identity?.customerNumber ?? "Non renseigné"}{" "}
                  {a.identity?.customerVerified ? <Badge tone="green">Vérifié</Badge> : a.identity?.customerNumber ? <Badge tone="orange">À vérifier</Badge> : null}
                </dd>
              </dl>
              <ErrorBox error={customer.error} />
              {a.identity?.customerNumber ? (
                <div className="actions">
                  {a.identity.customerVerified ? (
                    <ReasonAction
                      key="unverify"
                      label="Retirer la vérification"
                      placeholder="Ex. numéro introuvable dans le fichier client"
                      busy={customer.isPending}
                      onSubmit={(reason) => customer.mutate({ verified: false, reason })}
                    />
                  ) : (
                    <ReasonAction
                      key="verify"
                      label="Confirmer le n° client"
                      placeholder="Ex. vérifié dans le fichier client"
                      optional
                      busy={customer.isPending}
                      onSubmit={(reason) => customer.mutate({ verified: true, ...(reason ? { reason } : {}) })}
                    />
                  )}
                </div>
              ) : null}
              <p className="muted">Ces informations ne sont jamais montrées aux autres membres. Le badge « Client Équidéos » n'ouvre aucun droit.</p>
            </section>
            <section className="card">
              <h2>Activité</h2>
              <dl>
                <dt>Commandes groupées</dt>
                <dd>{a.counts.orders}</dd>
                <dt>Relais réalisés (12 mois)</dt>
                <dd>{a.counts.relaysDone}</dd>
                <dt>Dépannages résolus (12 mois)</dt>
                <dd>{a.counts.helpsResolved}</dd>
                <dt>Annulations de dernière minute (12 mois)</dt>
                <dd>
                  {a.counts.lateCancellations > 0 ? <Link to="/relais?onglet=annulations">{a.counts.lateCancellations}</Link> : 0}
                </dd>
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

/** 0612345678 → 06 12 34 56 78 */
function formatPhone(p: string): string {
  return /^0\d{9}$/.test(p) ? p.replace(/(\d{2})(?=\d)/g, "$1 ") : p;
}
