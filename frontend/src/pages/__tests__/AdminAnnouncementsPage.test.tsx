/**
 * AdminAnnouncementsPage.test.tsx – the operator announcements admin page.
 * announcementsApi is mocked; asserts the list grouping, that an invalid link
 * shows an inline error and sends nothing, that a valid submit posts the
 * payload with the step-up code and null for an empty link/end, that
 * withdrawing asks for confirmation before calling the API, and that the
 * preview follows the typed title.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient } from '@tanstack/react-query';
import { renderWithProviders } from '../../test/renderWithProviders';
import type { Announcement } from '../../api/announcements.api';

const useMe = vi.hoisted(() => vi.fn());
vi.mock('../../hooks/useMe', () => ({ useMe }));

const { listMock, createMock, updateMock, withdrawMock } = vi.hoisted(() => ({
  listMock: vi.fn(),
  createMock: vi.fn().mockResolvedValue({}),
  updateMock: vi.fn().mockResolvedValue({}),
  withdrawMock: vi.fn().mockResolvedValue({}),
}));
vi.mock('../../api/announcements.api', () => ({
  announcementsApi: {
    list: listMock,
    create: createMock,
    update: updateMock,
    withdraw: withdrawMock,
  },
}));

import { AdminAnnouncementsPage } from '../AdminAnnouncementsPage';

function item(over: Partial<Announcement> = {}): Announcement {
  return {
    id: 'a-1',
    title_de: 'Wartung',
    title_en: 'Maintenance',
    body_de: 'Am Samstag.',
    body_en: 'On Saturday.',
    link_url: null,
    severity: 'NORMAL',
    audience: 'ALL',
    starts_at: '2026-12-01T08:00:00.000Z',
    ends_at: null,
    created_by: 'admin@imi.example.de',
    created_at: '2026-12-01T07:00:00.000Z',
    updated_at: '2026-12-01T07:00:00.000Z',
    withdrawn_at: null,
    status: 'ACTIVE',
    ...over,
  };
}

async function openForm() {
  fireEvent.click(await screen.findByRole('button', { name: 'New announcement' }));
  return screen.findByRole('form', { name: 'New announcement' });
}

function fill(form: HTMLElement, link = '') {
  fireEvent.change(within(form).getByLabelText(/Title \(German\)/), { target: { value: 'Titel' } });
  fireEvent.change(within(form).getByLabelText(/Title \(English\)/), {
    target: { value: 'Title' },
  });
  fireEvent.change(within(form).getByLabelText(/Text \(German\)/), { target: { value: 'Text' } });
  fireEvent.change(within(form).getByLabelText(/Text \(English\)/), { target: { value: 'Body' } });
  fireEvent.change(within(form).getByLabelText(/Link/), { target: { value: link } });
  fireEvent.change(within(form).getByPlaceholderText('000000'), { target: { value: '123456' } });
}

describe('AdminAnnouncementsPage', () => {
  beforeEach(() => {
    listMock.mockReset();
    listMock.mockResolvedValue([
      item(),
      item({
        id: 'a-2',
        title_en: 'Old',
        status: 'WITHDRAWN',
        withdrawn_at: '2026-12-02T00:00:00Z',
      }),
    ]);
    createMock.mockClear();
    withdrawMock.mockClear();
    useMe.mockReturnValue({ data: { email: 'admin@imi.example.de', isAdmin: true } });
  });

  it('groups the list by status', async () => {
    renderWithProviders(<AdminAnnouncementsPage />);
    expect(await screen.findByRole('region', { name: 'Active' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Withdrawn' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Scheduled' })).not.toBeInTheDocument();
  });

  it('shows an inline error for an invalid link and sends nothing', async () => {
    renderWithProviders(<AdminAnnouncementsPage />);
    const form = await openForm();
    fill(form, 'javascript:alert(1)');
    fireEvent.click(within(form).getByRole('button', { name: 'Publish' }));
    expect(
      await within(form).findByText('Enter a valid http:// or https:// address.'),
    ).toBeInTheDocument();
    expect(createMock).not.toHaveBeenCalled();
  });

  it('posts the payload with the step-up code and null for an empty link and end', async () => {
    renderWithProviders(<AdminAnnouncementsPage />);
    const form = await openForm();
    fill(form, '');
    fireEvent.change(within(form).getByLabelText(/Visible from/), {
      target: { value: '2026-12-20T10:00' },
    });
    fireEvent.click(within(form).getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(createMock).toHaveBeenCalledTimes(1));
    const [body, code] = createMock.mock.calls[0];
    expect(code).toBe('123456');
    expect(body).toMatchObject({
      title_de: 'Titel',
      title_en: 'Title',
      body_de: 'Text',
      body_en: 'Body',
      link_url: null,
      ends_at: null,
      severity: 'NORMAL',
      audience: 'ALL',
      starts_at: new Date('2026-12-20T10:00').toISOString(),
    });
  });

  it('sends a typed link as given', async () => {
    renderWithProviders(<AdminAnnouncementsPage />);
    const form = await openForm();
    fill(form, 'https://example.de/info');
    fireEvent.click(within(form).getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(createMock).toHaveBeenCalledTimes(1));
    expect(createMock.mock.calls[0][0].link_url).toBe('https://example.de/info');
  });

  it('asks for confirmation before withdrawing, then calls the API with the code', async () => {
    renderWithProviders(<AdminAnnouncementsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Withdraw' }));
    expect(withdrawMock).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByPlaceholderText('000000'), {
      target: { value: '654321' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Withdraw' }));
    await waitFor(() => expect(withdrawMock).toHaveBeenCalledWith('a-1', '654321'));
  });

  it('shows the typed title in the preview', async () => {
    renderWithProviders(<AdminAnnouncementsPage />);
    const form = await openForm();
    fireEvent.change(within(form).getByLabelText(/Title \(English\)/), {
      target: { value: 'Brand new notice' },
    });
    expect(
      within(screen.getByTestId('announcement-preview')).getByText('Brand new notice'),
    ).toBeInTheDocument();
  });

  it('refreshes the notices after publishing and after withdrawing', async () => {
    const spy = vi.spyOn(QueryClient.prototype, 'invalidateQueries');
    try {
      renderWithProviders(<AdminAnnouncementsPage />);
      const form = await openForm();
      fill(form, '');
      fireEvent.click(within(form).getByRole('button', { name: 'Publish' }));
      await waitFor(() => expect(createMock).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(spy).toHaveBeenCalledWith({ queryKey: ['notices'] }));
      spy.mockClear();
      fireEvent.click(await screen.findByRole('button', { name: 'Withdraw' }));
      const dialog = await screen.findByRole('dialog');
      fireEvent.change(within(dialog).getByPlaceholderText('000000'), {
        target: { value: '654321' },
      });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Withdraw' }));
      await waitFor(() => expect(spy).toHaveBeenCalledWith({ queryKey: ['notices'] }));
    } finally {
      spy.mockRestore();
    }
  });
});
