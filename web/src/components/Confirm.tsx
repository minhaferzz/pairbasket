import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { Modal } from './Modal.js';

export interface ConfirmOptions {
  /** The question, e.g. "Move Desk Lamp to Trash?" */
  title: string;
  /** What happens, in a sentence or two. */
  message?: ReactNode;
  /** The button that goes ahead, named for what it does: "Delete", "Disconnect". */
  confirmLabel: string;
  cancelLabel?: string;
  /** For something that can't be undone or loses data: the button is red. */
  destructive?: boolean;
}

type Confirm = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<Confirm | null>(null);

/**
 * Asks before doing something, in a dialog of the app's own rather than the browser's
 * confirm() box (which can't be styled, ignores dark mode, blocks the page, and in a sandboxed
 * frame returns false without asking). Resolves true for the confirm button.
 */
export function useConfirm(): Confirm {
  const confirm = useContext(ConfirmContext);
  if (!confirm) throw new Error('useConfirm needs a ConfirmProvider above it');
  return confirm;
}

/** Shows the confirmation dialogs useConfirm asks for, one at a time. */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<{ options: ConfirmOptions; resolve: (ok: boolean) => void } | null>(null);

  const confirm = useCallback<Confirm>(
    (options) =>
      new Promise<boolean>((resolve) => {
        setRequest({ options, resolve });
      }),
    []
  );

  const answer = (ok: boolean) => {
    request?.resolve(ok);
    setRequest(null);
  };

  const o = request?.options;
  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {o && (
        <Modal
          role="alertdialog"
          labelledBy="confirm-title"
          describedBy={o.message ? 'confirm-message' : undefined}
          onClose={() => answer(false)}
          className="max-w-sm space-y-4 p-5 text-sm">
          <h3 id="confirm-title" className="text-base font-semibold text-balance">
            {o.title}
          </h3>
          {o.message && (
            <div id="confirm-message" className="space-y-2 text-slate-600 dark:text-slate-300">
              {o.message}
            </div>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            {/* Cancel has focus first: Enter on a confirmation shouldn't be the way to delete. */}
            <button
              type="button"
              data-autofocus
              onClick={() => answer(false)}
              className="cursor-pointer rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-medium dark:border-night-700 dark:bg-night-800">
              {o.cancelLabel ?? 'Cancel'}
            </button>
            <button
              type="button"
              onClick={() => answer(true)}
              className={`cursor-pointer rounded-lg px-3 py-1.5 font-semibold text-white ${
                o.destructive ? 'bg-red-600 hover:bg-red-700' : 'bg-brand-600 hover:bg-brand-700'
              }`}>
              {o.confirmLabel}
            </button>
          </div>
        </Modal>
      )}
    </ConfirmContext.Provider>
  );
}
