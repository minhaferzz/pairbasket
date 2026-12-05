import { ChevronDown, ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { Chip } from './Chip.js';

/**
 * The heading of a part that folds away: a caret, its title and its count, pressed to open or
 * close it. Device groups by area and the sections of a preview use it.
 */
export function DisclosureHeading({
  open,
  onToggle,
  count,
  level: Heading = 'h2',
  children,
}: {
  open: boolean;
  onToggle: () => void;
  count?: number;
  level?: 'h2' | 'h3' | 'h4' | 'h5';
  children: ReactNode;
}) {
  const Caret = open ? ChevronDown : ChevronRight;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      className="flex items-center gap-2 text-left cursor-pointer group">
      <Caret aria-hidden="true" className="w-4 h-4 shrink-0 text-slate-400 group-hover:text-control" />
      <Heading className="text-sm font-semibold">{children}</Heading>
      {count !== undefined && <Chip className="border border-line tabular-nums">{count}</Chip>}
    </button>
  );
}
