// PATCH /api/admin/users — coordonnées d'un compte, répercutées sur le profil et les fiches liées.
import { NextResponse } from 'next/server';
import { logAdminAction } from '@/lib/user-event-log';
import { fail, type AdminClient, type Requester } from './shared';

const ALLOWED_FIELDS = ['email', 'fullName', 'prenom', 'nom', 'telephone', 'adresse', 'complement_adresse', 'code_postal', 'ville'] as const;
const FICHE_FIELDS = ['prenom', 'nom', 'telephone', 'adresse', 'complement_adresse', 'code_postal', 'ville'] as const;

export async function updateUser(
  admin: AdminClient,
  requester: Requester,
  userId: string,
  body: Record<string, unknown>,
) {
  for (const field of ALLOWED_FIELDS) {
    if (body[field] !== undefined && typeof body[field] !== 'string') {
      return fail(`Champ invalide : ${field}`, 400);
    }
  }
  const fields = Object.fromEntries(ALLOWED_FIELDS.filter((field) => typeof body[field] === 'string').map((field) => [field, (body[field] as string).trim()]));
  if (Object.keys(fields).length === 0) {
    return fail('Aucun champ à mettre à jour', 400);
  }
  if (fields.email !== undefined && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email)) {
    return fail('Adresse e-mail invalide', 400);
  }

  const { data: target, error: targetError } = await admin.auth.admin.getUserById(userId);
  if (targetError || !target.user) {
    return fail(targetError?.message ?? 'Utilisateur introuvable', 404);
  }

  const ficheUpdates: Record<string, string | null> = {};
  for (const field of FICHE_FIELDS) {
    if (fields[field] !== undefined) ficheUpdates[field] = fields[field] || null;
  }
  if (fields.email !== undefined) ficheUpdates.email = fields.email.toLowerCase();
  const { data: fiches, error: fichesError } = await admin.from('coproprietaires').select('id').eq('user_id', userId);
  if (fichesError) return fail(fichesError.message, 500);
  if (!fiches?.length && FICHE_FIELDS.some((field) => fields[field] !== undefined && !['nom', 'prenom'].includes(field))) {
    return fail('Aucune fiche copropriétaire liée : impossible d’enregistrer les coordonnées postales ou le téléphone.', 409);
  }

  const metadata = { ...target.user.user_metadata };
  if (fields.fullName !== undefined) metadata.full_name = fields.fullName;
  if (fields.prenom !== undefined) metadata.prenom = fields.prenom;
  if (fields.telephone !== undefined) {
    metadata.phone = fields.telephone;
    metadata.telephone = fields.telephone;
  }
  const { error: authError } = await admin.auth.admin.updateUserById(userId, {
    ...(fields.email !== undefined ? { email: fields.email.toLowerCase() } : {}),
    user_metadata: metadata,
  });
  if (authError) return fail(authError.message, 500);

  const profileUpdates: Record<string, string | null> = {};
  if (fields.fullName !== undefined) profileUpdates.full_name = fields.fullName || null;
  if (fields.prenom !== undefined) profileUpdates.prenom = fields.prenom || null;
  if (fields.email !== undefined) profileUpdates.email = fields.email.toLowerCase();
  if (Object.keys(profileUpdates).length > 0) {
    const { error } = await admin.from('profiles').upsert({ id: userId, ...profileUpdates }, { onConflict: 'id' });
    if (error) return fail(`Compte mis à jour, mais synchronisation du profil impossible : ${error.message}`, 500);
  }
  if (Object.keys(ficheUpdates).length > 0 && fiches?.length) {
    const { error } = await admin.from('coproprietaires').update(ficheUpdates).eq('user_id', userId);
    if (error) return fail(`Compte mis à jour, mais synchronisation des fiches impossible : ${error.message}`, 500);
  }

  await logAdminAction({
    adminEmail: requester.email ?? '',
    eventType: 'admin_user_updated',
    label: `Utilisateur modifié — ${userId}`,
    metadata: {
      targetUserId: userId,
      updatedFields: Object.keys(fields),
    },
  });

  return NextResponse.json({ success: true });
}
