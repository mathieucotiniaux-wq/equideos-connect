import { useQuery } from "@tanstack/react-query";
import { Navigate, NavLink, Outlet } from "react-router";
import { api } from "../api";
import { useAuth } from "../auth";
import type { Dashboard } from "./Dashboard";
import { AppMark } from "../components";

export function Layout() {
  const { me, loading, signOut } = useAuth();
  const dash = useQuery({ queryKey: ["dashboard"], queryFn: () => api<Dashboard>("/v1/admin/dashboard"), enabled: !!me, refetchInterval: 60_000 });
  if (loading) return <p className="muted pad">Chargement…</p>;
  if (!me) return <Navigate to="/connexion" replace />;
  const count = (n: number | undefined) => (n ? <span className="count">{n}</span> : null);
  return (
    <div className="shell">
      <nav className="side" aria-label="Menu principal">
        <p className="brand">
          <AppMark /> Équidéos Connect
        </p>
        <p className="muted small">Back-office CRC</p>
        <NavLink to="/" end>
          Tableau de bord
        </NavLink>
        <NavLink to="/comptes">Comptes {count(dash.data?.pendingAccounts)}</NavLink>
        <NavLink to="/signalements">Signalements {count(dash.data ? dash.data.openReports + dash.data.openPostReports + dash.data.openReviewReports : undefined)}</NavLink>
        <NavLink to="/commandes">Commandes groupées</NavLink>
        <NavLink to="/relais">Relais {count(dash.data?.openContests)}</NavLink>
        <NavLink to="/depannage">Dépannage {count(dash.data?.helpQueue)}</NavLink>
        <NavLink to="/adopt-my-foal">Adopt my foal</NavLink>
        <NavLink to="/decisions">Contestations {count(dash.data?.openModerationContests)}</NavLink>
        <NavLink to="/franco">Grille de franco</NavLink>
        <div className="side-foot">
          <p className="small">{me.pseudo}</p>
          <button className="btn btn-ghost" onClick={() => void signOut()}>
            Se déconnecter
          </button>
        </div>
      </nav>
      <main className="content">
        <Outlet />
      </main>
    </div>
  );
}
