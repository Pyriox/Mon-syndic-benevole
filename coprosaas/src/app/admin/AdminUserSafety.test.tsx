// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AdminUserActionsDetail from './AdminUserActionsDetail';
import AdminUserMarketingAction from './AdminUserMarketingAction';
import AdminUserSuspendAction from './AdminUserSuspendAction';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

const respond = (body: object, status = 200) => vi.spyOn(globalThis, 'fetch')
  .mockResolvedValue(new Response(JSON.stringify(body), { status }));
const account = { userId: 'u', userEmail: 'a@example.fr', isAdmin: false, userRole: 'syndic' as const };

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('actions sensibles sur un compte', () => {
  it('ne réabonne aux e-mails marketing qu’après confirmation', async () => {
    const fetchMock = respond({ unsubscribeMarketing: false });
    render(<AdminUserMarketingAction userId="u" userEmail="a@example.fr" unsubscribeMarketing />);

    fireEvent.click(screen.getByRole('button', { name: 'Réabonner' }));
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Il l’a demandé, réabonner' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  });

  it('annonce que la facturation continue et affiche un échec de suspension', async () => {
    respond({ error: 'Suspension impossible' }, 500);
    render(<AdminUserSuspendAction userId="u" userEmail="a@example.fr" isSuspended={false} hasSubscription />);

    fireEvent.click(screen.getByRole('button', { name: 'Suspendre le compte' }));
    expect(screen.getByText(/n'arrête pas la facturation/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Suspendre' }));
    expect(await screen.findByText('Suspension impossible')).toBeTruthy();
  });

  it('nomme les abonnements résiliés avant une suppression', () => {
    render(
      <AdminUserActionsDetail {...account} managedCopros={[{ id: 'c', nom: 'Les Tilleuls', hasSubscription: true }]} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Supprimer le compte' }));
    expect(screen.getByText('Abonnement Stripe résilié immédiatement : Les Tilleuls.')).toBeTruthy();
  });

  it('bloque la suppression quand les copropriétés n’ont pas pu être chargées', () => {
    render(<AdminUserActionsDetail {...account} managedCopros={null} />);

    expect((screen.getByRole('button', { name: 'Supprimer le compte' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
