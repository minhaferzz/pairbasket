import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ToolbarButton, ToolbarSelect, toolbarControl } from '../src/components/ToolbarControl.js';

describe('toolbar controls', () => {
  it('share one look, on or off, in green or amber', () => {
    expect(toolbarControl()).toContain('border-slate-200');
    expect(toolbarControl({ active: true })).toContain('border-brand-500');
    expect(toolbarControl({ active: true, tone: 'amber' })).toContain('border-amber-500');
    // None hides its focus: the app's ring shows for every toolbar control.
    expect(toolbarControl()).not.toMatch(/outline-none|focus:ring/);
  });

  it('a chip says whether it’s pressed; a plain toolbar button doesn’t', () => {
    render(
      <>
        <ToolbarButton pressed>Retired</ToolbarButton>
        <ToolbarButton pressed={false}>All</ToolbarButton>
        <ToolbarButton active>Filters (2)</ToolbarButton>
      </>
    );
    expect(screen.getByRole('button', { name: 'Retired' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'All' }).getAttribute('aria-pressed')).toBe('false');
    const filters = screen.getByRole('button', { name: 'Filters (2)' });
    expect(filters.hasAttribute('aria-pressed')).toBe(false);
    expect(filters.className).toContain('border-brand-500');
    expect(filters.getAttribute('type')).toBe('button');
  });

  it('a toolbar select looks like the others', () => {
    render(
      <ToolbarSelect aria-label="Sort devices" defaultValue="name">
        <option value="name">Sort: Name</option>
      </ToolbarSelect>
    );
    const select = screen.getByRole('combobox', { name: 'Sort devices' });
    expect(select.className).toContain(toolbarControl());
  });
});
