import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminClient } from '@/lib/supabase/admin';
import { anneeCourante, exerciceAppel, PREMIERE_ANNEE } from '@/lib/exercice';

/**
 * Première année contenant des données (appel, dépense, AG ou exercice clôturé) :
 * borne basse du sélecteur d'exercice. L'appelant doit avoir vérifié l'accès à la copropriété.
 */
export async function premiereAnnee(coproId: string | null | undefined): Promise<number> {
  if (!coproId) return anneeCourante();
  try {
    const admin = createAdminClient();
    const plusAncien = (table: string, colonne: string) =>
      admin.from(table).select('*').eq('copropriete_id', coproId).not(colonne, 'is', null).order(colonne, { ascending: true }).limit(1);

    const [appels, depenses, ags, exercices] = await Promise.all([
      plusAncien('appels_de_fonds', 'date_echeance'),
      plusAncien('depenses', 'date_depense'),
      plusAncien('assemblees_generales', 'date_ag'),
      admin.from('exercices').select('annee').eq('copropriete_id', coproId).eq('statut', 'cloture').order('annee', { ascending: true }).limit(1),
    ]);
    // Une lecture en échec ne doit pas masquer l'historique.
    if (appels.error || depenses.error || ags.error || exercices.error) return PREMIERE_ANNEE;

    const annees = [
      appels.data?.[0] ? exerciceAppel(appels.data[0]) : null,
      depenses.data?.[0] ? Number(String(depenses.data[0].date_depense).slice(0, 4)) : null,
      ags.data?.[0] ? Number(String(ags.data[0].date_ag).slice(0, 4)) : null,
      exercices.data?.[0]?.annee ?? null,
    ].filter((annee): annee is number => Boolean(annee));
    return Math.min(anneeCourante(), ...annees);
  } catch {
    return PREMIERE_ANNEE;
  }
}

/** Vrai s'il existe des données antérieures à l'année affichée, donc qu'une liste vide n'est pas un historique vide. */
export async function hasRowsBefore(
  client: SupabaseClient,
  table: 'depenses' | 'assemblees_generales' | 'appels_de_fonds',
  dateColumn: 'date_depense' | 'date_ag' | 'date_echeance',
  coproId: string,
  annee: number,
): Promise<boolean> {
  const { count } = await client
    .from(table)
    .select('id', { count: 'exact', head: true })
    .eq('copropriete_id', coproId)
    .lt(dateColumn, `${annee}-01-01`);
  return (count ?? 0) > 0;
}
