import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { api } from "../api";
import { ErrorBox } from "../components";

export interface Dashboard {
  pendingAccounts: number;
  openReports: number;
  openPostReports: number;
  openReviewReports: number;
  openModerationContests: number;
  openOrders: number;
  orderingOrders: number;
  forcedClosed: number;
  members: number;
  openContests: number;
  openRelays: number;
  lateCancellations: number;
  helpQueue: number;
  openHelps: number;
  openFoals: number;
}

export function DashboardPage() {
  const q = useQuery({ queryKey: ["dashboard"], queryFn: () => api<Dashboard>("/v1/admin/dashboard") });
  const d = q.data;
  return (
    <>
      <h1>Tableau de bord</h1>
      <ErrorBox error={q.error} />
      {d ? (
        <div className="tiles">
          <Tile n={d.pendingAccounts} label="Comptes à valider" to="/comptes?statut=pending" urgent={d.pendingAccounts > 0} />
          <Tile n={d.openPostReports} label="Annonces signalées" to="/signalements" urgent={d.openPostReports > 0} />
          <Tile n={d.openReports} label="Messages signalés" to="/signalements" urgent={d.openReports > 0} />
          <Tile n={d.openReviewReports} label="Avis signalés" to="/signalements" urgent={d.openReviewReports > 0} />
          <Tile n={d.openModerationContests} label="Décisions contestées" to="/decisions" urgent={d.openModerationContests > 0} />
          <Tile n={d.openOrders} label="Commandes ouvertes" to="/commandes" />
          <Tile n={d.orderingOrders} label="Commandes en cours" to="/commandes?statut=ordering" />
          <Tile n={d.forcedClosed} label="Clôtures forcées" to="/commandes?statut=completed" />
          <Tile n={d.openContests} label="Contestations de relais" to="/relais" urgent={d.openContests > 0} />
          <Tile n={d.openRelays} label="Demandes de relais en cours" to="/relais" />
          <Tile n={d.lateCancellations} label="Annulations de dernière minute (12 mois)" to="/relais?onglet=annulations" />
          <Tile n={d.helpQueue} label="Annonces de dépannage à vérifier" to="/depannage" urgent={d.helpQueue > 0} />
          <Tile n={d.openHelps} label="Annonces de dépannage ouvertes" to="/depannage?onglet=open" />
          <Tile n={d.openFoals} label="Annonces Adopt my foal publiées" to="/adopt-my-foal" />
          <Tile n={d.members} label="Membres validés" to="/comptes?statut=validated" />
        </div>
      ) : null}
    </>
  );
}

function Tile({ n, label, to, urgent }: { n: number; label: string; to: string; urgent?: boolean }) {
  return (
    <Link to={to} className={`tile${urgent ? " tile-urgent" : ""}`}>
      <span className="tile-n">{n}</span>
      <span>{label}</span>
    </Link>
  );
}
