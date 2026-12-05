import { useSyncExternalStore } from 'react';

/**
 * The open modal dialog on top, if any. While one is open (showModal), everything outside it
 * is inert: it can't take focus or clicks and screen readers skip it. Anything that has to
 * work or be seen meanwhile, such as the copy fallback or a toast, goes inside it.
 *
 * A dialog opened above another is rendered inside it, so the last open one is on top.
 */
export function topModal(): HTMLDialogElement | null {
  const open = document.querySelectorAll<HTMLDialogElement>('dialog[open]');
  return open[open.length - 1] ?? null;
}

function subscribe(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
  return () => observer.disconnect();
}

/** {@link topModal}, kept current as dialogs open and close. */
export function useTopModal(): HTMLDialogElement | null {
  return useSyncExternalStore(subscribe, topModal, () => null);
}
