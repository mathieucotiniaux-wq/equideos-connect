import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { formatEuros, GROUP_ORDER_STATUS_LABELS, type GroupOrderStatus } from "@equideos/shared";
import { api } from "../api";
import { Badge, ErrorBox } from "../components";
import { date } from "../format";

export interface OrderRow {
  id: string;
  ecCode: string;
  status: GroupOrderStatus;
  commune: string;
  zone: string;
  thresholdCents: number;
  totals: { totalCents: number; placedCents: number; paidCents: number };
  participantCount: number;
  deadlineAt: string;
  initiator: string;
  receiver: string;
  forcedClosed: boolean;
}

const STATUSES: GroupOrderStatus[] = ["seeking", "franco_reached", "ordering", "completed", "delivered", "terminated", "expired", "cancelled"];
export const orderTone = (s: GroupOrderStatus) =>
  s === "franco_reached" || s === "completed" || s === "delivered" ? "green" : s === "expired" || s === "cancelled" ? "red" : s === "terminated" ? "neutral" : "orange";

export function OrdersPage() {
  const [params, setParams] = useSearchParams();
  const status = params.get("statut") ?? "";
  const [q, setQ] = useState(params.get("q") ?? "");
  const query = new URLSearchParams({ ...(status ? { status } : {}), ...(params.get("q") ? { q: params.get("q")! } : {}) });
  const list = useQuery({ queryKey: ["orders", status, params.get("q")], queryFn: () => api<{ items: OrderRow[] }>(`/v1/admin/group-orders?${query}`) });
  return (
    <>
      <h1>Commandes groupées</h1>
      <form
        className="toolbar"
        onSubmit={(e) => {
          e.preventDefault();
          setParams({ ...(status ? { statut: status } : {}), ...(q ? { q } : {}) });
        }}
      >
        <input type="search" placeholder="Identifiant EC, commune ou code postal" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Rechercher une commande" />
        <select value={status} onChange={(e) => setParams({ ...(e.target.value ? { statut: e.target.value } : {}), ...(q ? { q } : {}) })} aria-label="Statut">
          <option value="">Tous les statuts</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {GROUP_ORDER_STATUS_LABELS[s]}
            </option>
          ))}
        </select>
        <button className="btn">Rechercher</button>
      </form>
      <ErrorBox error={list.error} />
      {list.data && list.data.items.length === 0 ? <p className="muted">Aucune commande.</p> : null}
      {list.data && list.data.items.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              <th>Identifiant</th>
              <th>Commune</th>
              <th>Statut</th>
              <th className="num">Cumul / franco HT</th>
              <th className="num">Participants</th>
              <th>Date limite</th>
              <th>Initiateur · réceptionnaire</th>
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((o) => (
              <tr key={o.id}>
                <td>
                  <Link to={`/commandes/${o.id}`} className="mono">
                    {o.ecCode}
                  </Link>
                </td>
                <td>
                  {o.commune} · {o.zone}
                </td>
                <td>
                  <Badge tone={orderTone(o.status)}>{GROUP_ORDER_STATUS_LABELS[o.status]}</Badge>
                  {o.forcedClosed ? <Badge tone="red">Clôture forcée</Badge> : null}
                </td>
                <td className="num">
                  {formatEuros(o.totals.totalCents)} / {formatEuros(o.thresholdCents)}
                </td>
                <td className="num">{o.participantCount}</td>
                <td>{date(o.deadlineAt)}</td>
                <td>
                  {o.initiator}
                  {o.receiver !== o.initiator ? ` · ${o.receiver}` : ""}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </>
  );
}
