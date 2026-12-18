import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import { api } from "../api";
import { Badge, ErrorBox, ReasonAction } from "../components";
import { dateTime } from "../format";

interface Contest {
  relayId: string;
  commune: string;
  initiator: { id: string; pseudo: string };
  relay: { id: string; pseudo: string } | null;
  firstSlotAt: string;
  doneAt: string | null;
  contestedAt: string;
  reason: string | null;
  decision: "upheld" | "overturned" | null;
  resolvedAt: string | null;
}

interface LateCancellation {
  id: string;
  account: { id: string; pseudo: string };
  kind: "initiator_cancel" | "relay_back_out";
  commune: string;
  createdAt: string;
  firstSlotAt: string;
  memberReason: string | null;
  voided: { at: string; reason: string | null } | null;
}

/**
 * Trouver un relais : contestations d'un relais déclaré réalisé, et annulations de dernière minute qui comptent sur le
 * profil public (12 mois). Le CRC ne lit pas les conversations privées.
 */
export function RelaysPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("onglet") ?? "contestations";
  const qc = useQueryClient();
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["contests"] });
    void qc.invalidateQueries({ queryKey: ["late"] });
    void qc.invalidateQueries({ queryKey: ["dashboard"] });
  };
  const open = useQuery({ queryKey: ["contests", "open"], queryFn: () => api<{ items: Contest[] }>("/v1/admin/relays/contests?state=open"), enabled: tab === "contestations" });
  const handled = useQuery({ queryKey: ["contests", "handled"], queryFn: () => api<{ items: Contest[] }>("/v1/admin/relays/contests?state=handled"), enabled: tab === "contestations" });
  const late = useQuery({
    queryKey: ["late"],
    queryFn: () => api<{ items: LateCancellation[] }>("/v1/admin/late-cancellations?include_voided=true"),
    enabled: tab === "annulations",
  });
  const decide = useMutation({
    mutationFn: (v: { id: string; decision: "upheld" | "overturned"; reason: string }) =>
      api(`/v1/admin/relays/${v.id}/contest-decision`, { method: "POST", body: { decision: v.decision, reason: v.reason } }),
    onSuccess: refresh,
  });
  const voidIt = useMutation({
    mutationFn: (v: { id: string; reason: string }) => api(`/v1/admin/late-cancellations/${v.id}/void`, { method: "POST", body: { reason: v.reason } }),
    onSuccess: refresh,
  });

  return (
    <>
      <h1>Trouver un relais</h1>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === "contestations"} className={tab === "contestations" ? "tab active" : "tab"} onClick={() => setParams({})}>
          Contestations
        </button>
        <button role="tab" aria-selected={tab === "annulations"} className={tab === "annulations" ? "tab active" : "tab"} onClick={() => setParams({ onglet: "annulations" })}>
          Annulations de dernière minute
        </button>
      </div>
      <ErrorBox error={open.error ?? handled.error ?? late.error ?? decide.error ?? voidIt.error} />

      {tab === "contestations" ? (
        <>
          <p className="muted">
            Le relais conteste une déclaration « réalisé » (7 jours après). Maintenir : le relais compte comme réalisé. Accepter : la demande passe en « clôturée sans
            déclaration » et ne compte plus. Les deux membres reçoivent votre motif.
          </p>
          {open.data && open.data.items.length === 0 ? <p className="muted">Aucune contestation à traiter.</p> : null}
          {open.data?.items.map((c) => (
            <ContestCard key={c.relayId} c={c}>
              <div className="actions">
                <ReasonAction label="Maintenir « réalisé »" placeholder="Ex. le relais a bien eu lieu selon l'initiateur" busy={decide.isPending} onSubmit={(reason) => decide.mutate({ id: c.relayId, decision: "upheld", reason })} />
                <ReasonAction label="Accepter la contestation" placeholder="Ex. les deux membres confirment l'annulation" danger busy={decide.isPending} onSubmit={(reason) => decide.mutate({ id: c.relayId, decision: "overturned", reason })} />
              </div>
            </ContestCard>
          ))}
          {handled.data && handled.data.items.length > 0 ? <h2>Déjà traitées</h2> : null}
          {handled.data?.items.map((c) => (
            <ContestCard key={c.relayId} c={c}>
              <Badge tone={c.decision === "overturned" ? "red" : "green"}>{c.decision === "overturned" ? "Contestation acceptée" : "Réalisé maintenu"}</Badge>{" "}
              <span className="small muted">le {dateTime(c.resolvedAt)}</span>
            </ContestCard>
          ))}
        </>
      ) : (
        <>
          <p className="muted">
            Annulations et désistements à moins de 24 h d'un relais confirmé, sur 12 mois glissants. Ils s'affichent sur le profil public, sans autre sanction. Retirez-en un
            du compteur si le membre justifie un cas de force majeure (urgence vétérinaire…).
          </p>
          {late.data && late.data.items.length === 0 ? <p className="muted">Aucune annulation de dernière minute sur 12 mois.</p> : null}
          {late.data && late.data.items.length > 0 ? (
            <table className="table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Membre</th>
                  <th>Type</th>
                  <th>Relais</th>
                  <th>Motif du membre</th>
                  <th>Compteur</th>
                </tr>
              </thead>
              <tbody>
                {late.data.items.map((l) => (
                  <tr key={l.id}>
                    <td className="nowrap">{dateTime(l.createdAt)}</td>
                    <td>
                      <Link to={`/comptes/${l.account.id}`}>{l.account.pseudo}</Link>
                    </td>
                    <td>{l.kind === "relay_back_out" ? "Désistement du relais" : "Annulation par l'initiateur"}</td>
                    <td className="small">
                      {l.commune}
                      <br />
                      <span className="muted">début {dateTime(l.firstSlotAt)}</span>
                    </td>
                    <td className="small">{l.memberReason ?? "—"}</td>
                    <td>
                      {l.voided ? (
                        <span className="small">
                          <Badge>Retirée</Badge> {l.voided.reason}
                        </span>
                      ) : (
                        <ReasonAction label="Retirer du compteur" placeholder="Ex. justificatif du vétérinaire reçu" busy={voidIt.isPending} onSubmit={(reason) => voidIt.mutate({ id: l.id, reason })} />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </>
      )}
    </>
  );
}

function ContestCard({ c, children }: { c: Contest; children: React.ReactNode }) {
  return (
    <article className="card report">
      <header className="row between">
        <span>
          Relais à <strong>{c.commune}</strong> · premier créneau le {dateTime(c.firstSlotAt)}
        </span>
        <span className="small muted">contesté le {dateTime(c.contestedAt)}</span>
      </header>
      <p className="small">
        Initiateur : <Link to={`/comptes/${c.initiator.id}`}>{c.initiator.pseudo}</Link> (a déclaré « réalisé » le {dateTime(c.doneAt)}) · Relais :{" "}
        {c.relay ? <Link to={`/comptes/${c.relay.id}`}>{c.relay.pseudo}</Link> : "—"}
      </p>
      <blockquote>Motif de la contestation : {c.reason}</blockquote>
      {children}
    </article>
  );
}
