import type { Device } from '@pairbasket/shared';
import { render, screen, within } from '@testing-library/react';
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
import { render as renderWithLists } from './queries.js';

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
  external: [],
  isFavorite: false,
  status: 'active',
} as unknown as Device;

function setup() {
  const onClose = vi.fn();
  render(<RepairModal device={device} onClose={onClose} onEdit={vi.fn()} onDelete={vi.fn()} />);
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

  it('includes a cache-busting query param on the saved sticker photo URL', () => {
    render(
      <RepairModal
        device={{ ...device, stickerImagePath: 'sticker-abc.jpg' }}
        onClose={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />
    );
    const img = screen.getByAltText('Device sticker') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('/api/v1/devices/d1/images/sticker?v=sticker-abc.jpg');
  });
});

describe('RepairModal links to other systems', () => {
  const linked = {
    ...device,
    external: [
      { source: 'my-sheet', id: 'desk-lamp' },
      { source: 'homeassistant', id: 'a'.repeat(32) },
    ],
  } as Device;
  const show = (homeAssistantUrl: string | null) =>
    renderWithLists(<RepairModal device={linked} onClose={vi.fn()} onEdit={vi.fn()} onDelete={vi.fn()} />, {
      lists: { settings: { homeAssistant: { url: homeAssistantUrl, hasToken: true, ignored: [] } } },
    });

  it('lists each system’s id, Home Assistant first, with its page there and Copy HA card', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    show('http://ha.local:8123');
    const box = screen.getByRole('region', { name: 'Linked to' });
    expect(
      within(box)
        .getAllByRole('listitem')
        .map((card) => card.querySelector('p')?.textContent)
    ).toEqual(['Home Assistant', 'my-sheet']);
    expect(within(box).getByText('desk-lamp')).toBeTruthy();
    // A long id keeps its start and end, whole on hover and when copied.
    expect(within(box).getByTitle('a'.repeat(32)).textContent).toBe(`${'a'.repeat(8)}…${'a'.repeat(8)}`);
    expect(within(box).getByTitle('a'.repeat(32)).className).toMatch(/\btruncate\b/);
    // Its name not known yet: the first line names the system, so there's no tag as well.
    expect(within(box).queryByTitle('Home Assistant')).toBeNull();
    await user.click(within(box).getByRole('button', { name: 'Copy home assistant id' }));
    expect(writeText).toHaveBeenLastCalledWith('a'.repeat(32));
    // Its actions are in a ⋯ menu: Open there, and Copy dashboard card.
    await user.click(within(box).getByRole('button', { name: 'More for Home Assistant' }));
    const open = within(box).getByRole('menuitem', { name: /Open in Home Assistant/ });
    expect(open.getAttribute('href')).toBe(`http://ha.local:8123/config/devices/device/${'a'.repeat(32)}`);
    expect(open.getAttribute('target')).toBe('_blank');
    await user.click(within(box).getByRole('menuitem', { name: /Copy dashboard card/ }));
    expect(writeText).toHaveBeenLastCalledWith(
      `type: markdown\ncontent: >-\n  [Desk Lamp](${window.location.origin}/#device/homeassistant/${'a'.repeat(32)})`
    );
    expect(within(box).getByRole('button', { name: 'Copied the dashboard card' })).toBeTruthy();
  });

  it('shows the Home Assistant device name when Home Assistant devices are cached', () => {
    renderWithLists(<RepairModal device={linked} onClose={vi.fn()} onEdit={vi.fn()} onDelete={vi.fn()} />, {
      lists: {
        settings: { homeAssistant: { url: 'http://ha.local:8123', hasToken: true, ignored: [] } },
        homeAssistantDevices: {
          url: 'http://ha.local:8123',
          version: '2026.12.1',
          devices: [
            {
              id: 'a'.repeat(32),
              name: 'Office Desk Lamp',
              manufacturer: 'Acme',
              model: 'L1',
              serialNumber: null,
              area: 'Office',
              integration: 'matter',
            },
          ],
        },
      },
    });
    const box = screen.getByRole('region', { name: 'Linked to' });
    expect(within(box).getByText('Office Desk Lamp')).toBeTruthy();
    // The system as a short tag, named in full on hover and to screen readers.
    const tag = within(box).getByTitle('Home Assistant');
    expect(tag.querySelector('[aria-hidden="true"]')?.textContent).toBe('HA');
    expect(tag.textContent).toBe('HAHome Assistant');
  });

  it('has no link to Home Assistant without its address, only Copy dashboard card', async () => {
    const user = userEvent.setup();
    show(null);
    const box = screen.getByRole('region', { name: 'Linked to' });
    await user.click(within(box).getByRole('button', { name: 'More for Home Assistant' }));
    expect(
      within(box)
        .getAllByRole('menuitem')
        .map((item) => item.textContent)
    ).toEqual(['Copy dashboard cardA Markdown card that opens this device’s codes']);
    expect(within(box).queryByRole('link')).toBeNull();
  });

  it('isn’t there for a device with no links', () => {
    setup();
    expect(screen.queryByRole('region', { name: 'Linked to' })).toBeNull();
  });
});
