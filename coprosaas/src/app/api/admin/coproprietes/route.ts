// ============================================================
// API Admin — gestion des abonnements des copropriétés
//
// POST /api/admin/coproprietes  { action, coproId }
//   → reassign_syndic
// PATCH /api/admin/coproprietes  { coproId, nom?, adresse?, code_postal?, ville?, nombre_lots? }
//   → modifier les informations générales d’une copropriété
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { isAdminUser } from '@/lib/admin-config';
import { findAdminAuthUserByEmail } from '@/lib/admin-auth-users';
import { logAdminAction } from '@/lib/user-event-log';
import { asTrimmedString, isUuid, readJsonObject } from '@/lib/api-body';

async function checkAdmin() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const admin = createAdminClient();
  return (await isAdminUser(user.id, admin)) ? user : null;
}

export async function POST(request: NextRequest) {
  const requester = await checkAdmin();
  if (!requester) {
    return NextResponse.json({ error: 'Non autorisé' }, { status: 403 });
  }

  const body = await readJsonObject(request);
  if (!body) {
    return NextResponse.json({ error: 'Requête invalide' }, { status: 400 });
  }
  const action = asTrimmedString(body.action);
  const coproId = asTrimmedString(body.coproId);

  if (!isUuid(coproId)) {
    return NextResponse.json({ error: 'coproId requis' }, { status: 400 });
  }

  const admin = createAdminClient();

  if (action === 'reassign_syndic') {
    const newEmail = asTrimmedString(body.newEmail);
    if (!newEmail) {
      return NextResponse.json({ error: 'newEmail requis' }, { status: 400 });
    }

    const target = await findAdminAuthUserByEmail(admin, newEmail);
    if (!target) {
      return NextResponse.json({ error: `Aucun compte trouvé pour ${newEmail}` }, { status: 404 });
    }

    const { data: reassigned, error: updErr } = await admin
      .from('coproprietes')
      .update({ syndic_id: target.id })
      .eq('id', coproId)
      .select('id');

    if (updErr) return NextResponse.json({ error: updErr.message }, { status: 500 });
    if (!reassigned?.length) return NextResponse.json({ error: 'Copropriété introuvable' }, { status: 404 });
    await logAdminAction({
      adminEmail: requester.email ?? '',
      eventType: 'admin_syndic_reassigned',
      label: `Syndic réassigné — ${coproId}`,
      severity: 'warning',
      metadata: { coproId, newSyndicId: target.id, newSyndicEmail: newEmail.toLowerCase() },
    });
    return NextResponse.json({ success: true, newSyndicId: target.id });
  }

  return NextResponse.json({ error: 'Action inconnue' }, { status: 400 });
}

// ── PATCH : modifier les infos d’une copropriété ───────────────────────
export async function PATCH(request: NextRequest) {
  const requester = await checkAdmin();
  if (!requester) {
    return NextResponse.json({ error: 'Non autorisé' }, { status: 403 });
  }

  const body = await readJsonObject(request);
  if (!body) {
    return NextResponse.json({ error: 'Requête invalide' }, { status: 400 });
  }

  const coproId = asTrimmedString(body.coproId);
  if (!isUuid(coproId)) {
    return NextResponse.json({ error: 'coproId requis' }, { status: 400 });
  }

  const updates: Record<string, unknown> = {};
  for (const field of ['nom', 'adresse', 'code_postal', 'ville'] as const) {
    if (body[field] === undefined) continue;
    if (typeof body[field] !== 'string') {
      return NextResponse.json({ error: `${field} invalide` }, { status: 422 });
    }
    updates[field] = asTrimmedString(body[field]) || null;
  }
  if (body.nombre_lots !== undefined) {
    const parsedLots = Number(body.nombre_lots);
    if (!Number.isFinite(parsedLots) || parsedLots < 0) {
      return NextResponse.json({ error: 'nombre_lots invalide' }, { status: 422 });
    }
    updates.nombre_lots = Math.trunc(parsedLots);
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: 'Aucun champ à mettre à jour' }, { status: 400 });
  }

  const admin = createAdminClient();
  const { error } = await admin.from('coproprietes').update(updates).eq('id', coproId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  await logAdminAction({
    adminEmail: requester.email ?? '',
    eventType: 'admin_copro_updated',
    label: `Copropriété modifiée — ${coproId}`,
    metadata: { coproId, updatedFields: Object.keys(updates) },
  });
  return NextResponse.json({ success: true });
}
