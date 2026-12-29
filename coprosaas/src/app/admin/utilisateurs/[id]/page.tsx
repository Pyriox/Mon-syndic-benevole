import Link from 'next/link';
import { AlertTriangle, ArrowLeft, Building2, CheckCircle2, Clock, LifeBuoy, Mail, MapPin, Phone, ShieldAlert, User2 } from 'lucide-react';
import { requireAdminPage } from '@/lib/admin-page';
import { formatDateFR } from '@/lib/emails/base';
import { getPendingDeletion } from '@/lib/pending-deletion';
import { appendAdminFrom, buildAdminPath, resolveAdminBackHref } from '@/lib/admin-list-params';
import { formatAdminDateTime } from '@/lib/admin-format';
import { lastVisitAt, splitLinkedCopros } from '@/lib/admin-users';
import AdminImpersonate from '../../AdminImpersonate';
import AdminCopyId from '../../AdminCopyId';
import AdminUserEventTimeline from '../../AdminUserEventTimeline';
import AdminUserConfirmActions from '../../AdminUserConfirmActions';
import AdminLinkCoproprietaireUser from '../../AdminLinkCoproprietaireUser';
import AdminUserSuspendAction from '../../AdminUserSuspendAction';
import AdminUserActionsDetail from '../../AdminUserActionsDetail';
import AdminUserMarketingAction from '../../AdminUserMarketingAction';
import { PlanBadge, RoleBadge } from '../../AdminBadges';

const EVENT_CATEGORY_MAP = {
  billing: ['trial_started', 'subscription_created', 'subscription_cancelled', 'trial_cancelled', 'subscription_cancel_scheduled', 'payment_succeeded', 'payment_failed', 'begin_checkout', 'checkout_session_expired', 'checkout_3ds_failed'],
  account: ['account_confirmed', 'user_registered', 'password_reset_requested', 'password_reset_completed', 'login_success', 'login_failed', 'email_confirmation_resent', 'ticket_created', 'account_deletion_requested', 'account_deletion_cancelled'],
  admin: ['admin_user_deleted', 'admin_resend_confirmation', 'admin_reset_password', 'admin_force_confirm', 'admin_invitation_cancelled', 'admin_role_revoked', 'admin_role_granted', 'admin_role_changed', 'admin_account_suspended', 'admin_account_unsuspended', 'admin_user_updated', 'admin_invitation_deleted', 'admin_syndic_reassigned', 'admin_copro_updated', 'admin_impersonation_link_created', 'admin_impersonation_opened', 'admin_impersonation_closed', 'admin_coproprietaire_updated', 'admin_appel_fonds_edit', 'admin_appel_fonds_cancel', 'admin_appel_fonds_delete'],
  copro: ['copropriete_created', 'copropriete_updated', 'coproprietaire_added', 'coproprietaire_updated', 'coproprietaire_deleted', 'lot_added', 'lot_updated', 'lot_deleted', 'document_added', 'document_updated', 'document_deleted', 'ag_created', 'ag_updated', 'ag_status_changed', 'ag_pv_envoye', 'appel_fonds_created', 'appel_fonds_deleted', 'appel_fonds_status_changed', 'paiement_confirme', 'paiement_annule', 'depense_created', 'depense_updated', 'depense_deleted', 'invitation_accepted'],
  reminders: ['onboarding_copro_reminder_j2_sent', 'onboarding_copro_reminder_j7_sent', 'onboarding_copro_reminder_j14_sent', 'onboarding_copro_reminder_j21_sent', 'onboarding_copro_reminder_j30_sent', 'checkout_abandon_j1_reminder_sent', 'checkout_abandon_j3_reminder_sent', 'churn_reactivation_j7_sent', 'churn_reactivation_j30_sent'],
  email: ['email_delivery'],
} as const;

const USER_LEVEL_EVENT_TYPES: string[] = [
  ...EVENT_CATEGORY_MAP.billing,
  ...EVENT_CATEGORY_MAP.account,
  ...EVENT_CATEGORY_MAP.admin,
  ...EVENT_CATEGORY_MAP.copro,
  // email_delivery is merged from email_deliveries table, not from user_events
  // reminders events are fetched separately by user_email (no user_id on cron events)
];

export default async function AdminUtilisateurProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ logPage?: string; from?: string; logCategory?: string; logLevel?: string }>;
}) {
  const { id } = await params;
  const { logPage, from, logCategory, logLevel } = await searchParams;
  const backHref = resolveAdminBackHref(from, '/admin/utilisateurs');

  const { user, admin } = await requireAdminPage();

  const [
    authUserRes,
    adminRoleRes,
    profileRes,
    syndicCoprosRes,
  ] = await Promise.all([
    admin.auth.admin.getUserById(id),
    admin.from('admin_users').select('user_id').eq('user_id', id).maybeSingle(),
    admin.from('profiles').select('last_active_at, full_name, suspended_at, unsubscribe_marketing').eq('id', id).maybeSingle(),
    admin.from('coproprietes').select('id, nom, plan, plan_id, created_at, stripe_subscription_id').eq('syndic_id', id).order('created_at', { ascending: false }),
  ]);

  const authUser = authUserRes.data.user;
  if (!authUser) {
    return (
      <div className="space-y-4 pb-16">
        <Link href={backHref} className="inline-flex items-center gap-1.5 text-xs text-gray-500 hover:text-gray-700">
          <ArrowLeft size={13} /> {from ? 'Retour au contexte précédent' : 'Retour aux utilisateurs'}
        </Link>
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6 text-sm text-gray-500">Utilisateur introuvable.</div>
      </div>
    );
  }

  const email = authUser.email?.toLowerCase() ?? '';
  const isMember = (authUser.user_metadata as Record<string, string> | null)?.role === 'copropriétaire';
  const isAdmin = !!adminRoleRes.data;
  const role: 'admin' | 'syndic' | 'membre' = isAdmin ? 'admin' : isMember ? 'membre' : 'syndic';

  const [
    memberByIdRes,
    memberByEmailRes,
    ticketsRes,
    openTicketsRes,
    eventsRes,
    lastSessionRes,
    emailDeliveriesRes,
    reminderEventsRes,
  ] = await Promise.all([
    admin
      .from('coproprietaires')
      .select('id, nom, prenom, raison_sociale, email, telephone, adresse, complement_adresse, code_postal, ville, solde, copropriete_id, user_id, coproprietes(id, nom)')
      .eq('user_id', id),
    email
      ? admin
          .from('coproprietaires')
          .select('id, nom, prenom, raison_sociale, email, telephone, adresse, complement_adresse, code_postal, ville, solde, copropriete_id, user_id, coproprietes(id, nom)')
          .eq('email', email)
      : Promise.resolve({ data: [], error: null }),
    email
      ? admin
          .from('support_tickets')
          .select('id, subject, status, updated_at')
          .eq('user_email', email)
          .order('updated_at', { ascending: false })
          .limit(10)
      : Promise.resolve({ data: [], error: null }),
    email
      ? admin
          .from('support_tickets')
          .select('id', { count: 'exact', head: true })
          .eq('user_email', email)
          .neq('status', 'resolu')
      : Promise.resolve({ count: 0, error: null }),
    admin
      .from('user_events')
      .select('id, event_type, label, created_at, severity, metadata, copropriete_id')
      // Événements du compte, plus les actions admin qui le visent (acteur = admin, cible dans metadata)
      .or(`user_id.eq.${id},metadata->>targetUserId.eq.${id}`)
      .in('event_type', USER_LEVEL_EVENT_TYPES)
      .order('created_at', { ascending: false })
      .limit(200),
    // Dernière session active (heartbeat, le plus fiable)
    admin
      .from('user_sessions')
      .select('last_activity_at')
      .eq('user_id', id)
      .order('last_activity_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    email
      ? admin
          .from('email_deliveries')
          .select('id, template_key, subject, status, sent_at, created_at')
          .eq('recipient_email', email)
          .order('created_at', { ascending: false })
          .limit(20)
      : Promise.resolve({ data: [], error: null }),
    // Relances cron (stockées avec user_email uniquement, pas de user_id)
    email
      ? admin
          .from('user_events')
          .select('id, event_type, label, created_at, severity, metadata, copropriete_id')
          .eq('user_email', email)
          .in('event_type', EVENT_CATEGORY_MAP.reminders)
          .order('created_at', { ascending: false })
          .limit(100)
      : Promise.resolve({ data: [], error: null }),
  ]);

  const syndicCopros = (syndicCoprosRes.data ?? []) as { id: string; nom: string; plan: string | null; plan_id: string | null; created_at: string; stripe_subscription_id: string | null }[];
  const hasSubscription = syndicCopros.some((c) => c.stripe_subscription_id);

  const memberRowsRaw = [
    ...((memberByIdRes.data ?? []) as Array<{ id: string; nom: string; prenom: string; raison_sociale: string | null; email: string; telephone: string | null; adresse: string | null; complement_adresse: string | null; code_postal: string | null; ville: string | null; solde: number; copropriete_id: string; user_id: string | null; coproprietes: { id?: string; nom: string } | { id?: string; nom: string }[] | null }>),
    ...((memberByEmailRes.data ?? []) as Array<{ id: string; nom: string; prenom: string; raison_sociale: string | null; email: string; telephone: string | null; adresse: string | null; complement_adresse: string | null; code_postal: string | null; ville: string | null; solde: number; copropriete_id: string; user_id: string | null; coproprietes: { id?: string; nom: string } | { id?: string; nom: string }[] | null }>),
  ];

  const seen = new Set<string>();
  const memberRows = memberRowsRaw.filter((row) => {
    if (seen.has(row.id)) return false;
    seen.add(row.id);
    return true;
  });

  const profileLastActive = (profileRes.data as { last_active_at: string | null } | null)?.last_active_at ?? null;
  const unsubscribeMarketing = (profileRes.data as { unsubscribe_marketing: boolean } | null)?.unsubscribe_marketing ?? false;
  const lastSessionAt = (lastSessionRes.data as { last_activity_at: string } | null)?.last_activity_at ?? null;
  const lastSignal = [lastSessionAt, profileLastActive].filter((v): v is string => !!v).sort().at(-1) ?? null;
  const lastActive = lastVisitAt(lastSignal, authUser.last_sign_in_at);
  const hasLoadError = [
    adminRoleRes, profileRes, syndicCoprosRes, memberByIdRes, memberByEmailRes, ticketsRes,
    openTicketsRes, eventsRes, lastSessionRes, emailDeliveriesRes, reminderEventsRes,
  ].some((result) => result.error);
  const openTicketCount = openTicketsRes.error ? null : openTicketsRes.count ?? 0;
  const fullName = ((authUser.user_metadata as Record<string, string> | null)?.full_name
    ?? (profileRes.data as { full_name: string | null } | null)?.full_name
    ?? null);
  const isSuspended = !!((profileRes.data as { suspended_at?: string | null } | null)?.suspended_at);
  const pendingDeletion = getPendingDeletion(authUser.app_metadata);

  const TEMPLATE_LABELS: Record<string, string> = {
    confirmation: 'Confirmation de compte',
    reset_password: 'Réinitialisation du mot de passe',
    invitation: 'Invitation copropriétaire',
    convocation_ag: 'Convocation AG',
    pv_ag: 'PV d\'AG',
    appel_fonds: 'Avis d\'appel de fonds',
    relance: 'Relance de paiement',
    onboarding_j2: 'Email d\'onboarding J+2',
    onboarding_j7: 'Email d\'onboarding J+7',
    onboarding_j14: 'Email preuve sociale J+14',
    onboarding_j21: 'Email d\'onboarding J+21',
  };

  const userEvents = (eventsRes.data ?? []) as Array<{
    id: string;
    event_type: string;
    label: string;
    created_at: string;
    severity?: 'info' | 'warning' | 'error';
    metadata?: Record<string, unknown> | null;
    copropriete_id?: string | null;
  }>;

  const coproNomMap = new Map(syndicCopros.map((c) => [c.id, c.nom]));
  const COPRO_EVENT_TYPES = new Set<string>(EVENT_CATEGORY_MAP.copro);

  const enrichedUserEvents = userEvents.map((e) => {
    const coproId = e.copropriete_id;
    const coproprieteContext = (coproId && COPRO_EVENT_TYPES.has(e.event_type) && coproNomMap.has(coproId))
      ? { id: coproId, nom: coproNomMap.get(coproId)! }
      : null;
    return { ...e, coproprieteContext };
  });

  // Templates déjà affichés via un événement user_events dans la catégorie "Relances" — ne pas dupliquer.
  const REMINDER_COVERED_TEMPLATES = new Set([
    'syndic_onboarding_j2', 'syndic_onboarding_j7', 'syndic_onboarding_j14', 'syndic_onboarding_j21', 'syndic_onboarding_j30',
    'subscription_checkout_abandon_j1', 'subscription_checkout_abandon_j3',
    'subscription_churn_reactivation_j7', 'subscription_churn_reactivation_j30',
  ]);

  const emailEvents = (emailDeliveriesRes.data ?? [])
    .filter((d) => !REMINDER_COVERED_TEMPLATES.has((d as { template_key: string }).template_key))
    .map((d) => {
      const delivery = d as { id: string; template_key: string; subject: string | null; status: string; sent_at: string | null; created_at: string };
      return {
        id: `email-${delivery.id}`,
        event_type: 'email_delivery' as const,
        label: delivery.subject ?? TEMPLATE_LABELS[delivery.template_key] ?? delivery.template_key,
        severity: (delivery.status === 'bounced' || delivery.status === 'failed') ? 'error' as const : 'info' as const,
        created_at: delivery.sent_at ?? delivery.created_at,
        metadata: { template: delivery.template_key, statut: delivery.status } as Record<string, unknown>,
      };
    });

  const reminderEvents = ((reminderEventsRes as { data: unknown[] | null }).data ?? []).map((e) => {
    const ev = e as { id: string; event_type: string; label: string; created_at: string; severity?: 'info' | 'warning' | 'error'; metadata?: Record<string, unknown> | null; copropriete_id?: string | null };
    return { ...ev, coproprieteContext: null as null };
  });

  // Dédupliquer : un même event peut être remonté par les deux requêtes si user_id + user_email sont tous deux présents
  const seenEventIds = new Set<string>(enrichedUserEvents.map((e) => e.id));
  const deduplicatedReminderEvents = reminderEvents.filter((e) => !seenEventIds.has(e.id));

  const allEvents = [...enrichedUserEvents, ...deduplicatedReminderEvents, ...emailEvents].sort((a, b) => b.created_at.localeCompare(a.created_at));

  const currentLogCategory = logCategory === 'billing' || logCategory === 'account' || logCategory === 'admin' || logCategory === 'copro' || logCategory === 'email' || logCategory === 'reminders'
    ? logCategory
    : 'all';
  const currentLogLevel = logLevel === 'warning' || logLevel === 'error'
    ? logLevel
    : 'all';
  const filteredEvents = allEvents.filter((event) => {
    if (currentLogLevel !== 'all' && (event.severity ?? 'info') !== currentLogLevel) return false;
    if (currentLogCategory !== 'all') {
      const categoryEvents = EVENT_CATEGORY_MAP[currentLogCategory] as readonly string[];
      if (!categoryEvents.includes(event.event_type)) return false;
    }
    return true;
  });

  const EVENT_PAGE_SIZE = 10;
  const totalEventPages = Math.max(1, Math.ceil(filteredEvents.length / EVENT_PAGE_SIZE));
  const currentLogPage = Math.min(Math.max(1, Number(logPage) || 1), totalEventPages);
  const pagedEvents = filteredEvents.slice((currentLogPage - 1) * EVENT_PAGE_SIZE, currentLogPage * EVENT_PAGE_SIZE);

  const authMeta = (authUser.user_metadata ?? {}) as Record<string, unknown>;
  const authPhone = (typeof authUser.phone === 'string' && authUser.phone.trim())
    ? authUser.phone.trim()
    : (typeof authMeta.phone === 'string' && authMeta.phone.trim())
      ? authMeta.phone.trim()
      : (typeof authMeta.telephone === 'string' && authMeta.telephone.trim())
        ? authMeta.telephone.trim()
        : null;

  const phones = Array.from(new Set<string>([
    ...(authPhone ? [authPhone] : []),
    ...memberRows.map((m) => m.telephone?.trim()).filter((v): v is string => !!v),
  ]));

  const addresses = Array.from(new Set<string>(memberRows
    .map((m) => [m.adresse, m.complement_adresse, m.code_postal, m.ville].filter(Boolean).join(', ').trim())
    .filter((v) => v.length > 0)));
  const linked = splitLinkedCopros(
    syndicCopros.map((c) => ({ id: c.id })),
    memberRows.map((m) => ({ id: m.copropriete_id })),
  );
  const linkedCoproCount = linked.managed.length + linked.memberOnly.length;
  const otherRole = isMember ? (syndicCopros.length > 0 ? 'syndic' as const : null) : (linked.memberOnly.length > 0 ? 'membre' as const : null);
  const supportCount = (ticketsRes.data ?? []).length;
  const accountSignals = [
    isSuspended ? 'Compte suspendu par un administrateur' : null,
    syndicCopros.some((c) => c.plan === 'passe_du') ? 'Abonnement en impayé' : null,
    !authUser.email_confirmed_at ? 'E-mail non confirmé' : null,
    !lastActive ? 'Jamais connecté' : null,
    !hasLoadError && linkedCoproCount === 0 ? 'Aucune copropriété liée' : null,
    openTicketCount ? `${openTicketCount} ticket${openTicketCount > 1 ? 's' : ''} support ouvert${openTicketCount > 1 ? 's' : ''}` : null,
  ].filter((value): value is string => Boolean(value));
  const currentPageHref = buildAdminPath(`/admin/utilisateurs/${id}`, {
    from,
    logCategory: currentLogCategory !== 'all' ? currentLogCategory : undefined,
    logLevel: currentLogLevel !== 'all' ? currentLogLevel : undefined,
    logPage: currentLogPage > 1 ? String(currentLogPage) : undefined,
  });
  const countEventsForCategory = (category: keyof typeof EVENT_CATEGORY_MAP | 'all') => (
    category === 'all'
      ? allEvents.length
      : allEvents.filter((event) => (EVENT_CATEGORY_MAP[category] as readonly string[]).includes(event.event_type)).length
  );
  const countEventsForLevel = (level: 'all' | 'warning' | 'error') => (
    level === 'all'
      ? allEvents.length
      : allEvents.filter((event) => (event.severity ?? 'info') === level).length
  );

  return (
    <div className="space-y-6 pb-16">
      <div>
        <Link href={backHref} className="inline-flex items-center gap-1.5 text-xs text-gray-500 hover:text-gray-700 mb-3 transition-colors">
          <ArrowLeft size={13} />
          {from ? 'Retour au contexte précédent' : 'Retour aux utilisateurs'}
        </Link>
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-5">
          {hasLoadError && (
            <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
              Certaines données n’ont pas pu être chargées : cette fiche est incomplète. Rechargez la page avant toute action.
            </div>
          )}
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <div>
              <h1 className="text-xl font-bold text-gray-900 flex items-center gap-2">
                <User2 size={18} className="text-gray-500" />
                {fullName || authUser.email || 'Utilisateur'}
              </h1>
              <p className="text-sm text-gray-500 mt-1">{authUser.email ?? '—'}</p>
              <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
                <span className="inline-flex items-center rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-medium text-indigo-700">
                  {linkedCoproCount} copropriété{linkedCoproCount > 1 ? 's' : ''} liée{linkedCoproCount > 1 ? 's' : ''}
                </span>
                <span className="inline-flex items-center rounded-full border border-gray-200 bg-gray-50 px-2 py-0.5 font-medium text-gray-700">
                  {openTicketCount ?? '—'} ticket{(openTicketCount ?? 0) > 1 ? 's' : ''} ouvert{(openTicketCount ?? 0) > 1 ? 's' : ''}
                </span>
                <span className="inline-flex items-center rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 font-medium text-blue-700">
                  {allEvents.length} événements récents
                </span>
                {countEventsForLevel('warning') > 0 && (
                  <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 font-medium text-amber-700">
                    {countEventsForLevel('warning')} warning{countEventsForLevel('warning') > 1 ? 's' : ''}
                  </span>
                )}
                {countEventsForLevel('error') > 0 && (
                  <span className="inline-flex items-center rounded-full border border-red-200 bg-red-50 px-2 py-0.5 font-medium text-red-700">
                    {countEventsForLevel('error')} erreur{countEventsForLevel('error') > 1 ? 's' : ''}
                  </span>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <RoleBadge role={role} />
              {otherRole && !isAdmin && <RoleBadge role={otherRole} />}
              {pendingDeletion && (
                <span className="rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700">
                  Suppression prévue le {formatDateFR(pendingDeletion.scheduled_for)}
                </span>
              )}
            </div>
          </div>

          <div className="grid md:grid-cols-3 gap-3 mt-4 text-xs">
            <div className="bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">
              <p className="text-gray-500">Inscription</p>
              <p className="font-semibold text-gray-800 mt-0.5">{formatAdminDateTime(authUser.created_at)}</p>
            </div>
            <div className="bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">
              <p className="text-gray-500">Email confirmé</p>
              <p className="font-semibold text-gray-800 mt-0.5">{authUser.email_confirmed_at ? 'Oui' : 'Non'}</p>
            </div>
            <div className="bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">
              <p className="text-gray-500">Tickets ouverts</p>
              <p className="font-semibold text-gray-800 mt-0.5">{openTicketCount ?? '—'}</p>
            </div>
          </div>

          <div className="mt-4 grid lg:grid-cols-2 gap-3 text-xs">
            <div className="bg-white border border-gray-200 rounded-lg px-3 py-2">
              <p className="text-gray-500 mb-1">Données du compte</p>
              <div className="space-y-1.5 text-gray-700">
                <p><span className="text-gray-500">ID :</span> {authUser.id}</p>
                <p><span className="text-gray-500">Email :</span> {authUser.email ?? '—'}</p>
                <p><span className="text-gray-500">Téléphone :</span> {phones[0] ?? '—'}</p>
                <p><span className="text-gray-500">Dernière visite :</span> {lastActive ? formatAdminDateTime(lastActive) : 'Jamais connecté'}{lastActive && <span className="ml-1.5 text-xs text-gray-400">{lastSignal ? '(activité récente)' : '(dernière connexion)'}</span>}</p>
                <p><span className="text-gray-500">E-mails marketing :</span>{' '}
                  <AdminUserMarketingAction userId={id} userEmail={authUser.email ?? ''} unsubscribeMarketing={unsubscribeMarketing} />
                </p>
              </div>
            </div>

            <div className="bg-white border border-gray-200 rounded-lg px-3 py-2">
              <p className="text-gray-500 mb-1">Coordonnées connues (fiches liées)</p>
              <div className="space-y-1.5 text-gray-700">
                <p className="flex items-center gap-1.5"><Phone size={12} className="text-gray-400" /> {phones.join(' · ') || '—'}</p>
                {addresses.length === 0 ? (
                  <p className="flex items-center gap-1.5"><MapPin size={12} className="text-gray-400" /> —</p>
                ) : (
                  addresses.map((addr) => (
                    <p key={addr} className="flex items-start gap-1.5"><MapPin size={12} className="text-gray-400 mt-[2px] shrink-0" /><span>{addr}</span></p>
                  ))
                )}
              </div>
            </div>
          </div>

          <div className="mt-4 grid lg:grid-cols-[1.1fr_0.9fr] gap-3 text-xs">
            <div className={`rounded-lg border px-3 py-3 ${accountSignals.length > 0 ? 'border-amber-200 bg-amber-50' : 'border-emerald-200 bg-emerald-50'}`}>
              <p className={`mb-2 flex items-center gap-1.5 text-sm font-semibold ${accountSignals.length > 0 ? 'text-amber-800' : 'text-emerald-800'}`}>
                {accountSignals.length > 0 ? <AlertTriangle size={14} /> : <CheckCircle2 size={14} />}
                Signaux à surveiller
              </p>
              {accountSignals.length === 0 ? (
                <p className="text-emerald-700">Aucun signal bloquant détecté sur ce compte.</p>
              ) : (
                <ul className="space-y-1 text-amber-800">
                  {accountSignals.map((signal) => (
                    <li key={signal}>• {signal}</li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-3">
              <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-red-800">
                <ShieldAlert size={14} /> Actions sensibles
              </p>
              <div className="space-y-3">
                {/* Utilitaires */}
                <div>
                  <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-red-400/80">Utilitaires</p>
                  <div className="flex flex-wrap gap-1.5">
                    <AdminCopyId id={id} />
                    {!isAdmin && <AdminImpersonate email={authUser.email ?? ''} />}
                    {supportCount > 0 && (
                      <Link href={`/admin/support?q=${encodeURIComponent(authUser.email ?? '')}`} className="inline-flex items-center rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:border-red-300">
                        Voir le support
                      </Link>
                    )}
                  </div>
                </div>

                {/* Gestion du compte */}
                {(!isAdmin || !authUser.email_confirmed_at) && (
                  <div>
                    <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-red-400/80">Gestion du compte</p>
                    <div className="flex flex-wrap gap-1.5">
                      {(!authUser.email_confirmed_at || !isAdmin) && (
                        <AdminUserConfirmActions userId={id} userEmail={authUser.email ?? ''} isConfirmed={!!authUser.email_confirmed_at} />
                      )}
                      {!isAdmin && (
                        <AdminUserSuspendAction userId={id} userEmail={authUser.email ?? ''} isSuspended={isSuspended} hasSubscription={hasSubscription} />
                      )}
                    </div>
                  </div>
                )}

                {/* Rôle & modifications */}
                {user.id !== id && (
                  <div>
                    <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-red-400/80">Rôle &amp; modifications</p>
                    <AdminUserActionsDetail
                      userId={id}
                      userEmail={authUser.email ?? ''}
                      fullName={fullName ?? undefined}
                      isAdmin={isAdmin}
                      userRole={role}
                      contact={memberRows.find((row) => row.user_id === id) ?? null}
                      managedCopros={syndicCoprosRes.error
                        ? null
                        : syndicCopros.map((c) => ({ id: c.id, nom: c.nom, hasSubscription: !!c.stripe_subscription_id }))}
                    />
                  </div>
                )}
              </div>
              <p className="mt-2 text-red-700/80">
                Réserver ces actions aux vérifications manuelles ou à l’assistance directe d’un utilisateur.
              </p>
            </div>
          </div>
        </div>
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        <section className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-100 bg-gray-50 flex items-center gap-2">
            <Building2 size={14} className="text-gray-500" />
            <p className="text-sm font-semibold text-gray-800">Copropriétés liées</p>
          </div>

          <div className="divide-y divide-gray-100">
            {syndicCopros.length > 0 && memberRows.length > 0 && (
              <p className="px-4 py-2 text-xs font-semibold uppercase tracking-wide text-gray-500">Gérées comme syndic</p>
            )}
            {!isMember && syndicCopros.length === 0 && memberRows.length === 0 && (
              <p className="px-4 py-6 text-sm text-gray-400">{hasLoadError ? 'Copropriétés indisponibles.' : 'Aucune copropriété gérée.'}</p>
            )}
            {syndicCopros.map((c) => (
              <div key={c.id} className="px-4 py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <Link href={appendAdminFrom(`/admin/coproprietes/${c.id}`, currentPageHref)} className="text-sm font-medium text-gray-800 hover:text-indigo-700 hover:underline truncate">
                    {c.nom}
                  </Link>
                  <p className="text-xs text-gray-400">Créée le {formatAdminDateTime(c.created_at)}</p>
                </div>
                <PlanBadge plan={c.plan} planId={c.plan_id} />
              </div>
            ))}

            {isMember && memberRows.length === 0 && syndicCopros.length === 0 && (
              <p className="px-4 py-6 text-sm text-gray-400">{hasLoadError ? 'Copropriétés indisponibles.' : 'Aucune fiche copropriétaire liée.'}</p>
            )}
            {syndicCopros.length > 0 && memberRows.length > 0 && (
              <p className="px-4 py-2 text-xs font-semibold uppercase tracking-wide text-gray-500">Fiches copropriétaire</p>
            )}
            {memberRows.map((m) => {
              const copro = Array.isArray(m.coproprietes) ? m.coproprietes[0] : m.coproprietes;
              const displayName = m.raison_sociale || [m.prenom, m.nom].filter(Boolean).join(' ') || '—';
              const needsLink = !m.user_id || m.user_id !== id;
              return (
                <div key={m.id} className="px-4 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <Link
                      href={appendAdminFrom(`/admin/coproprietes/${copro?.id ?? m.copropriete_id}`, currentPageHref)}
                      className="text-sm font-medium text-gray-800 hover:text-indigo-700 hover:underline truncate"
                    >
                      {copro?.nom ?? 'Copropriété inconnue'}
                    </Link>
                    <p className="text-xs text-gray-400 truncate">{[m.prenom, m.nom].filter(Boolean).join(' ')} · {m.email}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {needsLink && (
                      <AdminLinkCoproprietaireUser
                        coproprietaireId={m.id}
                        userId={id}
                        displayName={displayName}
                        coproNom={copro?.nom ?? 'Copropriété inconnue'}
                      />
                    )}
                    <span className="text-xs font-semibold text-gray-700">{(m.solde ?? 0).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' })}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-100 bg-gray-50 flex items-center gap-2">
            <LifeBuoy size={14} className="text-gray-500" />
            <p className="text-sm font-semibold text-gray-800">Support (10 derniers)</p>
          </div>
          {(ticketsRes.data ?? []).length === 0 ? (
            <p className="px-4 py-6 text-sm text-gray-400">Aucun ticket.</p>
          ) : (
            <div className="divide-y divide-gray-100">
              {(ticketsRes.data ?? []).map((t) => {
                const ticket = t as { id: string; subject: string; status: string; updated_at: string };
                return (
                  <Link key={ticket.id} href={`/admin/support?ticket=${ticket.id}`} className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-gray-50">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-gray-800 truncate">{ticket.subject}</p>
                      <p className="text-xs text-gray-400">Maj {formatAdminDateTime(ticket.updated_at)}</p>
                    </div>
                    <span className="text-xs text-gray-600 capitalize">{ticket.status.replace('_', ' ')}</span>
                  </Link>
                );
              })}
            </div>
          )}
        </section>
      </div>

      <section className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-gray-100 bg-gray-50 space-y-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2">
              <Clock size={14} className="text-gray-500" />
              <p className="text-sm font-semibold text-gray-800">Journal utilisateur</p>
            </div>
            <p className="text-xs text-gray-400">{filteredEvents.length} résultat{filteredEvents.length > 1 ? 's' : ''} · 10 par page</p>
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap gap-1.5 text-xs">
              {([
                { key: 'all', label: 'Tout' },
                { key: 'account', label: 'Compte' },
                { key: 'billing', label: 'Facturation' },
                { key: 'reminders', label: 'Relances' },
                { key: 'copro', label: 'Copropriété' },
                { key: 'email', label: 'Emails' },
                { key: 'admin', label: 'Admin' },
              ] as const).map((item) => (
                <Link
                  key={item.key}
                  href={buildAdminPath(`/admin/utilisateurs/${id}`, {
                    from,
                    logCategory: item.key !== 'all' ? item.key : undefined,
                    logLevel: currentLogLevel !== 'all' ? currentLogLevel : undefined,
                    logPage: undefined,
                  })}
                  className={`rounded-full border px-2.5 py-1 font-medium ${currentLogCategory === item.key ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-gray-200 bg-white text-gray-600 hover:border-indigo-300'}`}
                >
                  {item.label} · {countEventsForCategory(item.key)}
                </Link>
              ))}
            </div>

            <div className="flex flex-wrap gap-1.5 text-xs">
              {([
                { key: 'all', label: 'Tous niveaux' },
                { key: 'warning', label: 'Warnings' },
                { key: 'error', label: 'Erreurs' },
              ] as const).map((item) => (
                <Link
                  key={item.key}
                  href={buildAdminPath(`/admin/utilisateurs/${id}`, {
                    from,
                    logCategory: currentLogCategory !== 'all' ? currentLogCategory : undefined,
                    logLevel: item.key !== 'all' ? item.key : undefined,
                    logPage: undefined,
                  })}
                  className={`rounded-full border px-2.5 py-1 font-medium ${currentLogLevel === item.key ? 'border-gray-800 bg-gray-800 text-white' : 'border-gray-200 bg-white text-gray-600 hover:border-gray-400'}`}
                >
                  {item.label} · {countEventsForLevel(item.key)}
                </Link>
              ))}
            </div>
          </div>
        </div>
        <AdminUserEventTimeline
          events={pagedEvents}
          currentPage={currentLogPage}
          totalPages={totalEventPages}
          totalItems={filteredEvents.length}
          basePath={`/admin/utilisateurs/${id}`}
          pageSize={EVENT_PAGE_SIZE}
          queryParams={{
            from,
            logCategory: currentLogCategory !== 'all' ? currentLogCategory : undefined,
            logLevel: currentLogLevel !== 'all' ? currentLogLevel : undefined,
          }}
          emptyMessage={allEvents.length === 0 ? 'Aucun événement.' : 'Aucun événement pour ces filtres.'}
        />
      </section>

      <div className="text-xs text-gray-400 flex items-center gap-1.5">
        <Mail size={12} />
        Email de référence: {authUser.email ?? '—'}
      </div>
    </div>
  );
}
