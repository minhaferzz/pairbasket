import { screen } from '@testing-library/react';
import { render } from './queries.js';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AREAS, homekitCode, makeDevice, matterCode } from './fixtures.js';

vi.mock('../src/components/QrDisplay.js', () => ({ QrDisplay: () => null }));

import { FlipThrough } from '../src/components/FlipThrough.js';

const eve = makeDevice({
  name: 'Eve Energy',
  areaId: 'area-office',
  codes: [matterCode('3497-011-2332', 'c-m'), homekitCode('482-91-357', null, 'c-h')],
});
const lamp = makeDevice({ name: 'Floor Lamp', codes: [matterCode('1176-191-6499', 'c-l')] });

function setup(protocols: string[] = []) {
  const onClose = vi.fn();
  render(<FlipThrough devices={[eve, lamp]} protocols={protocols} scope="All devices" onClose={onClose} />, {
    lists: { areas: AREAS },
  });
  return { onClose, user: userEvent.setup() };
}

describe('FlipThrough', () => {
  it('shows one code per step and moves with the arrow keys', async () => {
    const { user } = setup();
    expect(screen.getByText('1 of 3')).toBeTruthy();
    expect(screen.getByText('Eve Energy')).toBeTruthy();
    expect(screen.getByText('3497-011-2332')).toBeTruthy();

    await user.keyboard('{ArrowRight}');
    expect(screen.getByText('2 of 3')).toBeTruthy();
    expect(screen.getByLabelText('HomeKit setup code 482-91-357')).toBeTruthy();

    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(screen.getByText('3 of 3')).toBeTruthy();
    expect(screen.getByText('Floor Lamp')).toBeTruthy();

    await user.keyboard('{ArrowLeft}');
    expect(screen.getByText('2 of 3')).toBeTruthy();
  });

  it('only includes codes of the filtered protocols', () => {
    setup(['homekit']);
    expect(screen.getByText('1 of 1')).toBeTruthy();
    expect(screen.getByLabelText('HomeKit setup code 482-91-357')).toBeTruthy();
  });

  it('marks codes paired for this session and closes on Escape', async () => {
    const { user, onClose } = setup();
    // One button for desktop (beside Copy), one in the phone's bottom bar; CSS picks one.
    await user.click(screen.getAllByRole('button', { name: 'Mark paired' })[0]!);
    for (const b of screen.getAllByRole('button', { name: 'Paired' })) {
      expect(b.getAttribute('aria-pressed')).toBe('true');
    }
    expect(screen.getByText(/1 paired/)).toBeTruthy();
    await user.keyboard('{ArrowRight}p');
    expect(screen.getByText(/2 paired/)).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });
});
