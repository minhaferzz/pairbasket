import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// jsdom has no matchMedia; useTheme reads it for the "system" preference.
if (!window.matchMedia) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

// jsdom has no PointerEvent, so fireEvent.pointerDown(el, { pointerType: 'touch' }) would
// arrive as a plain Event without pointerType or coordinates. Enough of one for the
// device card's long-press.
if (!window.PointerEvent) {
  class PointerEventPolyfill extends MouseEvent {
    readonly pointerType: string;
    readonly pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerType = init.pointerType ?? 'mouse';
      this.pointerId = init.pointerId ?? 1;
    }
  }
  Object.defineProperty(window, 'PointerEvent', { configurable: true, value: PointerEventPolyfill });
}

// jsdom has <dialog> but not showModal() or close(). Enough of them for the app's Modal: open
// is the attribute, close() fires "close", and Escape sends "cancel" to the top open dialog, as
// a browser does.
if (!HTMLDialogElement.prototype.showModal) {
  // Like the browser's default action: after the key event has run its course, and only if
  // nothing marked it handled (preventDefault).
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape') return;
      queueMicrotask(() => {
        if (e.defaultPrevented) return;
        const open = [...document.querySelectorAll('dialog[open]')];
        open.at(-1)?.dispatchEvent(new Event('cancel', { cancelable: true }));
      });
    },
    true
  );
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    if (!this.hasAttribute('open')) return;
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
}

// jsdom's Blob has no text() (every current browser does); restoring a backup reads the
// chosen file with it.
if (!Blob.prototype.text) {
  Object.defineProperty(Blob.prototype, 'text', {
    configurable: true,
    value(this: Blob) {
      return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(this);
      });
    },
  });
}

// Testing Library advances fake timers only when it sees Jest. Under Vitest's fake timers
// its internal setTimeout(0) would never fire and every interaction would hang, so it is
// pointed at Vitest's clock instead.
(globalThis as { jest?: unknown }).jest = {
  advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms),
};

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
});
