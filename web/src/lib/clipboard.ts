import { topModal } from './topModal.js';

/**
 * Copies text, falling back to a hidden textarea and execCommand where the Clipboard API
 * is unavailable or refused (plain HTTP on some phones, older browsers). Resolves false if
 * both fail, so the caller can say so instead of claiming it worked.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the legacy path
  }
  // Inside an open modal, the rest of the page is inert and the textarea couldn't be
  // selected there. Focus goes back to the button that asked for the copy.
  const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const area = document.createElement('textarea');
  try {
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    (topModal() ?? document.body).appendChild(area);
    area.select();
    return document.execCommand?.('copy') ?? false;
  } catch {
    return false;
  } finally {
    area.remove();
    previous?.focus({ preventScroll: true });
  }
}
