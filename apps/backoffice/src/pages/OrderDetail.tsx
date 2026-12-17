import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { formatEuros, GROUP_ORDER_STATUS_LABELS, PARTICIPATION_STATUS_LABELS, type ParticipationStatus } from "@equideos/shared";
import { api } from "../api";
import { Badge, ErrorBox, History, type HistoryEntry } from "../components";
import { date, dateTime } from "../format";
import { orderTone, type OrderRow } from "./Orders";

interface OrderDetail extends OrderRow {
  description: string | null;
  deliveryPostalCode: string;
  cancelReason: string | null;
  participants: {
    accountId: string;
    pseudo: string;
    email: string;
    isInitiator: boolean;
    isReceiver: boolean;
    status: ParticipationStatus;
    estimateCents: number;
    joinedAt: string;
    placedAt: string | null;
    paidAt: string | null;
    endedAt: string | null;
    endReason: string | null;
  }[];
  history: HistoryEntry[];
}

/** Les montants individuels ne s'affichent qu'après un motif de consultation, enregistré au journal. */
export function OrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [draft, setDraft] = useState("");
  const [reason, setReason] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ["order", id, reason],
    queryFn: () => api<OrderDetail>(`/v1/admin/group-orders/${id}?reason=${encodeURIComponent(reason!)}`),
    enabled: reason !== null,
    staleTime: Infinity,
  });
  const o = q.data;
  return (
    <>
      <p>
        <Link to="/commandes">← Commandes groupées</Link>
      </p>
      {reason === null ? (
        <form
          className="card narrow"
          onSubmit={(e) => {
            e.preventDefault();
            if (draft.trim().length >= 5) setReason(draft.trim());
          }}
        >
          <h1>Consulter le détail de la commande</h1>
          <p>Le détail montre les montants de chaque participant. Indiquez pourquoi vous le consultez : le motif est enregistré au journal de la commande.</p>
          <label>
            Motif de la consultation
            <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Ex. regroupement des commandes EC pour la livraison" autoFocus />
          </label>
          <button className="btn btn-primary" disabled={draft.trim().length < 5}>
            Afficher le détail
          </button>
        </form>
      ) : null}
      <ErrorBox error={q.error} />
      {o ? (
        <>
          <h1>
            <span className="mono">{o.ecCode}</span> · {o.commune} <Badge tone={orderTone(o.status)}>{GROUP_ORDER_STATUS_LABELS[o.status]}</Badge>
          </h1>
          <p className="muted small">Consultation enregistrée au journal : « {reason} ».</p>
          <div className="grid2">
            <section className="card">
              <h2>Commande</h2>
              <dl>
                <dt>Zone · livraison</dt>
                <dd>
                  {o.zone} · {o.deliveryPostalCode}
                </dd>
                <dt>Cumul HT</dt>
                <dd>
                  {formatEuros(o.totals.totalCents)} / {formatEuros(o.thresholdCents)} (passées {formatEuros(o.totals.placedCents)}, réglées {formatEuros(o.totals.paidCents)})
                </dd>
                <dt>Date limite</dt>
                <dd>{date(o.deadlineAt)}</dd>
                <dt>Initiateur · réceptionnaire</dt>
                <dd>
                  {o.initiator} · {o.receiver}
                </dd>
                {o.description ? (
                  <>
                    <dt>Description</dt>
                    <dd>{o.description}</dd>
                  </>
                ) : null}
                {o.cancelReason ? (
                  <>
                    <dt>Motif d'annulation</dt>
                    <dd>{o.cancelReason}</dd>
                  </>
                ) : null}
              </dl>
            </section>
          </div>
          <section className="card">
            <h2>Participants</h2>
            <table className="table">
              <thead>
                <tr>
                  <th>Pseudo</th>
                  <th>E-mail</th>
                  <th>Statut</th>
                  <th className="num">Montant HT</th>
                  <th>Inscrit</th>
                  <th>Passée</th>
                  <th>Réglée</th>
                </tr>
              </thead>
              <tbody>
                {o.participants.map((p) => (
                  <tr key={p.accountId + p.joinedAt}>
                    <td>
                      <Link to={`/comptes/${p.accountId}`}>{p.pseudo}</Link>
                      {p.isInitiator ? <Badge>Initiateur</Badge> : null}
                      {p.isReceiver ? <Badge>Réceptionnaire</Badge> : null}
                    </td>
                    <td>{p.email}</td>
                    <td>
                      {PARTICIPATION_STATUS_LABELS[p.status]}
                      {p.endReason && !["withdrawn"].includes(p.endReason) ? <span className="muted small"> ({p.endReason})</span> : null}
                    </td>
                    <td className="num">{formatEuros(p.estimateCents)}</td>
                    <td>{date(p.joinedAt)}</td>
                    <td>{p.placedAt ? dateTime(p.placedAt) : "—"}</td>
                    <td>{p.paidAt ? dateTime(p.paidAt) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <section className="card">
            <h2>Journal de la commande</h2>
            <History items={o.history} />
          </section>
        </>
      ) : null}
    </>
  );
}
