// ============================================================
// Route : POST /api/log-activity
// Enregistre un événement d'activité depuis un composant client.
// Appelé avec fetch(..., { keepalive: true }) pour que la requête
// survive aux navigations immédiates.
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { isReservedEventType, sanitizeClientMetadata } from '@/lib/client-events';
import { insertUserEvent } from '@/lib/user-event-log';

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user?.email) return NextResponse.json({ ok: false }, { status: 401 });

    const body = await req.json() as {
      eventType: string;
      label?: string;
      severity?: 'info' | 'warning' | 'error';
      metadata?: Record<string, unknown>;
      coproprieteId?: string | null;
    };

    if (!body.eventType?.trim()) return NextResponse.json({ ok: false }, { status: 400 });
    if (isReservedEventType(body.eventType)) return NextResponse.json({ ok: false }, { status: 403 });

    await insertUserEvent({
      userId: user.id,
      email: user.email,
      eventType: body.eventType,
      label: body.label ?? '',
      severity: body.severity ?? 'info',
      metadata: sanitizeClientMetadata(body.metadata),
      coproprieteId: body.coproprieteId ?? null,
      sessionId: null,
    });

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
