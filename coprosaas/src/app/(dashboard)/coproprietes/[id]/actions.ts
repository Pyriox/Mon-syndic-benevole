'use server';

import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { redirect } from 'next/navigation';
import { invalidateLayoutCache, invalidateLotsCache } from '@/lib/cached-queries';
import { logCurrentUserEvent } from '@/lib/actions/log-user-event';
import { sanitizeTantiemesGroupesMap } from '@/lib/utils';
import { getLotLimit, hasChargesSpecialesAddon } from '@/lib/subscription';

function buildLotSettingsPayload(data: {
  numero: string;
  type: string;
  tantiemes: number;
  batiment?: string | null;
  groupesRepartition?: string[];
  tantiemesGroupes?: Record<string, number>;
}) {
  const normalizedBatiment = data.batiment?.trim() || null;
  const normalizedKeyTantiemes = sanitizeTantiemesGroupesMap(data.tantiemesGroupes ?? {});
  const normalizedGroups = Array.from(new Set([
    ...(data.groupesRepartition ?? [])
      .map((group) => group.trim())
      .filter(Boolean),
    ...Object.keys(normalizedKeyTantiemes).filter((group) => group !== normalizedBatiment),
  ])).sort((a, b) => a.localeCompare(b, 'fr'));

  return {
    numero: data.numero.trim(),
    type: data.type,
    tantiemes: data.tantiemes,
    batiment: normalizedBatiment,
    groupes_repartition: normalizedGroups,
    tantiemes_groupes: normalizedKeyTantiemes,
  };
}

function invalidTantiemes(lot: { tantiemes?: number; tantiemesGroupes?: Record<string, number> }): boolean {
  return [lot.tantiemes ?? 0, ...Object.values(lot.tantiemesGroupes ?? {})]
    .some((value) => !Number.isFinite(value) || value < 0);
}

const NEGATIVE_TANTIEMES = 'Les tantièmes doivent être des nombres positifs ou nuls.';
const SPECIAL_KEYS_REQUIRED = 'L’option Charges spéciales est requise pour utiliser des clés de répartition.';

function lotLimitError(limit: number) {
  return `Limite de ${limit} lots atteinte pour votre offre. Passez à l’offre supérieure depuis Abonnement.`;
}

async function hasSpecialCharges(supabase: Awaited<ReturnType<typeof createClient>>, coproprieteId: string) {
  const { data } = await supabase
    .from('copro_addons')
    .select('addon_key, status, current_period_end, cancel_at_period_end')
    .eq('copropriete_id', coproprieteId);
  return hasChargesSpecialesAddon(data ?? []);
}

// ---- Ajouter ou modifier un lot ----
export async function saveLot(data: {
  coproprieteId: string;
  lotId?: string;
  numero: string;
  type: string;
  tantiemes?: number;
  batiment?: string;
  groupesRepartition?: string[];
  tantiemesGroupes?: Record<string, number>;
}): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  // Vérifie que l'utilisateur est bien le syndic de cette copropriété
  const { data: copro } = await supabase
    .from('coproprietes')
    .select('id, plan, plan_id')
    .eq('id', data.coproprieteId)
    .eq('syndic_id', user.id)
    .maybeSingle();
  if (!copro) return { error: 'Accès non autorisé' };
  if (!data.numero?.trim()) return { error: 'Le numéro du lot est requis.' };
  if (invalidTantiemes(data)) return { error: NEGATIVE_TANTIEMES };

  if (data.lotId) {
    const { data: previousLot } = await supabase
      .from('lots')
      .select('id, numero, type, tantiemes, batiment, groupes_repartition, tantiemes_groupes')
      .eq('id', data.lotId)
      .eq('copropriete_id', data.coproprieteId)
      .maybeSingle();

    const { error } = await supabase
      .from('lots')
      .update({
        numero: data.numero.trim(),
        type: data.type,
      })
      .eq('id', data.lotId)
      .eq('copropriete_id', data.coproprieteId);
    if (error) return { error: error.message };

    await logCurrentUserEvent({
      eventType: 'lot_updated',
      label: `Lot modifié : ${data.numero.trim()}`,
      coproprieteId: data.coproprieteId,
      metadata: {
        coproId: data.coproprieteId,
        lotId: data.lotId,
        before: previousLot,
        after: {
          numero: data.numero.trim(),
          type: data.type,
        },
      },
    });
  } else {
    const payload = buildLotSettingsPayload({
      ...data,
      tantiemes: data.tantiemes ?? 0,
    });

    const lotLimit = getLotLimit(copro.plan, copro.plan_id);
    const { count, error: countError } = await supabase
      .from('lots')
      .select('id', { count: 'exact', head: true })
      .eq('copropriete_id', data.coproprieteId);
    if (countError) return { error: countError.message };
    if ((count ?? 0) >= lotLimit) return { error: lotLimitError(lotLimit) };

    const usesSpecialKeys = payload.groupes_repartition.length > 0 || Object.keys(payload.tantiemes_groupes).length > 0;
    if (usesSpecialKeys && !await hasSpecialCharges(supabase, data.coproprieteId)) {
      return { error: SPECIAL_KEYS_REQUIRED };
    }

    const { data: createdLot, error } = await supabase
      .from('lots')
      .insert({
        copropriete_id: data.coproprieteId,
        ...payload,
      })
      .select('id, numero, type, tantiemes, batiment, groupes_repartition, tantiemes_groupes')
      .single();
    if (error) return { error: error.message.includes('LIMITE_LOTS') ? lotLimitError(lotLimit) : error.message };

    await logCurrentUserEvent({
      eventType: 'lot_added',
      label: `Lot ajouté : ${payload.numero}`,
      coproprieteId: data.coproprieteId,
      metadata: {
        coproId: data.coproprieteId,
        lotId: createdLot?.id,
        lot: createdLot ?? payload,
      },
    });
  }

  revalidatePath('/coproprietes');
  revalidatePath(`/coproprietes/${data.coproprieteId}`);
  revalidatePath(`/coproprietes/${data.coproprieteId}/parametrage`);
  invalidateLotsCache(data.coproprieteId);
  return {};
}

// ---- Supprimer un lot ----
export async function deleteLot(lotId: string, coproprieteId: string): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  // Vérifie que l'utilisateur est bien le syndic de cette copropriété
  const { data: copro } = await supabase
    .from('coproprietes')
    .select('id')
    .eq('id', coproprieteId)
    .eq('syndic_id', user.id)
    .maybeSingle();
  if (!copro) return { error: 'Accès non autorisé' };

  const { data: previousLot } = await supabase
    .from('lots')
    .select('id, numero, type, tantiemes, batiment, groupes_repartition, tantiemes_groupes')
    .eq('id', lotId)
    .eq('copropriete_id', coproprieteId)
    .maybeSingle();

  const { error } = await supabase.from('lots').delete().eq('id', lotId).eq('copropriete_id', coproprieteId);
  if (error) {
    return { error: error.code === '23503' ? 'Ce lot figure dans des appels de fonds ou des répartitions : il ne peut pas être supprimé.' : error.message };
  }

  await logCurrentUserEvent({
    eventType: 'lot_deleted',
    label: `Lot supprimé : ${previousLot?.numero ?? lotId}`,
    coproprieteId: coproprieteId,
    metadata: {
      coproId: coproprieteId,
      lotId,
      lot: previousLot,
    },
    severity: 'warning',
  });

  revalidatePath('/coproprietes');
  revalidatePath(`/coproprietes/${coproprieteId}`);
  revalidatePath(`/coproprietes/${coproprieteId}/parametrage`);
  invalidateLotsCache(coproprieteId);
  return {};
}

export async function saveCoproprieteSettings(data: {
  coproprieteId: string;
  nom: string;
  adresse: string;
  code_postal: string;
  ville: string;
  lots: Array<{
    id: string;
    numero: string;
    type: string;
    tantiemes: number;
    batiment?: string | null;
    groupesRepartition?: string[];
    tantiemesGroupes?: Record<string, number>;
  }>;
}): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const { data: copro } = await supabase
    .from('coproprietes')
    .select('id, nom, adresse, code_postal, ville')
    .eq('id', data.coproprieteId)
    .eq('syndic_id', user.id)
    .maybeSingle();
  if (!copro) return { error: 'Accès non autorisé' };
  if (data.lots.some(invalidTantiemes)) return { error: NEGATIVE_TANTIEMES };

  // Sans l'option, les clés existantes sont conservées telles quelles
  const specialKeys = await hasSpecialCharges(supabase, data.coproprieteId);

  const { error: coproError } = await supabase
    .from('coproprietes')
    .update({
      nom: data.nom.trim(),
      adresse: data.adresse.trim(),
      code_postal: data.code_postal.trim(),
      ville: data.ville.trim(),
    })
    .eq('id', data.coproprieteId)
    .eq('syndic_id', user.id);

  if (coproError) return { error: coproError.message };

  for (const lot of data.lots) {
    const { groupes_repartition, tantiemes_groupes, ...base } = buildLotSettingsPayload(lot);
    const { error: lotError } = await supabase
      .from('lots')
      .update(specialKeys ? { ...base, groupes_repartition, tantiemes_groupes } : base)
      .eq('id', lot.id)
      .eq('copropriete_id', data.coproprieteId);

    if (lotError) {
      return { error: `Lot ${lot.numero} : ${lotError.message}` };
    }
  }

  revalidatePath('/coproprietes');
  revalidatePath(`/coproprietes/${data.coproprieteId}`);
  revalidatePath(`/coproprietes/${data.coproprieteId}/parametrage`);
  invalidateLotsCache(data.coproprieteId);
  invalidateLayoutCache(user.id);

  await logCurrentUserEvent({
    eventType: 'copropriete_updated',
    label: `Paramétrage de la copropriété modifié : ${data.nom.trim()}`,
    coproprieteId: data.coproprieteId,
    metadata: {
      coproId: data.coproprieteId,
      before: copro,
      after: {
        nom: data.nom.trim(),
        adresse: data.adresse.trim(),
        code_postal: data.code_postal.trim(),
        ville: data.ville.trim(),
      },
      updatedLotsCount: data.lots.length,
    },
  });
  return {};
}

// ---- Modifier les infos d'une copropriété ----
export async function updateCopropriete(data: {
  coproprieteId: string;
  nom: string;
  adresse: string;
  code_postal: string;
  ville: string;
}): Promise<{ error?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const { data: before } = await supabase
    .from('coproprietes')
    .select('id, nom, adresse, code_postal, ville')
    .eq('id', data.coproprieteId)
    .eq('syndic_id', user.id)
    .maybeSingle();

  const { error } = await supabase
    .from('coproprietes')
    .update({ nom: data.nom, adresse: data.adresse, code_postal: data.code_postal, ville: data.ville })
    .eq('id', data.coproprieteId)
    .eq('syndic_id', user.id);
  if (error) return { error: error.message };

  revalidatePath('/coproprietes');
  revalidatePath(`/coproprietes/${data.coproprieteId}`);
  revalidatePath(`/coproprietes/${data.coproprieteId}/parametrage`);
  // Le nom / l'adresse de la copro apparaissent dans la sidebar du layout
  invalidateLayoutCache(user.id);

  await logCurrentUserEvent({
    eventType: 'copropriete_updated',
    label: `Copropriété modifiée : ${data.nom.trim()}`,
    coproprieteId: data.coproprieteId,
    metadata: {
      coproId: data.coproprieteId,
      before,
      after: {
        nom: data.nom,
        adresse: data.adresse,
        code_postal: data.code_postal,
        ville: data.ville,
      },
    },
  });
  return {};
}
