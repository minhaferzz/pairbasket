import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { TaxonomySelect } from '../src/components/TaxonomySelect.js';


const AREAS = [
  { id: 'r1', name: 'Kitchen' },
  { id: 'r2', name: 'Office' },
];

describe('TaxonomySelect', () => {
  it('lists leading options, then the empty option, then the choices', () => {
    render(
      <TaxonomySelect
        label="Area"
        emptyOptionLabel="Clear area"
        leadingOptions={[{ id: '__keep__', name: 'Keep unchanged' }]}
        options={AREAS}
        value="__keep__"
        onChange={() => {}}
        onCreate={vi.fn()}
      />
    );
    const labels = screen.getAllByRole('option').map((o) => o.textContent);
    expect(labels).toEqual(['Keep unchanged', 'Clear area', 'Kitchen', 'Office']);
    expect(screen.getByRole('combobox')).toHaveProperty('value', '__keep__');
  });

  it('creates a new entry inline and selects it', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onCreate = vi.fn().mockResolvedValue({ id: 'r3', name: 'Garage' });
    render(
      <TaxonomySelect label="Area" options={AREAS} value="" onChange={onChange} onCreate={onCreate} />
    );

    await user.click(screen.getByRole('button', { name: /new/i }));
    await user.type(screen.getByPlaceholderText('New area...'), '  Garage {Enter}');

    expect(onCreate).toHaveBeenCalledWith('Garage');
    expect(onChange).toHaveBeenCalledWith('r3');
    // Back to the picker once created.
    expect(screen.getByRole('combobox')).toBeTruthy();
  });

  it('keeps the draft and shows the error when creating fails', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onCreate = vi.fn().mockRejectedValue(new Error('Area already exists'));
    render(
      <TaxonomySelect label="Area" options={AREAS} value="" onChange={onChange} onCreate={onCreate} />
    );

    await user.click(screen.getByRole('button', { name: /new/i }));
    await user.type(screen.getByPlaceholderText('New area...'), 'Kitchen');
    await user.click(screen.getByRole('button', { name: 'Add' }));

    expect(await screen.findByText('Area already exists')).toBeTruthy();
    expect(screen.getByPlaceholderText('New area...')).toHaveProperty('value', 'Kitchen');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('Escape cancels creating without selecting anything', async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn();
    render(<TaxonomySelect label="Area" options={AREAS} value="" onChange={() => {}} onCreate={onCreate} />);

    await user.click(screen.getByRole('button', { name: /new/i }));
    await user.type(screen.getByPlaceholderText('New area...'), 'Attic{Escape}');

    expect(screen.queryByPlaceholderText('New area...')).toBeNull();
    expect(onCreate).not.toHaveBeenCalled();
  });
});
