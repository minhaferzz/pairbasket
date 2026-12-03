import type { HTMLAttributes } from 'react';
import { cx } from '../lib/cx.js';

/** error: something failed. warning: worth knowing before going on. success: it worked. */
export type NoticeTone = 'error' | 'warning' | 'success';

const TONES: Record<NoticeTone, string> = {
  error: 'border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400',
  warning: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400',
  success: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
};

export function noticeClass({ tone = 'error' }: { tone?: NoticeTone } = {}): string {
  return cx('rounded-lg border p-2.5 text-xs', TONES[tone]);
}

/**
 * A message in a dialog or section: why something failed, or what to know first. An error is
 * announced by screen readers as it appears (role="alert").
 */
export function Notice({
  tone = 'error',
  className,
  ...props
}: HTMLAttributes<HTMLDivElement> & { tone?: NoticeTone }) {
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={cx(noticeClass({ tone }), className)} {...props} />
  );
}
