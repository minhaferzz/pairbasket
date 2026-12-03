import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ConfirmProvider, useConfirm } from '../src/components/Confirm.js';
import { Modal } from '../src/components/Modal.js';

/** A button that opens a dialog, as the app's screens do (mounting it opens it). */
function Opener({ onClose }: { onClose?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      {open && (
        <Modal
          labelledBy="t"
          onClose={() => {
            onClose?.();
            setOpen(false);
          }}>
          <h3 id="t">Details</h3>
          <button type="button">Inside</button>
        </Modal>
      )}
    </>
  );
}

describe('Modal', () => {
  it('is a dialog named by its heading', async () => {
    const user = userEvent.setup();
    render(<Opener />);
    await user.click(screen.getByRole('button', { name: 'Open' }));
    expect(screen.getByRole('dialog', { name: 'Details' })).toBeTruthy();
  });

  it('opens with focus on the panel, not its first button, so no ring appears after a click', async () => {
    const user = userEvent.setup();
    render(<Opener />);
    await user.click(screen.getByRole('button', { name: 'Open' }));
    const panel = screen.getByRole('heading', { name: 'Details' }).parentElement!;
    expect(document.activeElement).toBe(panel);
    // Tab still starts at the top of the dialog.
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Inside' }));
  });

  it('closes on Escape (the dialog’s cancel event) and gives focus back to what opened it', async () => {
    const user = userEvent.setup();
    render(<Opener />);
    const open = screen.getByRole('button', { name: 'Open' });
    await user.click(open);
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(open);
  });

  it('closes on a click on the dimmed area, but not on one inside it', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<Opener onClose={onClose} />);
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await user.click(screen.getByRole('button', { name: 'Inside' }));
    expect(onClose).not.toHaveBeenCalled();
    // The dialog element itself is the dimmed area around the panel.
    await user.click(screen.getByRole('dialog'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes only the dialog on top when one opens above another', async () => {
    const outerClose = vi.fn();
    const innerClose = vi.fn();
    render(
      <Modal labelledBy="a" onClose={outerClose}>
        <h3 id="a">Edit device</h3>
        <Modal labelledBy="b" onClose={innerClose}>
          <h3 id="b">Add another code</h3>
        </Modal>
      </Modal>
    );
    // The browser sends cancel to the top dialog only.
    fireEvent(screen.getByRole('dialog', { name: 'Add another code' }), new Event('cancel', { cancelable: true }));
    expect(innerClose).toHaveBeenCalledTimes(1);
    expect(outerClose).not.toHaveBeenCalled();
  });
});

describe('useConfirm', () => {
  function Asker({ onAnswer }: { onAnswer: (ok: boolean) => void }) {
    const confirm = useConfirm();
    return (
      <button
        type="button"
        onClick={async () =>
          onAnswer(
            await confirm({ title: 'Delete it?', message: 'For good.', confirmLabel: 'Delete', destructive: true })
          )
        }>
        Ask
      </button>
    );
  }

  it('asks in an alert dialog with Cancel focused, and resolves with the answer', async () => {
    const onAnswer = vi.fn();
    const user = userEvent.setup();
    render(
      <ConfirmProvider>
        <Asker onAnswer={onAnswer} />
      </ConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Ask' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Delete it?' });
    expect(dialog.getAttribute('aria-describedby')).toBe('confirm-message');
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }));
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect(onAnswer).toHaveBeenLastCalledWith(true);

    await user.click(screen.getByRole('button', { name: 'Ask' }));
    fireEvent(screen.getByRole('alertdialog'), new Event('cancel', { cancelable: true }));
    await waitFor(() => expect(onAnswer).toHaveBeenLastCalledWith(false));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('needs a ConfirmProvider', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => act(() => void render(<Asker onAnswer={() => {}} />))).toThrow(/ConfirmProvider/);
    spy.mockRestore();
  });
});
