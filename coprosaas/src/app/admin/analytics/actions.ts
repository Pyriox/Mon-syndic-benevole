'use server';

import { requireAdminPage } from '@/lib/admin-page';
import { invalidateAdminStripeCache } from '@/lib/admin-stripe-cache';
import { invalidateGa4Cache } from '@/lib/ga4-admin-cache';

/** Bouton « Actualiser » : sans purge, il relirait les mêmes données en cache. */
export async function refreshAnalyticsData(): Promise<void> {
  await requireAdminPage();
  invalidateGa4Cache();
  invalidateAdminStripeCache();
}
