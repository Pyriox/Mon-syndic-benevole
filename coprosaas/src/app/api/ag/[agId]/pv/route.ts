import { NextRequest, NextResponse } from 'next/server';
import { requireAgSyndic } from '@/lib/ag-server';
import { buildAgDocument } from '@/lib/ag-emails-send';

export async function GET(_req: NextRequest, { params }: { params: Promise<{ agId: string }> }) {
  const { agId } = await params;
  const access = await requireAgSyndic(agId, { abonnement: false });
  if ('response' in access) return access.response;
  if (access.context.ag.statut !== 'terminee') {
    return NextResponse.json({ message: 'Le PV est disponible après la clôture.' }, { status: 409 });
  }

  const { buffer, filename } = buildAgDocument(access.context, 'pv');
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
