import { AlertCircle, RefreshCw, WifiOff, X } from "lucide-react";
import { Link } from "react-router";
import { errorCopy } from "../../lib/error-policy";
import "../../styles/error-states.css";

type Props = {
  title: string;
  description?: string;
  error?: unknown;
  cached?: boolean;
  variant?: "page" | "inline" | "compact";
  severity?: "error" | "warning";
  retry?: () => void;
  busy?: boolean;
  retryLabel?: string;
  destination?: { to: string; label: string };
  dismiss?: () => void;
};

/** A failed operation, distinct from a successful empty result. */
export function ErrorState({ title, description, error, cached = false, variant = "inline", severity, retry, busy = false, retryLabel = "Try again", destination, dismiss }: Props) {
  const copy = errorCopy(error, title, cached);
  const warning = severity ? severity === "warning" : cached;
  const Icon = copy.kind === "offline" ? WifiOff : AlertCircle;
  return <div className={`onde-error onde-error--${variant}`} data-severity={warning ? "warning" : "error"} aria-busy={busy || undefined}>
    <span className="oerr-icon" aria-hidden="true"><Icon /></span>
    <div className="oerr-copy" role={warning ? "status" : "alert"}>
      {variant === "page" ? <h1 className="oerr-title">{title}</h1> : <strong className="oerr-title">{title}</strong>}
      <p className="oerr-description">{description ?? copy.description}</p>
    </div>
    {(retry || destination || dismiss) && <div className="oerr-actions">
      {retry && <button className="oerr-action" type="button" disabled={busy} onClick={retry}><RefreshCw aria-hidden="true" className={busy ? "oerr-spin" : undefined} />{busy ? "Retrying…" : retryLabel}</button>}
      {destination && <Link className="oerr-action" to={destination.to}>{destination.label}</Link>}
      {dismiss && <button className="oerr-dismiss" type="button" aria-label="Dismiss message" onClick={dismiss}><X aria-hidden="true" /></button>}
    </div>}
  </div>;
}
