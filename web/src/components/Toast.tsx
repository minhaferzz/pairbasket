import { AlertCircle, X } from 'lucide-react';
import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useTopModal } from '../lib/topModal.js';
import { IconButton, TextButton } from './Button.js';

export interface ToastMessage {
  kind: 'info' | 'error';
  message: string;
  /** Offered after a delete: puts the devices back from Trash. */
  undoIds?: string[];
}

/**
 * A message at the top of the page after something happened. It dismisses itself, an undo
 * offer a little later than plain news; an error stays until dismissed so it can't be missed.
 *
 * While a dialog is open it shows inside that dialog: the page behind is inert, so a toast
 * there would sit under the dimmed backdrop, unread and out of reach.
 */
export function Toast({
  toast,
  onDismiss,
  onUndo,
}: {
  toast: ToastMessage;
  onDismiss: () => void;
  onUndo: (ids: string[]) => void;
}) {
  useEffect(() => {
    if (toast.kind === 'error') return;
    const timer = setTimeout(onDismiss, toast.undoIds ? 10_000 : 5_000);
    return () => clearTimeout(timer);
  }, [toast, onDismiss]);
  const modal = useTopModal();

  return createPortal(
    <div
      role={toast.kind === 'error' ? 'alert' : 'status'}
      className={`no-print fixed top-20 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-md flex items-start gap-3 px-4 py-3 rounded-xl shadow-2xl border text-xs ${
        toast.kind === 'error'
          ? 'bg-red-50 dark:bg-[#2a1718] border-red-300 dark:border-red-900 text-red-700 dark:text-red-300'
          : 'bg-surface border-line'
      }`}>
      {toast.kind === 'error' && <AlertCircle className="w-4 h-4 shrink-0 mt-px" />}
      <span className="flex-1 wrap-break-word">{toast.message}</span>
      {toast.undoIds && (
        <TextButton onClick={() => onUndo(toast.undoIds!)} className="shrink-0">
          Undo
        </TextButton>
      )}
      <IconButton label="Dismiss" onClick={onDismiss} size="sm" className="-m-1.5">
        <X className="w-4 h-4" />
      </IconButton>
    </div>,
    modal ?? document.body
  );
}
