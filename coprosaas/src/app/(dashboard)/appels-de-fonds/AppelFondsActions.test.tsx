// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

let mockLotsRows: Row[] = [];
let mockLotsError: string | null = null;
let mockFailOnEmbeddedLotsSelect = false;
let mockAGRows: Row[] = [];
let mockResolutionRows: Row[] = [];
let mockAppelRows: Row[] = [];

class MockQuery {
  private rows: Row[];
  private forcedError: string | null = null;

  constructor(rows: Row[]) {
    this.rows = [...rows];
  }

  select(columns?: string) {
    if (mockFailOnEmbeddedLotsSelect && columns?.includes('coproprietaires(')) {
      this.forcedError = 'embedded relation failed';
    }
    return this;
  }

  eq(column: string, value: unknown) {
    this.rows = this.rows.filter((row) => row[column] === value);
    return this;
  }

  neq(column: string, value: unknown) {
    this.rows = this.rows.filter((row) => row[column] !== value);
    return this;
  }

  in(column: string, values: unknown[]) {
    this.rows = this.rows.filter((row) => values.includes(row[column]));
    return this;
  }

  order(column: string, options?: { ascending?: boolean }) {
    const ascending = options?.ascending ?? true;
    this.rows = [...this.rows].sort((a, b) => {
      const left = String(a[column] ?? '');
      const right = String(b[column] ?? '');
      return ascending ? left.localeCompare(right) : right.localeCompare(left);
    });
    return this;
  }

  async maybeSingle() {
    return { data: this.rows[0] ?? null, error: null };
  }

  async insert() {
    return { data: null, error: null };
  }

  then(resolve: (value: { data: Row[]; error: { message: string } | null }) => unknown) {
    const effectiveError = this.forcedError ?? mockLotsError;
    return Promise.resolve(resolve({
      data: effectiveError ? [] : this.rows,
      error: effectiveError ? { message: effectiveError } : null,
    }));
  }
}

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
  }),
}));

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    from: (table: string) => {
      if (table === 'lots') {
        return new MockQuery(mockLotsRows);
      }

      if (table === 'assemblees_generales') {
        return new MockQuery(mockAGRows);
      }

      if (table === 'resolutions') {
        return new MockQuery(mockResolutionRows);
      }

      if (table === 'appels_de_fonds') {
        return new MockQuery(mockAppelRows);
      }

      return new MockQuery([]);
    },
  }),
}));

vi.mock('@/lib/actions/log-user-event', () => ({
  logCurrentUserEvent: vi.fn(async () => undefined),
}));

vi.mock('@/lib/actions/revalidate-copro-finance', () => ({
  revalidateCoproFinance: vi.fn(async () => undefined),
}));

afterEach(() => {
  cleanup();
});

describe('AppelFondsActions', () => {
  beforeEach(() => {
    mockLotsRows = [];
    mockLotsError = null;
    mockFailOnEmbeddedLotsSelect = false;
    mockAGRows = [];
    mockResolutionRows = [];
    mockAppelRows = [];
  });

  it('demande une confirmation avant d’appeler une seconde fois un budget déjà appelé', async () => {
    mockAGRows = [{ id: 'ag-1', copropriete_id: 'copro-1', statut: 'terminee', titre: 'AG 2026', date_ag: '2026-12-01' }];
    mockResolutionRows = [
      { id: 'r-1', ag_id: 'ag-1', statut: 'approuvee', titre: 'Budget 2027', type_resolution: 'budget_previsionnel', budget_postes: [{ libelle: 'Assurance', montant: 1000 }] },
    ];
    mockAppelRows = [{ ag_resolution_id: 'r-1', statut: 'publie', montant_total: 250 }];
    const fetchMock = vi.fn(async () => new Response('{}', { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);

    const { default: AppelFondsActions } = await import('./AppelFondsActions');
    render(<AppelFondsActions coproprietes={[{ id: 'copro-1', nom: 'Copro test' }]} showLabel />);
    fireEvent.click(screen.getByRole('button', { name: /Créer un appel de fonds/i }));
    await screen.findByText(/Déjà appelé pour ce vote/);

    const submit = screen.getByRole('button', { name: /Enregistrer 4 appels/ });
    fireEvent.click(submit);
    await screen.findByText(/cochez la confirmation/);
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('checkbox', { name: /Déjà appelé pour ce vote/ }));
    fireEvent.click(submit);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, { body: string }])[1].body);
    expect(body.confirmerDoublon).toBe(true);
    vi.unstubAllGlobals();
  });

  it('compte le fonds travaux dans le total du budget importé, y compris après modification', async () => {
    mockAGRows = [{ id: 'ag-1', copropriete_id: 'copro-1', statut: 'terminee', titre: 'AG 2026', date_ag: '2026-12-01' }];
    mockResolutionRows = [
      { id: 'r-1', ag_id: 'ag-1', statut: 'approuvee', titre: 'Budget 2027', type_resolution: 'budget_previsionnel', budget_postes: [{ libelle: 'Assurance', montant: 1330 }] },
      { id: 'r-2', ag_id: 'ag-1', statut: 'approuvee', titre: 'Fonds travaux 2027', type_resolution: 'fonds_travaux', fonds_travaux_montant: 200 },
    ];

    const { default: AppelFondsActions } = await import('./AppelFondsActions');
    render(<AppelFondsActions coproprietes={[{ id: 'copro-1', nom: 'Copro test' }]} showLabel />);
    fireEvent.click(screen.getByRole('button', { name: /Créer un appel de fonds/i }));

    const header = await screen.findByRole('button', { name: /importé depuis l'AG/i });
    const headerText = () => header.textContent?.replace(/\s/g, '');
    expect(headerText()).toContain('dont200,00€defondstravaux1530,00€');

    fireEvent.click(header);
    fireEvent.change(screen.getByDisplayValue('200'), { target: { value: '300' } });

    expect(headerText()).toContain('dont300,00€defondstravaux1630,00€');
  });

  it('n’affiche pas de sélecteur de clé spéciale quand aucune clé n’est configurée', async () => {
    mockLotsRows = [
      {
        id: 'lot-1',
        copropriete_id: 'copro-1',
        numero: '1',
        tantiemes: 120,
        batiment: 'A',
        groupes_repartition: [],
        tantiemes_groupes: {},
        coproprietaires: [{ id: 'cp-1', nom: 'Durand', prenom: 'Zoé' }],
      },
    ];

    const { default: AppelFondsActions } = await import('./AppelFondsActions');

    render(<AppelFondsActions coproprietes={[{ id: 'copro-1', nom: 'Copro test' }]} showLabel />);

    fireEvent.click(screen.getByRole('button', { name: /Créer un appel de fonds/i }));
    fireEvent.click(screen.getByRole('button', { name: /Créer un appel exceptionnel sans AG/i }));

    const rowInput = await waitFor(() => screen.getByPlaceholderText(/Ex : Entretien ascenseur/i));
    const budgetRow = rowInput.closest('div');

    expect(budgetRow).not.toBeNull();
    expect(within(budgetRow as HTMLElement).queryByRole('combobox')).toBeNull();
    expect(within(budgetRow as HTMLElement).getByText(/^Charges communes$/i)).not.toBeNull();
  });

  it('affiche le nom brut de la clé configurée dans la création d’appel', async () => {
    mockLotsRows = [
      {
        id: 'lot-1',
        copropriete_id: 'copro-1',
        numero: '1',
        tantiemes: 120,
        batiment: 'A',
        groupes_repartition: ['Ascenseur test'],
        tantiemes_groupes: { 'Ascenseur test': 120 },
        coproprietaires: [{ id: 'cp-1', nom: 'Durand', prenom: 'Zoé' }],
      },
    ];

    const { default: AppelFondsActions } = await import('./AppelFondsActions');

    render(<AppelFondsActions coproprietes={[{ id: 'copro-1', nom: 'Copro test' }]} showLabel />);

    fireEvent.click(screen.getByRole('button', { name: /Créer un appel de fonds/i }));
    fireEvent.click(screen.getByRole('button', { name: /Créer un appel exceptionnel sans AG/i }));

    const rowInput = await waitFor(() => screen.getByPlaceholderText(/Ex : Entretien ascenseur/i));
    const budgetRow = rowInput.closest('div');
    const repartitionSelect = within(budgetRow as HTMLElement).getByRole('combobox') as HTMLSelectElement;
    const optionLabels = Array.from(repartitionSelect.options).map((option) => option.text);

    expect(optionLabels).toContain('Ascenseur test');
    expect(optionLabels).not.toContain('Seulement Ascenseur test');
  });

  it('affiche une erreur explicite quand les clés spéciales ne peuvent pas être chargées', async () => {
    mockLotsError = 'boom';

    const { default: AppelFondsActions } = await import('./AppelFondsActions');

    render(<AppelFondsActions coproprietes={[{ id: 'copro-1', nom: 'Copro test' }]} showLabel />);

    fireEvent.click(screen.getByRole('button', { name: /Créer un appel de fonds/i }));
    fireEvent.click(screen.getByRole('button', { name: /Créer un appel exceptionnel sans AG/i }));

    expect(await screen.findByText(/Impossible de charger les clés de répartition pour le moment/i)).not.toBeNull();
    expect(screen.queryByText(/Ajoutez d’abord une clé spéciale/i)).toBeNull();
  });

  it('détecte les clés spéciales même si la relation copropriétaire embarquée échoue', async () => {
    mockFailOnEmbeddedLotsSelect = true;
    mockLotsRows = [
      {
        id: 'lot-1',
        copropriete_id: 'copro-1',
        coproprietaire_id: 'cp-1',
        numero: '1',
        tantiemes: 120,
        batiment: 'A',
        groupes_repartition: ['Ascenseur test'],
        tantiemes_groupes: { 'Ascenseur test': 120 },
        coproprietaires: [{ id: 'cp-1', nom: 'Durand', prenom: 'Zoé' }],
      },
    ];

    const { default: AppelFondsActions } = await import('./AppelFondsActions');

    render(<AppelFondsActions coproprietes={[{ id: 'copro-1', nom: 'Copro test' }]} showLabel />);

    fireEvent.click(screen.getByRole('button', { name: /Créer un appel de fonds/i }));
    fireEvent.click(screen.getByRole('button', { name: /Créer un appel exceptionnel sans AG/i }));

    const rowInput = await waitFor(() => screen.getByPlaceholderText(/Ex : Entretien ascenseur/i));
    const budgetRow = rowInput.closest('div');

    await waitFor(() => {
      const repartitionSelect = within(budgetRow as HTMLElement).getByRole('combobox') as HTMLSelectElement;
      const optionLabels = Array.from(repartitionSelect.options).map((option) => option.text);
      expect(optionLabels).toContain('Ascenseur test');
    });
  });
});
