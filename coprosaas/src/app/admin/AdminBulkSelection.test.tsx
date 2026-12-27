// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BulkActionBar, BulkCheckbox, BulkSelectionProvider } from './AdminBulkSelection';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('sélection groupée', () => {
  it('n’envoie qu’après confirmation, et seulement les lignes cochées encore éligibles', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ retried: 1, skipped: 0 }), { status: 200 }));
    render(
      <BulkSelectionProvider>
        <BulkActionBar kind="retry-emails" selectableIds={['a', 'b']} />
        <BulkCheckbox id="a" label="a@example.fr" />
        <BulkCheckbox id="b" label="b@example.fr" />
        <BulkCheckbox id="hors-liste" label="c@example.fr" />
      </BulkSelectionProvider>,
    );

    fireEvent.click(screen.getByLabelText('Sélectionner a@example.fr'));
    fireEvent.click(screen.getByLabelText('Sélectionner c@example.fr'));
    fireEvent.click(screen.getByRole('button', { name: 'Relancer la sélection (1)' }));
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Confirmer' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ action: 'retry_many', deliveryIds: ['a'] });
    expect(await screen.findByText('1 replanifié(s)')).toBeTruthy();
  });
});
