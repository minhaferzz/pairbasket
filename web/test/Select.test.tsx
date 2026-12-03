import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { inputClass } from '../src/components/Field.js';
import { Select } from '../src/components/Select.js';

describe('Select', () => {
  it('is a native select with the browser arrow removed and the app chevron drawn instead', () => {
    render(
      <Select aria-label="Status" defaultValue="active">
        <option value="active">Active</option>
        <option value="retired">Retired</option>
      </Select>
    );
    const select = screen.getByRole('combobox', { name: 'Status' });
    expect(select.tagName).toBe('SELECT');
    expect(select.className).toContain('appearance-none');
    // The text fields' own look (border, fill, inset, focus), with room on the right for the chevron.
    expect(select.className).toContain(inputClass());
    expect(select.className).toMatch(/\bpr-9\b/);
    expect(select.parentElement!.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
  });

  it('passes value, onChange and other attributes through', async () => {
    const onChange = vi.fn();
    render(
      <Select aria-label="Area" value="a" onChange={onChange} disabled={false} name="area">
        <option value="a">Kitchen</option>
        <option value="b">Office</option>
      </Select>
    );
    const select = screen.getByRole('combobox', { name: 'Area' });
    expect(select.getAttribute('name')).toBe('area');
    await userEvent.setup().selectOptions(select, 'b');
    expect(onChange).toHaveBeenCalled();
  });

  it('has a compact size for toolbars and an optional wrapper width', () => {
    render(
      <Select aria-label="Strategy" size="sm" wrapperClassName="w-auto" defaultValue="skip">
        <option value="skip">Skip duplicates</option>
      </Select>
    );
    const select = screen.getByRole('combobox', { name: 'Strategy' });
    expect(select.className).toMatch(/\bpy-1\.5\b/);
    expect(select.parentElement!.className).toContain('w-auto');
  });
});
