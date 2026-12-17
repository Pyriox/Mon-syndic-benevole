// ============================================================
// Route : GET /api/health
// Sonde publique minimale pour les moniteurs externes (GitHub Actions, uptime).
// Ne renvoie aucun détail interne : seulement l'état global.
// ============================================================
import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const { error } = await createAdminClient().from('admin_users').select('user_id').limit(1);
    if (error) throw error;
    return NextResponse.json({ status: 'ok' }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ status: 'error' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
