import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { FRANCO_MAX_CENTS, FRANCO_MIN_CENTS, formatEuros, parisYmd } from "@equideos/shared";
import { api } from "../api";
import { Badge, ErrorBox, ReasonAction } from "../components";
import { dateTime } from "../format";

interface Threshold {
  zoneCode: string;
  label?: string;
  thresholdCents: number | null;
}
interface Version {
  id: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  cancelled: boolean;
  note: string | null;
  author: string | null;
  orders: number;
  thresholds: Threshold[];
  rules?: { prefix: string; zoneCode: string }[];
}
interface Overview {
  zones: { code: string; label: string; active: boolean }[];
  current: Version | null;
  upcoming: Version | null;
  history: Version[];
}

const seuil = (t: number | null) => (t === null ? "Pas de franco" : `${formatEuros(t)} HT`);

/**
 * Grille de franco : seuil par zone et rattachement des départements (ou codes postaux) aux zones.
 * Chaque enregistrement crée une version datée ; les commandes groupées déjà créées gardent leur seuil.
 */
export function FrancoPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["franco"], queryFn: () => api<Overview>("/v1/admin/franco") });
  const [editing, setEditing] = useState(false);
  const [euros, setEuros] = useState<Record<string, string>>({});
  const [rules, setRules] = useState<{ prefix: string; zoneCode: string }[]>([]);
  const [from, setFrom] = useState(parisYmd(new Date()));
  const [note, setNote] = useState("");
  const base = q.data?.current;

  useEffect(() => {
    if (!base || editing) return;
    setEuros(Object.fromEntries(base.thresholds.map((t) => [t.zoneCode, t.thresholdCents === null ? "" : String(t.thresholdCents / 100)])));
    setRules(base.rules ?? []);
  }, [base, editing]);

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ["franco"] });
  };
  const publish = useMutation({
    mutationFn: () =>
      api("/v1/admin/franco", {
        method: "POST",
        body: {
          effectiveFrom: from,
          note: note.trim(),
          thresholds: Object.entries(euros).map(([zoneCode, v]) => ({ zoneCode, thresholdCents: v.trim() === "" ? null : Math.round(Number(v.replace(",", ".")) * 100) })),
          rules: rules.map((r) => ({ prefix: r.prefix.trim().toUpperCase(), zoneCode: r.zoneCode })),
        },
      }),
    onSuccess: () => {
      setEditing(false);
      setNote("");
      invalidate();
    },
  });
  const cancel = useMutation({
    mutationFn: (v: { id: string; reason: string }) => api(`/v1/admin/franco/${v.id}/cancel`, { method: "POST", body: { reason: v.reason } }),
    onSuccess: invalidate,
  });

  if (!q.data) return <ErrorBox error={q.error} />;
  const { zones, current, upcoming, history } = q.data;
  const badAmount = Object.values(euros).some((v) => {
    if (v.trim() === "") return false;
    const c = Math.round(Number(v.replace(",", ".")) * 100);
    return !Number.isFinite(c) || c < FRANCO_MIN_CENTS || c > FRANCO_MAX_CENTS;
  });
  const badPrefix = rules.some((r) => !/^(\d{2}|2A|2B|\d{3}|\d{5})$/i.test(r.prefix.trim()));
  const valid = !badAmount && !badPrefix && rules.length > 0 && note.trim().length >= 5;

  return (
    <>
      <h1>Grille de franco</h1>
      <p className="muted">
        Seuil de franco par zone de livraison (montant HT des commandes cumulées) et rattachement des départements aux zones. Une modification crée une nouvelle version, tout de suite
        ou à une date choisie : les commandes groupées déjà créées gardent leur seuil, seules les nouvelles prennent la nouvelle grille.
      </p>
      <ErrorBox error={q.error ?? publish.error ?? cancel.error} />

      {current ? (
        <section className="card">
          <header className="row between">
            <strong>En vigueur depuis le {dateTime(current.effectiveFrom)}</strong>
            <span className="small muted">
              {current.author ? `par ${current.author} · ` : ""}
              {current.orders} commande{current.orders > 1 ? "s" : ""} créée{current.orders > 1 ? "s" : ""} avec cette grille
            </span>
          </header>
          {current.note ? <p className="small">Motif : {current.note}</p> : null}
          <table className="table">
            <thead>
              <tr>
                <th>Zone</th>
                <th>Seuil</th>
                <th>Départements et codes postaux</th>
              </tr>
            </thead>
            <tbody>
              {current.thresholds.map((t) => (
                <tr key={t.zoneCode}>
                  <td>{t.label ?? t.zoneCode}</td>
                  <td>{seuil(t.thresholdCents)}</td>
                  <td className="small">
                    {(current.rules ?? [])
                      .filter((r) => r.zoneCode === t.zoneCode)
                      .map((r) => r.prefix)
                      .join(", ") || "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!editing && !upcoming ? (
            <div className="actions">
              <button className="btn btn-primary" onClick={() => setEditing(true)}>
                Modifier la grille
              </button>
            </div>
          ) : null}
        </section>
      ) : (
        <p className="muted">Aucune grille en vigueur.</p>
      )}

      {upcoming ? (
        <section className="card">
          <header className="row between">
            <span>
              <Badge tone="orange">À venir</Badge> <strong>À partir du {dateTime(upcoming.effectiveFrom)}</strong>
            </span>
            <span className="small muted">{upcoming.author ? `par ${upcoming.author}` : ""}</span>
          </header>
          {upcoming.note ? <p className="small">Motif : {upcoming.note}</p> : null}
          <p className="small">{upcoming.thresholds.map((t) => `${t.label ?? t.zoneCode} : ${seuil(t.thresholdCents)}`).join(" · ")}</p>
          <div className="actions">
            <ReasonAction label="Annuler cette grille" placeholder="Ex. tarifs repoussés" danger busy={cancel.isPending} onSubmit={(reason) => cancel.mutate({ id: upcoming.id, reason })} />
          </div>
        </section>
      ) : null}

      {editing ? (
        <section className="card">
          <h2>Nouvelle version</h2>
          <table className="table">
            <thead>
              <tr>
                <th>Zone</th>
                <th>Seuil HT (€)</th>
              </tr>
            </thead>
            <tbody>
              {zones
                .filter((z) => z.active)
                .map((z) => (
                  <tr key={z.code}>
                    <td>{z.label}</td>
                    <td>
                      <input
                        aria-label={`Seuil ${z.label}`}
                        inputMode="decimal"
                        value={euros[z.code] ?? ""}
                        placeholder="Vide = pas de franco"
                        onChange={(e) => setEuros({ ...euros, [z.code]: e.target.value })}
                      />
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
          {badAmount ? <p className="error">Chaque seuil doit être compris entre {formatEuros(FRANCO_MIN_CENTS)} et {formatEuros(FRANCO_MAX_CENTS)} HT, ou vide.</p> : null}

          <h3>Rattachement aux zones</h3>
          <p className="small muted">Un département (22, 2A, 971) ou un code postal complet (22600). Le code postal l'emporte sur son département.</p>
          <table className="table">
            <thead>
              <tr>
                <th>Département ou code postal</th>
                <th>Zone</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rules.map((r, i) => (
                <tr key={i}>
                  <td>
                    <input aria-label="Département ou code postal" value={r.prefix} maxLength={5} onChange={(e) => setRules(rules.map((x, j) => (j === i ? { ...x, prefix: e.target.value } : x)))} />
                  </td>
                  <td>
                    <select aria-label="Zone" value={r.zoneCode} onChange={(e) => setRules(rules.map((x, j) => (j === i ? { ...x, zoneCode: e.target.value } : x)))}>
                      {zones.map((z) => (
                        <option key={z.code} value={z.code}>
                          {z.label}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <button className="btn btn-ghost" onClick={() => setRules(rules.filter((_, j) => j !== i))}>
                      Retirer
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {badPrefix ? <p className="error">Un département ou un code postal n'est pas valide.</p> : null}
          <div className="actions">
            <button className="btn" onClick={() => setRules([...rules, { prefix: "", zoneCode: zones[0]?.code ?? "Z1" }])}>
              Ajouter une ligne
            </button>
          </div>

          <div className="row" style={{ gap: 16, flexWrap: "wrap", marginTop: 16 }}>
            <label>
              Applicable à partir du{" "}
              <input type="date" value={from} min={parisYmd(new Date())} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label style={{ flex: 1, minWidth: 280 }}>
              Motif (obligatoire){" "}
              <input style={{ width: "100%" }} value={note} maxLength={500} placeholder="Ex. nouveaux tarifs transporteur" onChange={(e) => setNote(e.target.value)} />
            </label>
          </div>
          <p className="small muted">Aujourd'hui : la grille s'applique tout de suite. Une date plus tard : elle reste annulable jusque-là.</p>
          <div className="actions">
            <button className="btn btn-primary" disabled={!valid || publish.isPending} onClick={() => publish.mutate()}>
              Enregistrer la nouvelle grille
            </button>
            <button className="btn btn-ghost" onClick={() => setEditing(false)}>
              Annuler
            </button>
          </div>
        </section>
      ) : null}

      <h2>Historique</h2>
      <table className="table">
        <thead>
          <tr>
            <th>Période</th>
            <th>Seuils</th>
            <th>Motif</th>
            <th>Commandes</th>
          </tr>
        </thead>
        <tbody>
          {history.map((h) => (
            <tr key={h.id}>
              <td className="small">
                {h.cancelled ? (
                  <>
                    <Badge>Annulée</Badge> prévue le {dateTime(h.effectiveFrom)}
                  </>
                ) : (
                  <>
                    du {dateTime(h.effectiveFrom)}
                    {h.effectiveTo ? ` au ${dateTime(h.effectiveTo)}` : ""}
                  </>
                )}
              </td>
              <td className="small">{h.thresholds.map((t) => `${t.label ?? t.zoneCode} : ${seuil(t.thresholdCents)}`).join(" · ")}</td>
              <td className="small">
                {h.note ?? "—"}
                {h.author ? <span className="muted"> · {h.author}</span> : null}
              </td>
              <td>{h.orders}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
