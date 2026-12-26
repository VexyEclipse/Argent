import type { ReactNode } from "react";
import { plainError } from "@/api/errors";
import { Button } from "./Button";
import { JellyfinMark } from "./JellyfinLogo";

export function EmptyState({ title, body, action }: { title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="state">
      <JellyfinMark size={40} />
      <h3 className="state__title">{title}</h3>
      {body && <p className="state__body">{body}</p>}
      {action}
    </div>
  );
}

export function ErrorState({ error, onRetry, title = "Couldn't load this" }: { error: unknown; onRetry?: () => void; title?: string }) {
  return (
    <div className="state" role="alert">
      <h3 className="state__title">{title}</h3>
      <p className="state__body">{plainError(error)}</p>
      {onRetry && (
        <Button variant="secondary" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

export function Spinner({ label = "Loading" }: { label?: string }) {
  return (
    <div className="spinner" role="status" aria-label={label}>
      <span />
    </div>
  );
}

export function FullScreenLoader() {
  return (
    <div className="fullscreen-loader">
      <JellyfinMark size={56} />
    </div>
  );
}
