import { NextResponse } from 'next/server';
import type { createAdminClient } from '@/lib/supabase/admin';

export type AdminClient = ReturnType<typeof createAdminClient>;
export type Requester = { id: string; email?: string };

export type ActionContext = {
  admin: AdminClient;
  requester: Requester;
  email: string;
  userId: string;
};

export function fail(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}
