import type { ReactNode } from 'react';

/**
 * An integration's saved connection, in a line: a dot, "Connected to <address>", and its actions
 * (Change, Disconnect) beside it, or under it on a narrow screen.
 */
export function ConnectedRow({ url, children }: { url: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-x-4">
      <p className="flex min-w-0 items-center gap-2 text-soft">
        <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-brand-500" />
        <span className="min-w-0 truncate">
          Connected to <span className="font-mono text-control">{url}</span>
        </span>
      </p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">{children}</div>
    </div>
  );
}
