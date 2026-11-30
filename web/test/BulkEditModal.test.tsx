import type { Category, Room } from '@mattervault/shared';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api.js', () => ({
  api: {
    bulkUpdateDevices: vi.fn(),
    createRoom: vi.fn(),
    createCategory: vi.fn(),
  },
}));

import { BulkEditModal } from '../src/components/BulkEditModal.js';
import { api } from '../src/lib/api.js';

const rooms = [{ id: 'r1', name: 'Kitchen' }] as Room[];
const categories = [{ id: 'c1', name: 'Lights' }] as Category[];

function setup() {
  const props = {
    selectedIds: ['d1', 'd2'],
    rooms,
    categories,
    onClose: vi.fn(),
    onSaved: vi.fn(),
    onTaxonomyChanged: vi.fn(),
  };
  render(<BulkEditModal {...props} />);
  return { props, user: userEvent.setup() };
}

/** The picker for a field, found from its label. */
function picker(label: string) {
  const field = screen.getByText(label, { selector: 'label' }).closest('div')!.parentElement!;
  return within(field).getByRole('combobox');
}

beforeEach(() => {
  vi.mocked(api.bulkUpdateDevices).mockResolvedValue({ updated: 2 } as never);
});

describe('BulkEditModal', () => {
  it('starts with every field on "Keep unchanged" and refuses to apply nothing', async () => {
    const { user } = setup();
    expect(picker('Room')).toHaveProperty('value', '__unchanged__');
    expect(picker('Category')).toHaveProperty('value', '__unchanged__');

    await user.click(screen.getByRole('button', { name: 'Apply Changes' }));

    expect(screen.getByText('Choose at least one field to update.')).toBeTruthy();
    expect(api.bulkUpdateDevices).not.toHaveBeenCalled();
  });

  it('sends only the fields that were changed', async () => {
    const { user, props } = setup();
    await user.selectOptions(picker('Category'), 'c1');
    await user.click(screen.getByRole('button', { name: 'Apply Changes' }));

    expect(api.bulkUpdateDevices).toHaveBeenCalledWith({ ids: ['d1', 'd2'], categoryId: 'c1' });
    expect(props.onSaved).toHaveBeenCalled();
  });

  it('"Clear room" sends roomId null, distinct from leaving it unchanged', async () => {
    const { user } = setup();
    await user.selectOptions(picker('Room'), 'Clear room (Unassigned)');
    await user.click(screen.getByRole('button', { name: 'Apply Changes' }));

    expect(api.bulkUpdateDevices).toHaveBeenCalledWith({ ids: ['d1', 'd2'], roomId: null });
  });

  it('a room created inline is selected, applied, and refreshes the taxonomy (MV-23)', async () => {
    vi.mocked(api.createRoom).mockResolvedValue({ id: 'r9', name: 'Garage' } as Room);
    const { user, props } = setup();

    const roomField = screen.getByText('Room', { selector: 'label' }).closest('div')!.parentElement!;
    await user.click(within(roomField).getByRole('button', { name: /new/i }));
    await user.type(screen.getByPlaceholderText('New room...'), 'Garage{Enter}');

    expect(api.createRoom).toHaveBeenCalledWith({ name: 'Garage' });
    expect(props.onTaxonomyChanged).toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Apply Changes' }));
    expect(api.bulkUpdateDevices).toHaveBeenCalledWith({ ids: ['d1', 'd2'], roomId: 'r9' });
  });

  it('shows the server error and stays open when the update fails', async () => {
    vi.mocked(api.bulkUpdateDevices).mockRejectedValue(new Error('Vault is read-only'));
    const { user, props } = setup();
    await user.selectOptions(picker('Room'), 'Kitchen');
    await user.click(screen.getByRole('button', { name: 'Apply Changes' }));

    expect(await screen.findByText('Vault is read-only')).toBeTruthy();
    expect(props.onSaved).not.toHaveBeenCalled();
  });
});
