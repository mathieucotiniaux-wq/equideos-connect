import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import type { AccountStatus } from "@equideos/shared";
import { api } from "../api";
import { Badge, ErrorBox } from "../components";
import { ACCOUNT_STATUS_LABELS, date } from "../format";

export interface AccountRow {
  id: string;
  email: string;
  pseudo: string;
  status: AccountStatus;
  roles: string[];
  commune: string;
  postalCode: string;
  createdAt: string;
  validatedAt: string | null;
  lastActiveAt: string | null;
  professional?: boolean;
}

const TABS: [AccountStatus | "", string][] = [
  ["pending", "En attente"],
  ["validated", "Validés"],
  ["suspended", "Suspendus"],
  ["refused", "Refusés"],
  ["", "Tous"],
];

export const statusTone = (s: AccountStatus) => (s === "validated" ? "green" : s === "pending" ? "orange" : s === "suspended" || s === "banned" || s === "refused" ? "red" : "neutral");

export function AccountsPage() {
  const [params, setParams] = useSearchParams();
  const status = (params.get("statut") ?? "pending") as AccountStatus | "";
  const [q, setQ] = useState(params.get("q") ?? "");
  const query = new URLSearchParams({ ...(status ? { status } : {}), ...(params.get("q") ? { q: params.get("q")! } : {}) });
  const list = useQuery({ queryKey: ["accounts", status, params.get("q")], queryFn: () => api<{ items: AccountRow[] }>(`/v1/admin/accounts?${query}`) });
  return (
    <>
      <h1>Comptes</h1>
      <div className="toolbar">
        <div className="tabs" role="tablist">
          {TABS.map(([s, label]) => (
            <button key={label} role="tab" aria-selected={status === s} className={status === s ? "tab active" : "tab"} onClick={() => setParams({ statut: s, ...(q ? { q } : {}) })}>
              {label}
            </button>
          ))}
        </div>
        <form
          className="search"
          onSubmit={(e) => {
            e.preventDefault();
            setParams({ statut: status, ...(q ? { q } : {}) });
          }}
        >
          <input type="search" placeholder="Pseudo, e-mail ou code postal" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Rechercher un compte" />
          <button className="btn">Rechercher</button>
        </form>
      </div>
      <ErrorBox error={list.error} />
      {list.data && list.data.items.length === 0 ? <p className="muted">Aucun compte.</p> : null}
      {list.data && list.data.items.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              <th>Pseudo</th>
              <th>E-mail</th>
              <th>Commune</th>
              <th>Inscription</th>
              <th>Statut</th>
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((a) => (
              <tr key={a.id}>
                <td>
                  <Link to={`/comptes/${a.id}`}>{a.pseudo}</Link>
                  {a.roles.includes("crc") ? <Badge tone="blue">CRC</Badge> : null}
                </td>
                <td>{a.email}</td>
                <td>
                  {a.commune} · {a.postalCode}
                </td>
                <td>{date(a.createdAt)}</td>
                <td>
                  <Badge tone={statusTone(a.status)}>{ACCOUNT_STATUS_LABELS[a.status]}</Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </>
  );
}
