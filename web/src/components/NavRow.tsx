import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';

interface NavRowProps {
  icon: ReactNode;
  title: string;
  /** One line under the title: what it's for. */
  description?: ReactNode;
  /** Beside the chevron: a status chip, a count. */
  trailing?: ReactNode;
  onClick: () => void;
}

/**
 * A row in a list that opens a page of its own: an integration in Settings › Integrations.
 * Put it in a `<ul>`; it brings its own `<li>`.
 */
export function NavRow({ icon, title, description, trailing, onClick }: NavRowProps) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        // The ring sits inside: the list clips anything outside its rounded edge.
        className="w-full flex items-center gap-3 px-4 py-3 text-left cursor-pointer hover:bg-subtle focus-visible:-outline-offset-2">
        <span className="shrink-0 text-brand-600 dark:text-brand-400">{icon}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">{title}</span>
          {description && <span className="block text-muted">{description}</span>}
        </span>
        {trailing}
        <ChevronRight className="w-4 h-4 shrink-0 text-slate-400" />
      </button>
    </li>
  );
}
