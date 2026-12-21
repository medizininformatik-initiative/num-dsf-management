import { act, render, screen, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ContactModal } from '../ContactModal';
import { useI18n } from '../../../stores/i18n.store';

// Mock useContacts so we can control the array returned on each render.
const initialContacts = () => [
  {
    id: 'c1',
    email: 'a@b.de',
    name: 'Original',
    types: '["MEDIC"]',
    phone: '',
    address_line: '',
    postal_code: '',
    city: '',
    country_code: '',
  },
];
let contactsArr: any[] = initialContacts();
vi.mock('../../../hooks/useContacts', () => ({
  useContacts: () => ({ data: contactsArr, isLoading: false }),
  useCreateContact: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateContact: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

// Reset the mutable fixture before each test so order/shuffle cannot leak the
// refetch test's mutation into the others.
beforeEach(() => {
  contactsArr = initialContacts();
});

function Wrapper({ children }: { children: React.ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <MemoryRouter>
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    </MemoryRouter>
  );
}

describe('ContactModal open/close', () => {
  it('renders nothing when closed', () => {
    const { container } = render(
      <Wrapper>
        <ContactModal open={false} onClose={() => {}} instanceId="i1" />
      </Wrapper>,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('renders the title and the email field label when open', () => {
    render(
      <Wrapper>
        <ContactModal open onClose={() => {}} instanceId="i1" />
      </Wrapper>,
    );
    expect(screen.getByRole('heading', { name: /add new contact/i })).toBeInTheDocument();
    expect(screen.getByText(/^Email$/)).toBeInTheDocument();
  });

  it('shows a validation error when submitting empty', async () => {
    const user = userEvent.setup();
    render(
      <Wrapper>
        <ContactModal open onClose={() => {}} instanceId="i1" />
      </Wrapper>,
    );
    await user.click(screen.getByRole('button', { name: /add contact/i }));
    // Zod requires at least one contact type — an inline error appears.
    expect(await screen.findByText(/at least one/i)).toBeInTheDocument();
  });
});

describe('ContactModal types group', () => {
  afterEach(() => {
    act(() => useI18n.getState().setLang('en'));
  });

  it('labels the type checkboxes as one required group', async () => {
    render(
      <Wrapper>
        <ContactModal open onClose={() => {}} instanceId="i1" />
      </Wrapper>,
    );
    const group = screen.getByRole('group', { name: 'Types (required)' });
    expect(within(group).getAllByRole('checkbox')).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: /add contact/i }));
    expect(await screen.findByText(/select at least one type/i)).toBeInTheDocument();
    expect(group).toHaveAccessibleDescription(/select at least one type/i);
  });

  it('translates the type descriptions', () => {
    useI18n.getState().setLang('de');
    render(
      <Wrapper>
        <ContactModal open onClose={() => {}} instanceId="i1" />
      </Wrapper>,
    );
    expect(screen.getByText('Verantwortliche Person der Organisation')).toBeInTheDocument();
    expect(screen.getByText('Ansprechpartner für Sicherheitsfragen')).toBeInTheDocument();
  });
});

describe('ContactModal', () => {
  it('does not overwrite user input when contacts list refetches', async () => {
    const { rerender } = render(
      <Wrapper>
        <ContactModal open={true} onClose={() => {}} instanceId="i1" contactId="c1" />
      </Wrapper>,
    );

    const emailInput = screen.getByDisplayValue('a@b.de') as HTMLInputElement;
    expect(emailInput).toBeInTheDocument();

    // Set the value atomically — char-by-char typing races under CI load and
    // can truncate the string; this test only needs the field to hold an edit.
    fireEvent.change(emailInput, { target: { value: 'new@email.de' } });
    expect(emailInput.value).toBe('new@email.de');

    // Simulate a background refetch: same record, new array reference.
    contactsArr = [
      {
        id: 'c1',
        email: 'a@b.de',
        name: 'Original',
        types: '["MEDIC"]',
        phone: '',
        address_line: '',
        postal_code: '',
        city: '',
        country_code: '',
      },
    ];
    rerender(
      <Wrapper>
        <ContactModal open={true} onClose={() => {}} instanceId="i1" contactId="c1" />
      </Wrapper>,
    );

    // User input must NOT be overwritten by the refetch.
    const inputAfter = screen.getByDisplayValue('new@email.de') as HTMLInputElement;
    expect(inputAfter.value).toBe('new@email.de');
  });
});

describe('ContactModal placeholders', () => {
  it('shows no example address, postal code or city in any language', () => {
    for (const lang of ['de', 'en'] as const) {
      act(() => useI18n.getState().setLang(lang));
      const { container, unmount } = render(
        <Wrapper>
          <ContactModal open onClose={() => {}} instanceId="i1" />
        </Wrapper>,
      );
      const placeholders = Array.from(
        container.ownerDocument.querySelectorAll('[placeholder]'),
      ).map((el) => el.getAttribute('placeholder') ?? '');
      expect(placeholders.join('|')).not.toMatch(/heilbronn|74081|Max-Planck|undefined/i);
      unmount();
    }
    act(() => useI18n.getState().setLang('de'));
  });
});
