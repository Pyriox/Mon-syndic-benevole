import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { removeIncidentPhotos } from '@/lib/incident-photos';

// DELETE /api/incidents/[incidentId] — supprime l'incident et ses photos
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ incidentId: string }> }) {
  const { incidentId } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Non autorisé' }, { status: 401 });

  // Suppression avec la session de l'utilisateur : les règles RLS décident qui en a le droit.
  const { data: deleted, error } = await supabase.from('incidents').delete().eq('id', incidentId).select('id');
  if (error) return NextResponse.json({ error: 'Suppression impossible.' }, { status: 500 });
  if (!deleted?.length) return NextResponse.json({ error: 'Accès refusé' }, { status: 403 });

  try {
    await removeIncidentPhotos(createAdminClient(), deleted[0].id as string);
  } catch (err) {
    console.error(`[incidents/delete] photos de ${incidentId} non supprimées :`, err);
  }

  return NextResponse.json({ ok: true });
}
