/**
 * InstanceSwitcher.test.tsx – alphabetical order, pinned-first, and the
 * search field (hidden up to 5 instances, filtering, Escape clears, no-matches).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../../../test/renderWithProviders';
import { useCanvasStore } from '../../../stores/canvas.store';

const mockInstances = vi.hoisted(() => ({
  list: [] as { id: string; label: string; is_owner?: boolean }[],
}));
vi.mock('../../../hooks/useInstance', () => ({
  useInstances: () => ({ data: mockInstances.list, isLoading: false }),
}));
const mockMe = vi.hoisted(() => ({ isAdmin: false }));
vi.mock('../../../hooks/useMe', () => ({
  useMe: () => ({ data: { email: 'a@b.de', isAdmin: mockMe.isAdmin } }),
}));

import { InstanceSwitcher } from '../InstanceSwitcher';

const LABELS = ['uke.de', 'ukaachen.de', 'charite.de', 'ukm.de', 'Zeta.de', 'alpha.de'];
const make = (labels: string[]) => labels.map((label, i) => ({ id: `i${i}`, label }));

function rowLabels() {
  return screen.getAllByRole('listitem').map((li) => li.querySelector('button')?.textContent ?? '');
}

beforeEach(() => {
  localStorage.clear();
  mockMe.isAdmin = false;
  useCanvasStore.setState({ activeInstanceId: null });
  mockInstances.list = make(LABELS);
});

describe('InstanceSwitcher', () => {
  it('sorts instances alphabetically, case-insensitively', () => {
    renderWithProviders(<InstanceSwitcher />, { route: '/app' });
    expect(rowLabels()).toEqual([
      'alpha.de',
      'charite.de',
      'ukaachen.de',
      'uke.de',
      'ukm.de',
      'Zeta.de',
    ]);
  });

  it('keeps pinned instances first, alphabetical within each group', () => {
    localStorage.setItem('dsf-pinned-instances', JSON.stringify(['i0', 'i4']));
    renderWithProviders(<InstanceSwitcher />, { route: '/app' });
    expect(rowLabels()).toEqual([
      'uke.de',
      'Zeta.de',
      'alpha.de',
      'charite.de',
      'ukaachen.de',
      'ukm.de',
    ]);
  });

  it('hides the search field with 5 or fewer instances', () => {
    mockInstances.list = make(LABELS.slice(0, 5));
    renderWithProviders(<InstanceSwitcher />, { route: '/app' });
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
  });

  it('shows the search field with more than 5 instances', () => {
    renderWithProviders(<InstanceSwitcher />, { route: '/app' });
    expect(screen.getByRole('searchbox', { name: 'Search instances' })).toBeInTheDocument();
  });

  it('filters by case-insensitive substring', async () => {
    renderWithProviders(<InstanceSwitcher />, { route: '/app' });
    await userEvent.type(screen.getByRole('searchbox'), 'UK');
    expect(rowLabels()).toEqual(['ukaachen.de', 'uke.de', 'ukm.de']);
  });

  it('clears the field on Escape', async () => {
    renderWithProviders(<InstanceSwitcher />, { route: '/app' });
    const input = screen.getByRole('searchbox');
    await userEvent.type(input, 'uk');
    await userEvent.keyboard('{Escape}');
    expect(input).toHaveValue('');
    expect(rowLabels()).toHaveLength(6);
  });

  it('shows a no-matches line when nothing matches', async () => {
    renderWithProviders(<InstanceSwitcher />, { route: '/app' });
    await userEvent.type(screen.getByRole('searchbox'), 'zzz');
    expect(screen.getByText('No matches')).toBeInTheDocument();
    expect(screen.queryAllByRole('listitem')).toHaveLength(0);
  });

  describe('own instances first (admin)', () => {
    const owned = (labels: string[], ownedLabels: string[]) =>
      labels.map((label, i) => ({ id: `i${i}`, label, is_owner: ownedLabels.includes(label) }));

    beforeEach(() => {
      mockMe.isAdmin = true;
    });

    it('lists owned instances first, then a divider, then the others, each alphabetical', () => {
      mockInstances.list = owned(LABELS, ['uke.de', 'alpha.de']);
      renderWithProviders(<InstanceSwitcher />, { route: '/app' });
      expect(rowLabels()).toEqual([
        'alpha.de',
        'uke.de',
        'charite.de',
        'ukaachen.de',
        'ukm.de',
        'Zeta.de',
      ]);
      const separator = screen.getByRole('separator');
      const items = screen.getAllByRole('listitem');
      // The divider sits between the second and third row.
      expect(
        items[1].compareDocumentPosition(separator) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(
        items[2].compareDocumentPosition(separator) & Node.DOCUMENT_POSITION_PRECEDING,
      ).toBeTruthy();
    });

    it('keeps manual pins first inside each group', () => {
      mockInstances.list = owned(LABELS, ['uke.de', 'alpha.de', 'ukm.de']);
      localStorage.setItem('dsf-pinned-instances', JSON.stringify(['i2', 'i4']));
      renderWithProviders(<InstanceSwitcher />, { route: '/app' });
      // i2 = charite.de (other), i4 = Zeta.de (other); owned has no pins.
      expect(rowLabels()).toEqual([
        'alpha.de',
        'uke.de',
        'ukm.de',
        'charite.de',
        'Zeta.de',
        'ukaachen.de',
      ]);
    });

    it('filters both groups and drops the divider when one group is empty', async () => {
      mockInstances.list = owned(LABELS, ['uke.de', 'alpha.de']);
      renderWithProviders(<InstanceSwitcher />, { route: '/app' });
      await userEvent.type(screen.getByRole('searchbox'), 'uk');
      expect(rowLabels()).toEqual(['uke.de', 'ukaachen.de', 'ukm.de']);
      expect(screen.getByRole('separator')).toBeInTheDocument();
      await userEvent.clear(screen.getByRole('searchbox'));
      await userEvent.type(screen.getByRole('searchbox'), 'alpha');
      expect(rowLabels()).toEqual(['alpha.de']);
      expect(screen.queryByRole('separator')).not.toBeInTheDocument();
    });

    it('shows no divider when the admin owns nothing or everything', () => {
      mockInstances.list = owned(LABELS, []);
      const { unmount } = renderWithProviders(<InstanceSwitcher />, { route: '/app' });
      expect(screen.queryByRole('separator')).not.toBeInTheDocument();
      unmount();
      mockInstances.list = owned(LABELS, LABELS);
      renderWithProviders(<InstanceSwitcher />, { route: '/app' });
      expect(screen.queryByRole('separator')).not.toBeInTheDocument();
    });
  });

  it('leaves the list unchanged for non-admins even when rows carry is_owner', () => {
    mockInstances.list = LABELS.map((label, i) => ({ id: `i${i}`, label, is_owner: i === 0 }));
    renderWithProviders(<InstanceSwitcher />, { route: '/app' });
    expect(screen.queryByRole('separator')).not.toBeInTheDocument();
    expect(rowLabels()).toEqual([
      'alpha.de',
      'charite.de',
      'ukaachen.de',
      'uke.de',
      'ukm.de',
      'Zeta.de',
    ]);
  });

  it('keeps long labels on one line with the full label as title', () => {
    const long = 'universitaetsklinikum-mit-sehr-langem-namen.example.de';
    mockInstances.list = [{ id: 'x', label: long }];
    renderWithProviders(<InstanceSwitcher />, { route: '/app' });
    const button = screen.getByRole('button', { name: long });
    expect(button).toHaveClass('truncate');
    expect(button).toHaveAttribute('title', long);
  });
});
