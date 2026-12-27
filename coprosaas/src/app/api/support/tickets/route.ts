// ============================================================
// GET /api/support/tickets?status=&q=&assignee=&page=&ticket=
// Liste paginée des tickets (+ compteurs et ticket sélectionné). Réservé à l'admin.
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { getRequestAdmin } from '@/lib/admin-request';
import { loadAdminSupportView, parseSupportListParams } from '@/lib/admin-support';

export async function GET(req: NextRequest) {
  const ctx = await getRequestAdmin();
  if (!ctx) {
    return NextResponse.json({ message: 'Non autorisé' }, { status: 403 });
  }

  const params = parseSupportListParams((key) => req.nextUrl.searchParams.get(key));
  const view = await loadAdminSupportView(ctx.admin, params, ctx.user.id);
  if (view.error) {
    return NextResponse.json({ message: 'Erreur base de données' }, { status: 500 });
  }
  return NextResponse.json(view);
}
