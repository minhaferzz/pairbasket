import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { TagInput } from '../src/components/TagInput.js';

const VAULT = [
  { name: 'Thread', count: 12 },
  { name: 'Apple Home', count: 7 },
  { name: 'Home Assistant', count: 3 },
  { name: 'Battery', count: 1 },
];

function setup(initial: string[] = [], onSubmit = vi.fn()) {
  const seen: string[][] = [];
  function Field() {
    const [tags, setTags] = useState(initial);
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit(tags);
        }}>
        <label htmlFor="tags">Tags</label>
        <TagInput
          id="tags"
          value={tags}
          onChange={(next) => {
            seen.push(next);
            setTags(next);
          }}
          suggestions={VAULT}
        />
        <button type="submit">Save</button>
      </form>
    );
  }
  render(<Field />);
  const input = screen.getByLabelText('Tags');
  const chips = () =>
    screen.queryAllByRole('button', { name: /^Remove / }).map((b) => b.getAttribute('aria-label')!.slice(7));
  return { user: userEvent.setup(), input, chips, seen, onSubmit };
}

const options = () =>
  within(screen.getByRole('listbox'))
    .getAllByRole('option')
    .map((o) => o.textContent);

describe('TagInput', () => {
  it('suggests the most-used tags on focus, without the ones already added', async () => {
    const { user, input } = setup(['Apple Home']);
    await user.click(input);
    expect(screen.getByRole('listbox', { name: 'Most used tags' })).toBeTruthy();
    expect(options()).toEqual(['Thread12', 'Home Assistant3', 'Battery1']);
  });

  it('narrows to matches while typing, those starting with the text first, and offers a new tag', async () => {
    const { user, input } = setup();
    await user.type(input, 'ho');
    // "Home Assistant" starts with it; "Apple Home" only contains it.
    expect(options()).toEqual(['Home Assistant3', 'Apple Home7', 'Add “ho” as a new tag']);
  });

  it('reuses the vault’s spelling: typing "thread" adds "Thread", with no new-tag offer', async () => {
    const { user, input, chips } = setup();
    await user.type(input, 'thread');
    expect(options()).toEqual(['Thread12']);
    await user.keyboard('{Enter}');
    expect(chips()).toEqual(['Thread']);
  });

  it('adds a new tag, by Enter or by choosing the offer', async () => {
    const { user, input, chips } = setup();
    await user.type(input, 'Zigbee{Enter}');
    await user.type(input, 'Matter');
    await user.click(screen.getByRole('option', { name: /Add “Matter” as a new tag/ }));
    expect(chips()).toEqual(['Zigbee', 'Matter']);
  });

  it('picks a suggestion with the arrow keys', async () => {
    const { user, input, chips } = setup();
    await user.click(input);
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    expect(chips()).toEqual(['Apple Home']);
  });

  it('adds at a comma, and takes several pasted at once', async () => {
    const { user, input, chips } = setup();
    await user.type(input, 'Battery,');
    expect(chips()).toEqual(['Battery']);
    await user.click(input);
    await user.paste('Thread, Kitchen lights, Batt');
    expect(chips()).toEqual(['Battery', 'Thread', 'Kitchen lights']);
    expect((input as HTMLInputElement).value).toBe('Batt');
  });

  it('removes with × or with Backspace in an empty field', async () => {
    const { user, input, chips } = setup(['Thread', 'Battery']);
    await user.click(screen.getByRole('button', { name: 'Remove Thread' }));
    expect(chips()).toEqual(['Battery']);
    await user.click(input);
    await user.keyboard('{Backspace}');
    expect(chips()).toEqual([]);
  });

  it('keeps a typed tag when the field is left, so Save doesn’t lose it', async () => {
    const { user, input, onSubmit } = setup();
    await user.type(input, 'Garage');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSubmit).toHaveBeenCalledWith(['Garage']);
  });

  it('leaves Enter to the form when nothing is typed or chosen', async () => {
    const { user, input, onSubmit } = setup(['Thread']);
    await user.click(input);
    await user.keyboard('{Enter}');
    expect(onSubmit).toHaveBeenCalledWith(['Thread']);
  });

  it('Escape closes the suggestions, not whatever the field sits in', async () => {
    const { user, input } = setup();
    const outside = vi.fn();
    document.addEventListener('keydown', outside);
    await user.click(input);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(outside).not.toHaveBeenCalled();
    document.removeEventListener('keydown', outside);
  });
});
