import { useState, type ReactNode } from "react";
import { ACTION_LABELS, dateTime, statusLabel } from "./format";

export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "orange" | "green" | "red" | "blue" | "teal" }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <p className="error" role="alert">
      {error instanceof Error ? error.message : "Une erreur est survenue."}
    </p>
  );
}

export interface HistoryEntry {
  at: string;
  actorRole: string;
  actor: string | null;
  action: string;
  before: unknown;
  after: unknown;
  reason: string | null;
}

export function History({ items }: { items: HistoryEntry[] }) {
  if (items.length === 0) return <p className="muted">Aucune entrée.</p>;
  return (
    <table className="table compact">
      <thead>
        <tr>
          <th>Date</th>
          <th>Par</th>
          <th>Action</th>
          <th>Détail</th>
          <th>Motif</th>
        </tr>
      </thead>
      <tbody>
        {items.map((h, i) => (
          <tr key={i}>
            <td className="nowrap">{dateTime(h.at)}</td>
            <td>{h.actor ?? (h.actorRole === "system" ? "Système" : h.actorRole)}</td>
            <td>{ACTION_LABELS[h.action] ?? h.action}</td>
            <td className="muted small">{summarize(h.before, h.after)}</td>
            <td>{h.reason ?? ""}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function summarize(before: unknown, after: unknown): string {
  const b = before && typeof before === "object" ? (before as Record<string, unknown>) : {};
  const a = after && typeof after === "object" ? (after as Record<string, unknown>) : {};
  if ("status" in a) return `${"status" in b ? statusLabel(b.status) : "—"} → ${statusLabel(a.status)}`;
  return "";
}

/** Formulaire « motif + bouton », pour toute décision tracée au journal. */
export function ReasonAction({
  label,
  placeholder,
  danger,
  optional,
  busy,
  onSubmit,
}: {
  label: string;
  placeholder: string;
  danger?: boolean;
  optional?: boolean;
  busy?: boolean;
  onSubmit: (reason: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  if (!open)
    return (
      <button className={danger ? "btn btn-danger" : "btn"} onClick={() => setOpen(true)}>
        {label}
      </button>
    );
  const valid = optional || reason.trim().length >= 5;
  return (
    <form
      className="reason-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) onSubmit(reason.trim());
      }}
    >
      <label>
        Motif{optional ? " (facultatif)" : ""}, gardé au journal{danger ? " et envoyé au membre" : ""}
        <textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder={placeholder} rows={2} autoFocus />
      </label>
      <div className="row">
        <button type="submit" className={danger ? "btn btn-danger" : "btn btn-primary"} disabled={!valid || busy}>
          {busy ? "…" : `Confirmer : ${label.toLowerCase()}`}
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
          Annuler
        </button>
      </div>
    </form>
  );
}

/** Icône de l'app (Ē blanc dans une bulle orange), comme dans l'application mobile. */
export function AppMark({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 120 120" aria-hidden="true">
      <path d="M30 8H90Q112 8 112 30V70Q112 92 90 92H52L30 112V92Q8 92 8 70V30Q8 8 30 8Z" fill="#ED8B00" />
      <text x="60" y="72" textAnchor="middle" fontFamily="Rubik, system-ui, sans-serif" fontWeight="700" fontSize="56" fill="#fff">
        Ē
      </text>
    </svg>
  );
}
