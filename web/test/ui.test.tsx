import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Button, CloseButton, IconButton, TextButton, buttonClass } from '../src/components/Button.js';
import { Card, EmptyState, cardClass } from '../src/components/Card.js';
import { Chip, RemoveChip } from '../src/components/Chip.js';
import { Field, TextInput, inputClass } from '../src/components/Field.js';
import { Notice } from '../src/components/Notice.js';
import { Segmented } from '../src/components/Segmented.js';
import { Switch } from '../src/components/Switch.js';

describe('Button', () => {
  it('is a plain button unless told otherwise, so it never submits a form by accident', () => {
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <Button>Cancel</Button>
        <Button type="submit" variant="primary">
          Save
        </Button>
      </form>
    );
    expect(screen.getByRole('button', { name: 'Cancel' }).getAttribute('type')).toBe('button');
    expect(screen.getByRole('button', { name: 'Save' }).getAttribute('type')).toBe('submit');
  });

  it('takes its look from its variant and size, and layout from className', () => {
    render(
      <Button variant="danger-soft" size="sm" className="shrink-0">
        Delete
      </Button>
    );
    const button = screen.getByRole('button', { name: 'Delete' });
    expect(button.className).toContain(buttonClass({ variant: 'danger-soft', size: 'sm' }));
    expect(button.className).toContain('shrink-0');
  });

  it('an icon button is named by its label, which also shows on hover', () => {
    render(
      <IconButton label="Rename area" tone="brand">
        <svg />
      </IconButton>
    );
    const button = screen.getByRole('button', { name: 'Rename area' });
    expect(button.getAttribute('title')).toBe('Rename area');
  });

  it('a dialog’s close button is called Close', async () => {
    const onClick = vi.fn();
    render(<CloseButton onClick={onClick} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Close' }));
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('a text button is still a button', () => {
    render(<TextButton tone="muted">Clear all</TextButton>);
    expect(screen.getByRole('button', { name: 'Clear all' }).getAttribute('type')).toBe('button');
  });
});

describe('Field', () => {
  it('ties its label to the field, with a hint read as part of the name', () => {
    render(
      <Field htmlFor="serial" label="Serial number" hint="(optional)">
        <TextInput id="serial" />
      </Field>
    );
    const input = screen.getByRole('textbox', { name: 'Serial number (optional)' });
    expect(input.className).toContain(inputClass());
    expect(input.getAttribute('type')).toBe('text');
  });

  it('a field whose text has been read gets the green border instead of the grey one', () => {
    render(<TextInput aria-label="Code" valid />);
    const cls = screen.getByRole('textbox', { name: 'Code' }).className;
    expect(cls).toContain('border-emerald-500');
    expect(cls).not.toContain('border-line');
  });
});

describe('Notice', () => {
  it('an error is announced as it appears; other notices are a polite status', () => {
    render(
      <>
        <Notice>Couldn’t save.</Notice>
        <Notice tone="success">Saved.</Notice>
      </>
    );
    expect(screen.getByRole('alert').textContent).toBe('Couldn’t save.');
    expect(screen.getByRole('status').textContent).toBe('Saved.');
  });
});

describe('Chip', () => {
  it('a filter chip says what pressing it does', async () => {
    const onRemove = vi.fn();
    render(
      <>
        <Chip tone="amber">Incomplete</Chip>
        <RemoveChip onRemove={onRemove}>Area: Kitchen</RemoveChip>
      </>
    );
    expect(screen.getByText('Incomplete').tagName).toBe('SPAN');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Remove Area: Kitchen' }));
    expect(onRemove).toHaveBeenCalledOnce();
  });
});

describe('Card', () => {
  it('cards and empty states share their look', () => {
    render(
      <>
        <Card data-testid="card">Areas</Card>
        <EmptyState>Trash is empty.</EmptyState>
      </>
    );
    expect(screen.getByTestId('card').className).toContain(cardClass);
    expect(screen.getByText('Trash is empty.').className).toContain('border-dashed');
  });
});

describe('Segmented', () => {
  function Theme({ onChange }: { onChange?: (v: string) => void }) {
    const [value, setValue] = useState<'system' | 'light' | 'dark'>('system');
    return (
      <Segmented
        kind="radio"
        label="Theme"
        value={value}
        onChange={(v) => {
          setValue(v);
          onChange?.(v);
        }}
        options={[
          { value: 'system', label: 'System' },
          { value: 'light', label: 'Light' },
          { value: 'dark', label: 'Dark' },
        ]}
      />
    );
  }

  it('is a radio group with only the picked option in the Tab order', () => {
    render(<Theme />);
    expect(screen.getByRole('radiogroup', { name: 'Theme' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'System' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('radio', { name: 'System' }).tabIndex).toBe(0);
    expect(screen.getByRole('radio', { name: 'Dark' }).tabIndex).toBe(-1);
  });

  it('the arrow keys, Home and End move between options and pick them', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<Theme onChange={onChange} />);
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'System' }));
    await user.keyboard('{ArrowRight}');
    expect(onChange).toHaveBeenLastCalledWith('light');
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Light' }));
    await user.keyboard('{End}');
    expect(onChange).toHaveBeenLastCalledWith('dark');
    await user.keyboard('{ArrowRight}');
    expect(onChange).toHaveBeenLastCalledWith('system');
    await user.keyboard('{ArrowLeft}');
    expect(onChange).toHaveBeenLastCalledWith('dark');
  });

  it('as tabs, each option is a tab marked selected', () => {
    render(
      <Segmented
        kind="tabs"
        label="How to get the code"
        value="photo"
        onChange={() => {}}
        options={[
          { value: 'camera', label: 'Camera' },
          { value: 'photo', label: 'Photo' },
        ]}
      />
    );
    expect(screen.getByRole('tablist', { name: 'How to get the code' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Photo' }).getAttribute('aria-selected')).toBe('true');
  });
});

describe('Switch', () => {
  it('can be named by its visible label and described by a hint', async () => {
    const onChange = vi.fn();
    render(
      <>
        <span id="lbl">Scan several</span>
        <p id="hint">Each code is saved as soon as it’s read.</p>
        <Switch checked={false} onChange={onChange} labelledBy="lbl" describedBy="hint" />
      </>
    );
    const sw = screen.getByRole('switch', { name: 'Scan several' });
    expect(sw.getAttribute('aria-describedby')).toBe('hint');
    await userEvent.setup().click(sw);
    expect(onChange).toHaveBeenCalledWith(true);
  });
});
