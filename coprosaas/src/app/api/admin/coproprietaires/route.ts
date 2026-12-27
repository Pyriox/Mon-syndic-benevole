// ============================================================
// API Admin — gestion des copropriétaires
//
// PATCH /api/admin/coproprietaires  { coproprietaireId, nom?, prenom?, raison_sociale?,
//                                     telephone?, email?, adresse?, complement_adresse?,
//                                     code_postal?, ville?, solde? }
//   → modifier les informations d'un copropriétaire
//   → si user_id renseigné : synchronise aussi auth.users (email, full_name)
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isAdminUser } from '@/lib/admin-config';
import { logAdminAction } from '@/lib/user-event-log';
import { asTrimmedString, isUuid, readJsonObject } from '@/lib/api-body';

const TEXT_FIELDS = [
  'nom', 'prenom', 'raison_sociale', 'telephone', 'email',
  'adresse', 'complement_adresse', 'code_postal', 'ville',
] as const;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_ABS_SOLDE = 10_000_000;

async function checkAdmin() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const admin = createAdminClient();
  return (await isAdminUser(user.id, admin)) ? user : null;
}

// ── PATCH : modifier un copropriétaire ────────────────────────
export async function PATCH(request: NextRequest) {
  const requester = await checkAdmin();
  if (!requester) {
    return NextResponse.json({ error: 'Non autorisé' }, { status: 403 });
  }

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

  const updates: Record<string, unknown> = { ...textUpdates };
  if (body.solde !== undefined) {
    const solde = Number(body.solde);
    if (!Number.isFinite(solde) || Math.abs(solde) > MAX_ABS_SOLDE) {
      return NextResponse.json({ error: 'solde invalide' }, { status: 422 });
    }
    updates.solde = solde;
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: 'Aucun champ à mettre à jour' }, { status: 400 });
  }

  const admin = createAdminClient();

  // Récupérer la fiche pour connaître le user_id lié
  const { data: existing, error: fetchErr } = await admin
    .from('coproprietaires')
    .select('user_id, nom, prenom, raison_sociale')
    .eq('id', coproprietaireId)
    .single();
  if (fetchErr) return NextResponse.json({ error: fetchErr.message }, { status: 500 });

  // Mise à jour de la fiche coproprietaire
  const { error } = await admin
    .from('coproprietaires')
    .update(updates)
    .eq('id', coproprietaireId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // ── Synchronisation du compte utilisateur lié ─────────────
  const linkedUserId = existing?.user_id as string | null;
  const syncErrors: string[] = [];
  if (linkedUserId) {
    // Email → auth.users.email
    if (textUpdates.email) {
      const { error: emailSyncError } = await admin.auth.admin.updateUserById(linkedUserId, {
        email: textUpdates.email.toLowerCase(),
      });
      if (emailSyncError) syncErrors.push(`e-mail du compte : ${emailSyncError.message}`);
    }

    // Nom → auth.users.user_metadata.full_name (même logique que le profil)
    const nomChanged     = body.nom             !== undefined;
    const prenomChanged  = body.prenom          !== undefined;
    const raisonChanged  = body.raison_sociale  !== undefined;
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

  await logAdminAction({
    adminEmail: requester.email ?? '',
    eventType: 'admin_coproprietaire_updated',
    label: `Copropriétaire modifié — ${coproprietaireId}`,
    metadata: {
      coproprietaireId,
      linkedUserId,
      updatedFields: Object.keys(updates),
      ...(syncErrors.length > 0 ? { syncErrors } : {}),
    },
  });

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
  const requester = await checkAdmin();
  if (!requester) {
    return NextResponse.json({ error: 'Non autorisé' }, { status: 403 });
  }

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

  const admin = createAdminClient();

  const { data: fiche, error: ficheError } = await admin
    .from('coproprietaires')
    .select('id, user_id')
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
    metadata: {
      coproprietaireId,
      linkedUserId: linkUserId,
    },
  });

  return NextResponse.json({ success: true });
}
