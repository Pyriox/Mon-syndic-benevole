import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { deleteCoproprieteData } from '@/lib/delete-copropriete-data';
import { rateLimit } from '@/lib/rate-limit';

export const maxDuration = 60;

// DELETE /api/coproprietes/[id]
// Body : { password: string }
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Non autorisé' }, { status: 401 });

  if (!await rateLimit(`delete-copro:${user.id}`, 5, 10 * 60_000)) {
    return NextResponse.json({ error: 'Trop de tentatives. Réessayez dans 10 minutes.' }, { status: 429 });
  }

  const body = await request.json().catch(() => null) as { password?: unknown } | null;
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!password) return NextResponse.json({ error: 'Mot de passe requis' }, { status: 400 });

  // Ré-authentification : une session volée ne suffit pas à détruire une copropriété
  const { error: passwordError } = await supabase.auth.signInWithPassword({ email: user.email ?? '', password });
  if (passwordError) return NextResponse.json({ error: 'Mot de passe incorrect.' }, { status: 401 });

  const admin = createAdminClient();
  const { data: copro } = await admin
    .from('coproprietes')
    .select('id')
    .eq('id', id)
    .eq('syndic_id', user.id)
    .maybeSingle();
  if (!copro) return NextResponse.json({ error: 'Copropriété introuvable' }, { status: 404 });

  const result = await deleteCoproprieteData(admin, id);
  if (!result.ok) {
    console.error('[coproprietes/delete]', result.error);
    return NextResponse.json({ error: 'La suppression est incomplète. Réessayez dans quelques instants.' }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
