'use server';

import { revalidatePath } from 'next/cache';
import { requireAdminPage } from '@/lib/admin-page';
import { invalidateAdminStripeCache } from '@/lib/admin-stripe-cache';

export async function refreshSubscriptions(): Promise<void> {
  await requireAdminPage();
  invalidateAdminStripeCache();
  revalidatePath('/admin/abonnements');
}
