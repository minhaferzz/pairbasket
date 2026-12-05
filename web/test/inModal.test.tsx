import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Modal } from '../src/components/Modal.js';
import { QrDisplay } from '../src/components/QrDisplay.js';
import { Toast } from '../src/components/Toast.js';
import { copyText } from '../src/lib/clipboard.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A modal with a button in it, as the app's dialogs are. */
function renderModal(extra: React.ReactNode = null) {
  return render(
    <>
      <Modal onClose={() => {}} labelledBy="t">
        <h3 id="t">Device</h3>
        <button type="button">Copy</button>
      </Modal>
      {extra}
    </>
  );
}

describe('copy fallback inside a modal', () => {
  it('selects its textarea inside the open dialog, then gives focus back', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: undefined });
    renderModal();
    const button = screen.getByRole('button', { name: 'Copy' });
    button.focus();
    let parent: Element | null = null;
    document.execCommand = vi.fn(() => {
      parent = document.querySelector('textarea')?.parentElement ?? null;
      return true;
    });

    expect(await copyText('MT:Y.K90')).toBe(true);
    expect(parent).toBe(document.querySelector('dialog[open]'));
    expect(document.activeElement).toBe(button);
    expect(document.querySelector('textarea')).toBeNull();
  });
});

describe('Toast', () => {
  it('shows inside the open dialog, not under its backdrop', () => {
    renderModal(<Toast toast={{ kind: 'error', message: "Couldn't delete" }} onDismiss={() => {}} onUndo={() => {}} />);
    expect(screen.getByRole('alert').closest('dialog')).toBe(document.querySelector('dialog[open]'));
  });

  it('shows on the page when no dialog is open', () => {
    render(<Toast toast={{ kind: 'error', message: "Couldn't delete" }} onDismiss={() => {}} onUndo={() => {}} />);
    expect(screen.getByRole('alert').closest('dialog')).toBeNull();
  });
});

describe('QrDisplay', () => {
  it('is an image named by its label, never by the secret it holds', () => {
    const secret = '{"url":"http://tower.local","code":"pbp.secret"}';
    render(<QrDisplay value={secret} label="QR code to connect the app" />);
    const img = screen.getByRole('img', { name: 'QR code to connect the app' });
    expect(img.getAttribute('aria-label')).not.toContain('pbp.secret');
  });
});
