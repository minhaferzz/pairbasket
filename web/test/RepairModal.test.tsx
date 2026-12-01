import type { Device } from '@mattervault/shared';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

// Canvas rendering isn't available in jsdom and isn't what these tests are about.
vi.mock('../src/components/QrDisplay.js', () => ({ QrDisplay: () => null }));
vi.mock('../src/lib/labelCard.js', () => ({
  downloadLabelPng: vi.fn(),
  downloadLabelSvg: vi.fn(),
  downloadQrPng: vi.fn(),
}));

import { RepairModal } from '../src/components/RepairModal.js';

const device = {
  id: 'd1',
  name: 'Desk Lamp',
  manufacturer: 'Acme',
  model: 'L1',
  codes: [
    {
      id: 'c1',
      protocol: 'matter',
      qrPayload: 'MT:Y.K9042C00KA0648G00',
      manualCode: '3497-011-2332',
      decoded: null,
      createdAt: '2026-11-01T00:00:00.000Z',
    },
  ],
  tags: [],
  isFavorite: false,
  status: 'active',
} as unknown as Device;

function setup() {
  const onClose = vi.fn();
  render(
    <RepairModal
      device={device}
      onClose={onClose}
      onEdit={vi.fn()}
      onDelete={vi.fn()}
      onToggleFavorite={vi.fn()}
    />
  );
  return { onClose, user: userEvent.setup() };
}


describe('RepairModal download menu', () => {
  it('Escape closes the menu, returns focus to its button, and leaves the modal open', async () => {
    const { user, onClose } = setup();
    const trigger = screen.getByRole('button', { name: /download/i });

    await user.click(trigger);
    expect(screen.getByRole('menu')).toBeTruthy();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    await user.keyboard('{Escape}');

    expect(screen.queryByRole('menu')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a click outside closes the menu', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('button', { name: /download/i }));
    expect(screen.getByRole('menu')).toBeTruthy();

    await user.click(screen.getByText('Desk Lamp'));
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
