// ============================================================
// Route : PATCH /api/ag/[agId]/recommande
// Trace la date de première présentation de la lettre recommandée, qui fait
// courir le délai de 21 jours.
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { requireAgSyndic } from '@/lib/ag-server';
import { DELAI_CONVOCATION_JOURS, joursFrancsAvantAg } from '@/lib/ag-votes';
import { getParisDateInputValue } from '@/lib/utils';

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ agId: string }> }) {
  const { agId } = await params;
  const body = await request.json().catch(() => null) as { date?: unknown } | null;
  const date = body?.date === null ? null : typeof body?.date === 'string' ? body.date : undefined;
  const today = getParisDateInputValue(new Date().toISOString());
  if (date === undefined || (date !== null && (new Date(`${date}T00:00:00Z`).toJSON()?.slice(0, 10) !== date || date > today))) {
    return NextResponse.json({ message: 'Indiquez une date passée ou du jour.' }, { status: 400 });
  }

  const access = await requireAgSyndic(agId);
  if ('response' in access) return access.response;
  const { admin, context } = access;
  if (context.ag.statut !== 'planifiee') {
    return NextResponse.json({ message: "La date du recommandé ne se modifie qu'avant l'assemblée." }, { status: 409 });
  }

  const { error } = await admin.from('assemblees_generales').update({ convocation_recommandee_le: date }).eq('id', agId);
  if (error) return NextResponse.json({ message: 'Enregistrement impossible.' }, { status: 500 });

  const jours = date ? joursFrancsAvantAg(getParisDateInputValue(context.ag.date_ag), date) : null;
  return NextResponse.json({
    message: jours !== null && jours < DELAI_CONVOCATION_JOURS
      ? `Date enregistrée. Attention : ${Math.max(jours, 0)} jour(s) franc(s) seulement avant l'assemblée, le délai légal est de ${DELAI_CONVOCATION_JOURS} jours francs.`
      : 'Date enregistrée.',
  });
}
