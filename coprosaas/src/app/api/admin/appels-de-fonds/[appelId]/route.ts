import { NextRequest, NextResponse } from 'next/server';
import { isAdminUser } from '@/lib/admin-config';
import { revalidateCoproFinance } from '@/lib/actions/revalidate-copro-finance';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { collectAvailableRepartitionGroups } from '@/lib/utils';

const errorMessages: Record<string, [string, number]> = {
  ADMIN_REQUIRED: ['Non autorisé.', 403],
  APPEL_NOT_FOUND: ['Appel de fonds introuvable.', 404],
  INVALID_ACTION: ['Action invalide.', 400],
  INVALID_INPUT: ['Les informations de l’appel sont invalides.', 400],
  INVALID_STATUS: ['Cette action est impossible pour le statut actuel de l’appel.', 409],
  BUDGET_DRAFT_ONLY: ['Le budget ne peut être modifié que sur un brouillon.', 409],
  DRAFT_HAS_FINANCIAL_HISTORY: ['Ce brouillon possède un historique financier : une vérification manuelle est nécessaire.', 409],
  APPEL_HAS_PAYMENTS: ['Suppression impossible : cet appel comporte des paiements. Régularisez-les avant de supprimer l’appel.', 409],
  APPEL_PAYMENT_HISTORY: ['Opération impossible : cet appel possède des paiements annulés ou des lignes impayées après import. Vérifiez le solde avant toute intervention.', 409],
  APPEL_MISSING_LINES: ['Cet appel publié ne comporte aucune ligne : vérifiez ses écritures avant toute intervention.', 409],
  APPEL_MISSING_OWNER: ['Une ligne impayée ne possède pas de copropriétaire : vérifiez les écritures avant toute intervention.', 409],
  WORK_FUND_TOTAL: ['Un appel de fonds de travaux doit contenir uniquement des postes de fonds de travaux.', 400],
};

type Poste = { libelle: string; categorie: string | null; montant: number; repartition_type: 'generale' | 'groupe'; repartition_cible: string | null };

function isValidDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validatePostes(value: unknown): Poste[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > 200) return null;
  const result: Poste[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') return null;
    const p = raw as Record<string, unknown>;
    if (typeof p.libelle !== 'string' || !p.libelle.trim() || p.libelle.trim().length > 200 ||
      typeof p.montant !== 'number' || !Number.isFinite(p.montant) || p.montant <= 0 ||
      Math.abs(p.montant * 100 - Math.round(p.montant * 100)) > 1e-6 ||
      (p.categorie !== null && typeof p.categorie !== 'string') ||
      (p.repartition_type !== 'generale' && p.repartition_type !== 'groupe') ||
      (p.repartition_type === 'groupe' && (typeof p.repartition_cible !== 'string' || !p.repartition_cible.trim()))) return null;
    result.push({
      libelle: p.libelle.trim(),
      categorie: typeof p.categorie === 'string' ? p.categorie : null,
      montant: p.montant,
      repartition_type: p.repartition_type,
      repartition_cible: p.repartition_type === 'groupe' && typeof p.repartition_cible === 'string' ? p.repartition_cible.trim() : null,
    });
  }
  return result;
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ appelId: string }> }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || !user.email || !(await isAdminUser(user.id, supabase))) {
    return NextResponse.json({ error: 'Non autorisé.' }, { status: 403 });
  }

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid body');
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Requête invalide.' }, { status: 400 });
  }
  if (body.action !== 'edit' && body.action !== 'cancel' && body.action !== 'delete') {
    return NextResponse.json({ error: 'Action invalide.' }, { status: 400 });
  }

  const admin = createAdminClient();
  const args: Record<string, unknown> = {
    p_appel_id: (await params).appelId,
    p_admin_id: user.id,
    p_admin_email: user.email,
    p_action: body.action,
  };
  if (body.action === 'edit') {
    if (typeof body.titre !== 'string' || !body.titre.trim() || body.titre.trim().length > 200 || !isValidDate(body.dateEcheance)) {
      return NextResponse.json({ error: 'Renseignez un titre et une date valides.' }, { status: 400 });
    }
    args.p_titre = body.titre.trim();
    args.p_date_echeance = body.dateEcheance;
    if (body.postes !== undefined) {
      const postes = validatePostes(body.postes);
      if (!postes) return NextResponse.json({ error: 'Vérifiez les postes, les montants et les clés de répartition.' }, { status: 400 });
      if (postes.some((poste) => poste.repartition_type === 'groupe')) {
        const { data: appel, error: appelError } = await admin.from('appels_de_fonds').select('copropriete_id').eq('id', args.p_appel_id).maybeSingle();
        if (appelError) return NextResponse.json({ error: 'Impossible de vérifier la copropriété.' }, { status: 500 });
        if (!appel) return NextResponse.json({ error: 'Appel de fonds introuvable.' }, { status: 404 });
        const { data: lots, error: lotsError } = await admin.from('lots')
          .select('id, coproprietaire_id, tantiemes, groupes_repartition, tantiemes_groupes')
          .eq('copropriete_id', appel.copropriete_id);
        if (lotsError) return NextResponse.json({ error: 'Impossible de vérifier les groupes de répartition.' }, { status: 500 });
        const groups = collectAvailableRepartitionGroups((lots ?? []).filter((lot) => lot.coproprietaire_id && (Number(lot.tantiemes) > 0 || Object.keys(lot.tantiemes_groupes ?? {}).length > 0)));
        if (postes.some((poste) => poste.repartition_type === 'groupe' && !groups.includes(poste.repartition_cible!.replace(/\s+/g, ' ')))) {
          return NextResponse.json({ error: 'Un groupe de répartition ne correspond à aucun lot avec copropriétaire.' }, { status: 400 });
        }
      }
      const totalCents = postes.reduce((sum, poste) => sum + Math.round(poste.montant * 100), 0);
      if (!Number.isSafeInteger(totalCents) || totalCents > 100_000_000_000) {
        return NextResponse.json({ error: 'Montant total invalide.' }, { status: 400 });
      }
      args.p_description = JSON.stringify(postes);
      args.p_montant_total = totalCents / 100;
      args.p_montant_fonds_travaux = postes
        .filter((poste) => poste.categorie === 'fonds_travaux_alur' || /fonds\s+de\s+travaux/i.test(poste.libelle))
        .reduce((sum, poste) => sum + Math.round(poste.montant * 100), 0) / 100;
      args.p_edit_budget = true;
    }
  }
  const { data: coproId, error } = await admin.rpc('admin_manage_appel', args);
  if (error) {
    const known = Object.entries(errorMessages).find(([key]) => error.message.includes(key));
    if (known) return NextResponse.json({ error: known[1][0] }, { status: known[1][1] });
    console.error('[admin/appels-de-fonds] échec de la transaction:', error.message);
    return NextResponse.json({ error: 'Opération impossible. Vérifiez la configuration ou contactez le support technique.' }, { status: 500 });
  }
  try {
    await revalidateCoproFinance(coproId);
  } catch (revalidationError) {
    console.error('[admin/appels-de-fonds] opération enregistrée, actualisation du cache impossible:', revalidationError);
    return NextResponse.json({ success: true, warning: 'Opération enregistrée, mais actualisation des données impossible. Réessayez de rafraîchir la page.' });
  }
  return NextResponse.json({ success: true });
}
