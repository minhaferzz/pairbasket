import type { Area, Category } from '@pairbasket/shared';
import { screen, within } from '@testing-library/react';
import { refreshed, render } from './queries.js';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api.js', async () => ({
  api: {
    ...(await import('./apiMock.js')).reads(),
    bulkUpdateDevices: vi.fn(),
    createArea: vi.fn(),
    createCategory: vi.fn(),
  },
}));

import { BulkEditModal } from '../src/components/BulkEditModal.js';
import { api } from '../src/lib/api.js';

const areas = [{ id: 'r1', name: 'Kitchen' }] as Area[];
const categories = [{ id: 'c1', name: 'Lights' }] as Category[];

function setup() {
  const props = {
    selectedIds: ['d1', 'd2'],
    onClose: vi.fn(),
    onSaved: vi.fn(),
  };
  render(<BulkEditModal {...props} />, {
    lists: { areas, categories, tags: [{ id: 't1', name: 'Thread' }], devices: [] },
  });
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
    expect(picker('Area')).toHaveProperty('value', '__unchanged__');
    expect(picker('Category')).toHaveProperty('value', '__unchanged__');

    await user.click(screen.getByRole('button', { name: 'Apply changes' }));

    expect(screen.getByText('Choose at least one field to update.')).toBeTruthy();
    expect(api.bulkUpdateDevices).not.toHaveBeenCalled();
  });

  it('sends only the fields that were changed', async () => {
    const { user, props } = setup();
    await user.selectOptions(picker('Category'), 'c1');
    await user.click(screen.getByRole('button', { name: 'Apply changes' }));

    expect(api.bulkUpdateDevices).toHaveBeenCalledWith({ ids: ['d1', 'd2'], categoryId: 'c1' });
    expect(props.onSaved).toHaveBeenCalled();
    expect(refreshed()).toEqual(['devices', 'meta', 'tags']);
  });

  it('"Clear area" sends areaId null, distinct from leaving it unchanged', async () => {
    const { user } = setup();
    await user.selectOptions(picker('Area'), 'Clear area (Unassigned)');
    await user.click(screen.getByRole('button', { name: 'Apply changes' }));

    expect(api.bulkUpdateDevices).toHaveBeenCalledWith({ ids: ['d1', 'd2'], areaId: null });
  });

  it('an area created inline is selected, applied, and refreshes the taxonomy', async () => {
    vi.mocked(api.createArea).mockResolvedValue({ id: 'r9', name: 'Garage' } as Area);
    const { user } = setup();

    const areaField = screen.getByText('Area', { selector: 'label' }).closest('div')!.parentElement!;
    await user.click(within(areaField).getByRole('button', { name: /new/i }));
    await user.type(screen.getByPlaceholderText('New area...'), 'Garage{Enter}');

    expect(api.createArea).toHaveBeenCalledWith({ name: 'Garage' });
    // Only the areas are read again: devices hold an area's id, so a new one changes none of them.
    expect(refreshed()).toEqual(['areas']);

    await user.click(screen.getByRole('button', { name: 'Apply changes' }));
    expect(api.bulkUpdateDevices).toHaveBeenCalledWith({ ids: ['d1', 'd2'], areaId: 'r9' });
  });

  it('is a dialog named by its heading; Escape backs out of a new area first, then closes it', async () => {
    const { user, props } = setup();
    expect(screen.getByRole('dialog', { name: /Bulk edit \(2 devices\)/ })).toBeTruthy();

    const areaField = screen.getByText('Area', { selector: 'label' }).closest('div')!.parentElement!;
    await user.click(within(areaField).getByRole('button', { name: /new/i }));
    await user.type(screen.getByPlaceholderText('New area...'), 'Gar');
    await user.keyboard('{Escape}');
    await vi.waitFor(() => expect(screen.queryByPlaceholderText('New area...')).toBeNull());
    expect(props.onClose).not.toHaveBeenCalled();

    await user.keyboard('{Escape}');
    await vi.waitFor(() => expect(props.onClose).toHaveBeenCalledTimes(1));
  });

  it('shows the server error and stays open when the update fails', async () => {
    vi.mocked(api.bulkUpdateDevices).mockRejectedValue(new Error('Vault is read-only'));
    const { user, props } = setup();
    await user.selectOptions(picker('Area'), 'Kitchen');
    await user.click(screen.getByRole('button', { name: 'Apply changes' }));

    expect(await screen.findByText('Vault is read-only')).toBeTruthy();
    expect(props.onSaved).not.toHaveBeenCalled();
  });

  it('adds tags picked from the vault’s, in the vault’s spelling', async () => {
    const { user } = setup();
    await user.type(screen.getByLabelText(/Add tags/), 'thread{Enter}Garage{Enter}');
    await user.click(screen.getByRole('button', { name: 'Apply changes' }));
    expect(api.bulkUpdateDevices).toHaveBeenCalledWith({ ids: ['d1', 'd2'], addTags: ['Thread', 'Garage'] });
  });
});
