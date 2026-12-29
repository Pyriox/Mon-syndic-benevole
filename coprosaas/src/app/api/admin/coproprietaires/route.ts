// ============================================================
// API Admin — gestion des copropriétaires
//
// PATCH /api/admin/coproprietaires  { coproprietaireId, nom?, prenom?, raison_sociale?,
//                                     telephone?, email?, adresse?, complement_adresse?,
//                                     code_postal?, ville?, solde?, solde_reason? }
//   → modifier les informations d'un copropriétaire ; seuls les champs modifiés sont écrits
//   → un changement de solde exige solde_reason et passe par l'historique des soldes
//   → si user_id renseigné : un e-mail ou un nom modifié est répercuté sur auth.users
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { getRequestAdmin } from '@/lib/admin-request';
import { logAdminAction } from '@/lib/user-event-log';
import { asTrimmedString, isUuid, readJsonObject } from '@/lib/api-body';
import { setCoproprietaireBalanceManually } from '@/lib/coproprietaire-balance';
import { revalidateCoproFinance } from '@/lib/actions/revalidate-copro-finance';

const TEXT_FIELDS = [
  'nom', 'prenom', 'raison_sociale', 'telephone', 'email',
  'adresse', 'complement_adresse', 'code_postal', 'ville',
] as const;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_ABS_SOLDE = 10_000_000;
const MAX_REASON_LENGTH = 500;
const roundToCents = (value: number) => Math.round(value * 100) / 100;

// ── PATCH : modifier un copropriétaire ────────────────────────
export async function PATCH(request: NextRequest) {
  const context = await getRequestAdmin();
  if (!context) {
    return NextResponse.json({ error: 'Non autorisé' }, { status: 403 });
  }
  const { user: requester, admin } = context;

  const body = await readJsonObject(request);
  if (!body) {
    return NextResponse.json({ error: 'Requête invalide' }, { status: 400 });
  }

  const coproprietaireId = asTrimmedString(body.coproprietaireId);
  if (!isUuid(coproprietaireId)) {
    return NextResponse.json({ error: 'coproprietaireId requis' }, { status: 400 });
  }

  const textUpdates: Record<string, string | null> = {};
  for (const field of TEXT_FIELDS) {
    if (body[field] === undefined) continue;
    if (typeof body[field] !== 'string') {
      return NextResponse.json({ error: `${field} invalide` }, { status: 422 });
    }
    textUpdates[field] = asTrimmedString(body[field]) || null;
  }
  if (textUpdates.email && !EMAIL_RE.test(textUpdates.email)) {
    return NextResponse.json({ error: 'email invalide' }, { status: 422 });
  }

  let requestedSolde: number | null = null;
  if (body.solde !== undefined) {
    const solde = Number(body.solde);
    if (!Number.isFinite(solde) || Math.abs(solde) > MAX_ABS_SOLDE) {
      return NextResponse.json({ error: 'solde invalide' }, { status: 422 });
    }
    requestedSolde = roundToCents(solde);
  }
  const soldeReason = asTrimmedString(body.solde_reason);
  if (soldeReason.length > MAX_REASON_LENGTH) {
    return NextResponse.json({ error: `Motif limité à ${MAX_REASON_LENGTH} caractères` }, { status: 422 });
  }

  if (Object.keys(textUpdates).length === 0 && requestedSolde === null) {
    return NextResponse.json({ error: 'Aucun champ à mettre à jour' }, { status: 400 });
  }

  // Récupérer la fiche (état avant modification, pour le journal) et le user_id lié
  const { data: existing, error: fetchErr } = await admin
    .from('coproprietaires')
    .select('user_id, copropriete_id, solde, nom, prenom, raison_sociale, telephone, email, adresse, complement_adresse, code_postal, ville')
    .eq('id', coproprietaireId)
    .single();
  if (fetchErr) return NextResponse.json({ error: fetchErr.message }, { status: 500 });
  const previous = existing as Record<string, unknown>;
  const coproprieteId = (existing?.copropriete_id as string | null) ?? null;

  // Le formulaire renvoie tous les champs. Seuls ceux qui changent sont écrits : une fiche dont
  // l'e-mail est périmé ne doit pas rétablir l'ancien identifiant de connexion du compte.
  for (const field of TEXT_FIELDS) {
    if (!(field in textUpdates)) continue;
    const normalize = (value: unknown) => {
      const text = asTrimmedString(value);
      return field === 'email' ? text.toLowerCase() : text;
    };
    if (normalize(textUpdates[field]) === normalize(previous[field])) delete textUpdates[field];
  }

  const previousSolde = roundToCents(Number(existing?.solde ?? 0));
  const newSolde = requestedSolde !== null && requestedSolde !== previousSolde ? requestedSolde : null;
  if (newSolde !== null && !soldeReason) {
    return NextResponse.json({ error: 'Un motif est requis pour corriger le solde' }, { status: 422 });
  }
  const hasTextUpdates = Object.keys(textUpdates).length > 0;
  if (!hasTextUpdates && newSolde === null) return NextResponse.json({ success: true });

  // Le solde ne s'écrit jamais directement : la RPC ajoute la ligne d'historique dans la même transaction.
  if (newSolde !== null) {
    const { error: balanceError } = await setCoproprietaireBalanceManually(admin, {
      coproprietaireId,
      newBalance: newSolde,
      reason: soldeReason,
      label: 'Correction du solde par le support',
      metadata: { origin: 'admin_support' },
      createdBy: requester.id,
    });
    if (balanceError) return NextResponse.json({ error: balanceError.message }, { status: 500 });
  }

  // Mise à jour de la fiche coproprietaire
  const { error } = hasTextUpdates
    ? await admin.from('coproprietaires').update(textUpdates).eq('id', coproprietaireId)
    : { error: null };
  if (error && newSolde === null) return NextResponse.json({ error: error.message }, { status: 500 });

  // ── Synchronisation du compte utilisateur lié ─────────────
  const linkedUserId = existing?.user_id as string | null;
  const syncErrors: string[] = [];
  if (linkedUserId && !error) {
    // Email → auth.users.email
    if (textUpdates.email) {
      const { error: emailSyncError } = await admin.auth.admin.updateUserById(linkedUserId, {
        email: textUpdates.email.toLowerCase(),
      });
      if (emailSyncError) syncErrors.push(`e-mail du compte : ${emailSyncError.message}`);
    }

    // Nom → auth.users.user_metadata.full_name (même logique que le profil)
    const nomChanged     = 'nom' in textUpdates;
    const prenomChanged  = 'prenom' in textUpdates;
    const raisonChanged  = 'raison_sociale' in textUpdates;
    if (nomChanged || prenomChanged || raisonChanged) {
      const raisonSociale = ('raison_sociale' in textUpdates ? textUpdates.raison_sociale : existing?.raison_sociale) ?? '';
      const prenom = ('prenom' in textUpdates ? textUpdates.prenom : existing?.prenom) ?? '';
      const nom = ('nom' in textUpdates ? textUpdates.nom : existing?.nom) ?? '';
      const newFullName = raisonSociale.trim()
        ? raisonSociale.trim()
        : `${prenom.trim()} ${nom.trim()}`.trim();
      if (newFullName) {
        const { data: authUser } = await admin.auth.admin.getUserById(linkedUserId);
        const existingMetadata = (authUser.user?.user_metadata ?? {}) as Record<string, unknown>;
        const { error: nameSyncError } = await admin.auth.admin.updateUserById(linkedUserId, {
          user_metadata: { ...existingMetadata, full_name: newFullName },
        });
        if (nameSyncError) syncErrors.push(`nom du compte : ${nameSyncError.message}`);
        // Mettre à jour également la table profiles
        const { error: profileSyncError } = await admin.from('profiles').upsert(
          { id: linkedUserId, full_name: newFullName },
          { onConflict: 'id' },
        );
        if (profileSyncError) syncErrors.push(`profil : ${profileSyncError.message}`);
      }
    }
  }

  // En cas d'échec de la fiche, seul le solde a été appliqué : le journal ne doit rien annoncer d'autre.
  const updates: Record<string, unknown> = {
    ...(error ? {} : textUpdates),
    ...(newSolde !== null ? { solde: newSolde } : {}),
  };
  const updatedFields = Object.keys(updates);
  await logAdminAction({
    adminEmail: requester.email ?? '',
    eventType: 'admin_coproprietaire_updated',
    label: `Copropriétaire modifié — ${coproprietaireId}`,
    severity: newSolde !== null ? 'warning' : 'info',
    coproprieteId,
    metadata: {
      coproprietaireId,
      linkedUserId,
      ...(linkedUserId ? { targetUserId: linkedUserId } : {}),
      updatedFields,
      before: Object.fromEntries(updatedFields.map((field) => [field, previous[field] ?? null])),
      after: Object.fromEntries(updatedFields.map((field) => [field, updates[field]])),
      ...(newSolde !== null ? { motif: soldeReason } : {}),
      ...(syncErrors.length > 0 ? { syncErrors } : {}),
    },
  });

  if (newSolde !== null) {
    try {
      await revalidateCoproFinance(coproprieteId);
    } catch (revalidationError) {
      console.error('[admin/coproprietaires] solde corrigé, actualisation du cache impossible:', revalidationError);
    }
  }

  if (error) {
    return NextResponse.json(
      { error: `Solde corrigé, mais la fiche n’a pas pu être mise à jour — ${error.message}` },
      { status: 500 },
    );
  }

  if (syncErrors.length > 0) {
    return NextResponse.json(
      { error: `Fiche mise à jour, mais synchronisation du compte impossible — ${syncErrors.join(' ; ')}` },
      { status: 500 },
    );
  }

  return NextResponse.json({ success: true });
}

// ── POST : lier un copropriétaire à un compte utilisateur ─────
export async function POST(request: NextRequest) {
  const context = await getRequestAdmin();
  if (!context) {
    return NextResponse.json({ error: 'Non autorisé' }, { status: 403 });
  }
  const { user: requester, admin } = context;

  const body = await readJsonObject(request);
  if (!body) {
    return NextResponse.json({ error: 'Requête invalide' }, { status: 400 });
  }

  if (body.action !== 'link_user') {
    return NextResponse.json({ error: 'Action non reconnue' }, { status: 400 });
  }

  const coproprietaireId = asTrimmedString(body.coproprietaireId);
  const linkUserId = asTrimmedString(body.linkUserId);
  if (!isUuid(coproprietaireId) || !isUuid(linkUserId)) {
    return NextResponse.json({ error: 'coproprietaireId et linkUserId requis' }, { status: 400 });
  }

  const { data: fiche, error: ficheError } = await admin
    .from('coproprietaires')
    .select('id, user_id, copropriete_id')
    .eq('id', coproprietaireId)
    .maybeSingle();
  if (ficheError) return NextResponse.json({ error: ficheError.message }, { status: 500 });
  if (!fiche) return NextResponse.json({ error: 'Fiche copropriétaire introuvable' }, { status: 404 });
  if (fiche.user_id && fiche.user_id !== linkUserId) {
    return NextResponse.json({ error: 'Cette fiche est déjà liée à un autre compte utilisateur' }, { status: 409 });
  }

  const { data: targetUser, error: targetUserError } = await admin.auth.admin.getUserById(linkUserId);
  if (targetUserError || !targetUser?.user) {
    return NextResponse.json({ error: 'Compte utilisateur introuvable' }, { status: 404 });
  }

  const { error } = await admin
    .from('coproprietaires')
    .update({ user_id: linkUserId })
    .eq('id', coproprietaireId);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  await logAdminAction({
    adminEmail: requester.email ?? '',
    eventType: 'admin_coproprietaire_updated',
    label: `Fiche copropriétaire liée au compte utilisateur ${linkUserId}`,
    coproprieteId: (fiche.copropriete_id as string | null) ?? null,
    metadata: {
      coproprietaireId,
      linkedUserId: linkUserId,
      targetUserId: linkUserId,
    },
  });

  return NextResponse.json({ success: true });
}
