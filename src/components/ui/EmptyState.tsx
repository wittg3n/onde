import type { ReactNode } from "react";
import { ArrowUpRight } from "lucide-react";
import { Link } from "react-router";
import "../../styles/empty-states.css";

type EmptyAction = { label: string; secondary?: boolean } & (
  | { to: string; onClick?: () => void }
  | { to?: never; onClick: () => void }
);

type Props = {
  icon?: ReactNode;
  title: string;
  description?: string;
  variant?: "page" | "compact" | "inline";
  heading?: "h1" | "h2" | "h3" | "h4";
  actions?: EmptyAction[];
};

/** A successful empty result, not a loading placeholder or an error surface. */
export function EmptyState({ icon, title, description, variant = "page", heading, actions = [] }: Props) {
  const Heading = heading ?? (variant === "page" ? "h2" : variant === "compact" ? "h3" : "p");
  return (
    <div className={`onde-empty-state onde-empty-state--${variant}`}>
      {icon && <span className="oes-icon" aria-hidden="true">{icon}</span>}
      <div className="oes-copy" role="status">
        <Heading className="oes-title" dir="auto">{title}</Heading>
        {description && <p className="oes-description" dir="auto">{description}</p>}
      </div>
      {actions.length > 0 && <div className="oes-actions">
        {actions.map(action => {
          const className = `oes-action${action.secondary ? " oes-action--secondary" : ""}`;
          return action.to !== undefined ? (
            <Link key={action.label} className={className} to={action.to} onClick={action.onClick}>
              <span>{action.label}</span><ArrowUpRight aria-hidden="true" />
            </Link>
          ) : (
            <button key={action.label} type="button" className={className} onClick={action.onClick}>{action.label}</button>
          );
        })}
      </div>}
    </div>
  );
}
