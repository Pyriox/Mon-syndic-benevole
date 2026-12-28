/* eslint-disable react/no-unescaped-entities */

import type { Metadata } from "next";
import Link from "next/link";
import LandingNav from '@/app/LandingNav';

export const dynamic = 'force-static';
export const revalidate = 86400;

export const metadata: Metadata = {
  title: "Politique de Confidentialité",
  description:
    "Politique de confidentialité de Mon Syndic Bénévole — données collectées, finalités, droits RGPD et durées de conservation.",
  alternates: { canonical: 'https://www.mon-syndic-benevole.fr/politique-confidentialite' },
  robots: { index: false, follow: true },
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-10">
      <h2 className="text-lg font-semibold text-white mb-3 pb-2 border-b border-slate-700">{title}</h2>
      <div className="space-y-3 text-gray-400 text-sm leading-relaxed">{children}</div>
    </section>
  );
}

export default function PolitiqueConfidentialitePage() {
  const lastUpdate = new Date("2026-12-28").toLocaleDateString("fr-FR", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });

  return (
    <div className="min-h-screen bg-slate-950 text-gray-200">
      <LandingNav />
      <div className="h-16" aria-hidden="true" />

      {/* ── Contenu ── */}
      <main className="max-w-4xl mx-auto px-6 py-16">
        <h1 className="text-3xl font-bold text-white mb-2">Politique de Confidentialité</h1>
        <p className="text-gray-500 text-sm mb-12">Dernière mise à jour : {lastUpdate}</p>

        <Section title="1. Responsable du traitement">
          <p>
            Le responsable du traitement des données à caractère personnel est{" "}
            <strong className="text-white">Mon Syndic Bénévole</strong>, dont les coordonnées complètes
            figurent dans les{" "}
            <Link href="/mentions-legales" className="text-blue-400 hover:text-blue-300 transition-colors underline">
              Mentions légales
            </Link>
            .
          </p>
          <p>
            Pour toute question relative à la protection de vos données, vous pouvez nous contacter à :{" "}
            <a
              href="mailto:contact@mon-syndic-benevole.fr"
              className="text-blue-400 hover:text-blue-300 transition-colors"
            >
              contact@mon-syndic-benevole.fr
            </a>
          </p>
        </Section>

        <Section title="2. Données collectées">
          <p>Nous collectons les catégories de données suivantes :</p>
          <div className="overflow-x-auto mt-3">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="text-gray-300 border-b border-slate-700">
                  <th className="text-left py-2 pr-4 font-medium">Données</th>
                  <th className="text-left py-2 pr-4 font-medium">Source</th>
                  <th className="text-left py-2 font-medium">Finalité</th>
                </tr>
              </thead>
              <tbody className="text-gray-400">
                <tr className="border-b border-slate-800">
                  <td className="py-2 pr-4">Nom, prénom, email</td>
                  <td className="py-2 pr-4">Inscription</td>
                  <td className="py-2">Création et gestion du compte</td>
                </tr>
                <tr className="border-b border-slate-800">
                  <td className="py-2 pr-4">Données de copropriété (lots, charges, PV…)</td>
                  <td className="py-2 pr-4">Saisie utilisateur</td>
                  <td className="py-2">Fourniture du Service</td>
                </tr>
                <tr className="border-b border-slate-800">
                  <td className="py-2 pr-4">Données de paiement</td>
                  <td className="py-2 pr-4">Paiement (Stripe)</td>
                  <td className="py-2">Facturation et gestion des abonnements</td>
                </tr>
                <tr className="border-b border-slate-800">
                  <td className="py-2 pr-4">Données de navigation (pages visitées, actions)</td>
                  <td className="py-2 pr-4">Google Analytics 4</td>
                  <td className="py-2">Mesure d{"'"}audience (avec consentement)</td>
                </tr>
                <tr className="border-b border-slate-800">
                  <td className="py-2 pr-4">Données de conversion publicitaire (clics, actions post-clic)</td>
                  <td className="py-2 pr-4">Google Ads (via GTM)</td>
                  <td className="py-2">Mesure de l{"'"}efficacité des campagnes publicitaires (avec consentement)</td>
                </tr>
                <tr className="border-b border-slate-800">
                  <td className="py-2 pr-4">Journaux applicatifs (email, type d'événement, sessions d'utilisation, métadonnées techniques)</td>
                  <td className="py-2 pr-4">Application / base de données</td>
                  <td className="py-2">Sécurité, support, preuve d'actions et diagnostic</td>
                </tr>
                <tr className="border-b border-slate-800">
                  <td className="py-2 pr-4">Indicateurs de performance des pages (temps de chargement, type d'appareil, pays), sans cookie ni identifiant persistant</td>
                  <td className="py-2 pr-4">Vercel Speed Insights</td>
                  <td className="py-2">Mesure technique de la performance du site (intérêt légitime)</td>
                </tr>
                <tr className="border-b border-slate-800">
                  <td className="py-2 pr-4">Historique de délivrabilité email (statuts, erreurs, ouvertures, clics)</td>
                  <td className="py-2 pr-4">Resend / application</td>
                  <td className="py-2">Preuve d'envoi, suivi de remise et traitement des incidents email</td>
                </tr>
                <tr>
                  <td className="py-2 pr-4">Logs techniques (IP, navigateur, horodatage)</td>
                  <td className="py-2 pr-4">Infrastr. (Vercel / Supabase)</td>
                  <td className="py-2">Sécurité et débogage</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="mt-3">
            Nous ne collectons pas de données sensibles au sens de l{"'"}article 9 du RGPD (santé, opinions
            politiques, religion, etc.).
          </p>
        </Section>

        <Section title="3. Bases légales du traitement">
          <ul className="list-disc list-inside space-y-2 pl-2">
            <li>
              <strong className="text-gray-300">Exécution du contrat</strong> — traitement nécessaire à la
              fourniture du Service (compte, abonnement, fonctionnalités).
            </li>
            <li>
              <strong className="text-gray-300">Intérêt légitime</strong> — sécurité du Service, prévention
              des fraudes, amélioration des fonctionnalités et mesure technique de performance (Vercel Speed Insights).
            </li>
            <li>
              <strong className="text-gray-300">Consentement</strong> — cookies analytiques (Google Analytics 4)
              et cookies publicitaires (Google Ads) — révocable à tout moment via le bandeau cookies.
            </li>
            <li>
              <strong className="text-gray-300">Obligation légale</strong> — conservation des factures et
              données comptables (durée légale : 10 ans).
            </li>
          </ul>
        </Section>

        <Section title="4. Durées de conservation">
          <ul className="list-disc list-inside space-y-2 pl-2">
            <li>
              <strong className="text-gray-300">Données du compte actif :</strong> pendant toute la durée de
              l{"'"}abonnement.
            </li>
            <li>
              <strong className="text-gray-300">Après résiliation :</strong> 90 jours (espace en lecture seule,
              permettant une éventuelle réactivation ou l{"'"}export des données), puis suppression définitive,
              sauf obligation légale. Un e-mail d{"'"}avertissement est envoyé 30 jours avant la suppression.
            </li>
            <li>
              <strong className="text-gray-300">Copropriété sans syndic</strong> (compte du syndic supprimé) : les
              copropriétaires enregistrés sont prévenus par e-mail, puis à nouveau après 60 jours. Sans nouveau syndic,
              les données de la copropriété sont supprimées 90 jours après le premier message, et au plus tôt 30 jours
              après le rappel.
            </li>
            <li>
              <strong className="text-gray-300">Compte inactif sans abonnement :</strong> avertissement par e-mail
              après 120 jours, suppression après 180 jours d{"'"}inactivité. Les comptes dont l{"'"}adresse e-mail
              n{"'"}a jamais été confirmée sont supprimés après 14 jours.
            </li>
            <li>
              <strong className="text-gray-300">Suppression du compte à votre demande :</strong> depuis votre profil,
              le compte est désactivé immédiatement puis supprimé définitivement après 30 jours, délai pendant
              lequel vous pouvez le réactiver en vous reconnectant. Une suppression immédiate peut être demandée
              au support. À la suppression définitive, vos journaux d{"'"}activité, vos tickets de support et
              l{"'"}historique de vos e-mails sont effacés, à l{"'"}exception des e-mails à valeur probante (voir
              ci-dessous), des événements de facturation, conservés sous forme pseudonymisée, et, pour un compte
              administrateur, du journal d{"'"}audit de ses actions d{"'"}administration.
            </li>
            <li>
              <strong className="text-gray-300">Données de facturation :</strong> 10 ans à compter de la
              transaction (obligation comptable et fiscale).
            </li>
            <li>
              <strong className="text-gray-300">Journaux d{"'"}authentification et de sécurité, journaux d{"'"}activité, sessions d{"'"}utilisation, notifications :</strong> 12 mois.
            </li>
            <li>
              <strong className="text-gray-300">Journal d{"'"}audit des actions d{"'"}administration :</strong> 24 mois.
            </li>
            <li>
              <strong className="text-gray-300">Tickets de support :</strong> 24 mois après leur dernière mise à jour.
            </li>
            <li>
              <strong className="text-gray-300">Historique d{"'"}envoi d{"'"}e-mails :</strong> 5 ans pour les e-mails à
              valeur probante (convocations d{"'"}assemblée, procès-verbaux, appels de fonds et relances), 12 mois pour
              les autres e-mails.
            </li>
            <li>
              <strong className="text-gray-300">Données analytiques (GA4) :</strong> 14 mois maximum (paramètre
              par défaut Google Analytics), uniquement si vous avez donné votre consentement.
            </li>
            <li>
              <strong className="text-gray-300">Données de conversion publicitaire (Google Ads) :</strong> selon les paramètres de conservation du compte Google Ads (90 jours par défaut pour les conversions), uniquement si vous avez donné votre consentement.
            </li>
          </ul>
        </Section>

        <Section title="5. Destinataires des données">
          <p>
            Vos données ne sont ni vendues, ni louées, ni cédées à des tiers à des fins commerciales.
            Elles peuvent être partagées avec les sous-traitants suivants, dans la stricte limite de leurs
            missions :
          </p>
          <ul className="list-disc list-inside space-y-2 pl-2 mt-3">
            <li>
              <strong className="text-gray-300">Resend, Inc.</strong> — envoi transactionnel des emails et remontée des statuts techniques de délivrabilité.
            </li>
            <li>
              <strong className="text-gray-300">Supabase Inc.</strong> — hébergement de la base de données
              (région Frankfurt, UE).
            </li>
            <li>
              <strong className="text-gray-300">Vercel Inc.</strong> — hébergement de l{"'"}application (CDN
              mondial ; données de traitement routées via UE lorsque possible) et mesure technique de
              performance (Vercel Speed Insights, sans cookie).
            </li>
            <li>
              <strong className="text-gray-300">Stripe Inc.</strong> — traitement des paiements, certifié
              PCI-DSS niveau 1.
            </li>
            <li>
              <strong className="text-gray-300">Google LLC</strong> — mesure d{"'"}audience via Google Analytics
              4 et mesure des conversions publicitaires via Google Ads (avec votre consentement).
            </li>
          </ul>
        </Section>

        <Section title="6. Transferts hors Union Européenne">
          <p>
            Certains sous-traitants (Vercel, Stripe, Google) transfèrent des données vers les États-Unis.
            Ces transferts sont encadrés par les Clauses Contractuelles Types de la Commission européenne
            (décision d{"'"}exécution UE 2021/914) ou par les mécanismes équivalents reconnus par le RGPD.
          </p>
          <p>
            La base de données Supabase est hébergée en Europe (Frankfurt,{" "}
            <code className="text-sm bg-slate-800 px-1.5 py-0.5 rounded">eu-central-1</code>). Supabase Inc.
            étant une société américaine, tout accès depuis un pays tiers (support, maintenance) est encadré par
            les Clauses Contractuelles Types de la Commission européenne.
          </p>
        </Section>

        <Section title="7. Vos droits">
          <p>
            Conformément au RGPD et à la loi Informatique et Libertés, vous disposez des droits suivants :
          </p>
          <ul className="list-disc list-inside space-y-1.5 pl-2 mt-3">
            <li>
              <strong className="text-gray-300">Droit d{"'"}accès</strong> — obtenir une copie de vos données.
            </li>
            <li>
              <strong className="text-gray-300">Droit de rectification</strong> — corriger des données
              inexactes.
            </li>
            <li>
              <strong className="text-gray-300">Droit à l{"'"}effacement</strong> — («&nbsp;droit à l{"'"}oubli&nbsp;»)
              dans les cas prévus par le RGPD.
            </li>
            <li>
              <strong className="text-gray-300">Droit à la limitation</strong> — suspendre temporairement le
              traitement.
            </li>
            <li>
              <strong className="text-gray-300">Droit à la portabilité</strong> — recevoir vos données dans un
              format structuré.
            </li>
            <li>
              <strong className="text-gray-300">Droit d{"'"}opposition</strong> — s{"'"}opposer au traitement
              fondé sur l{"'"}intérêt légitime.
            </li>
            <li>
              <strong className="text-gray-300">Retrait du consentement</strong> — à tout moment pour les
              traitements fondés sur le consentement (cookies analytiques et cookies publicitaires).
            </li>
          </ul>
          <p className="mt-4">
            Pour exercer ces droits, contactez-nous à{" "}
            <a
              href="mailto:contact@mon-syndic-benevole.fr"
              className="text-blue-400 hover:text-blue-300 transition-colors"
            >
              contact@mon-syndic-benevole.fr
            </a>{" "}
            en joignant une pièce d{"'"}identité. Nous répondrons dans un délai d{"'"}un mois.
          </p>
          <p>
            Vous pouvez également introduire une réclamation auprès de la CNIL :{" "}
            <a
              href="https://www.cnil.fr"
              target="_blank"
              rel="noopener noreferrer"
              className="text-blue-400 hover:text-blue-300 transition-colors"
            >
              www.cnil.fr
            </a>
            .
          </p>
        </Section>

        <Section title="8. Sécurité">
          <p>
            Nous mettons en œuvre des mesures techniques et organisationnelles appropriées pour protéger
            vos données contre tout accès non autorisé, perte ou altération :
          </p>
          <ul className="list-disc list-inside space-y-1 pl-2 mt-3">
            <li>Chiffrement des communications (HTTPS/TLS) ;</li>
            <li>Authentification sécurisée (mots de passe hashés, session sécurisée via Supabase Auth) ;</li>
            <li>Contrôle d{"'"}accès par rôle (Row Level Security sur la base de données) ;</li>
            <li>Isolation des données entre utilisateurs.</li>
          </ul>
        </Section>

        <Section title="9. Cookies">
          <p>
            Nous utilisons des cookies et technologies similaires de trois catégories :
          </p>
          <ul className="list-disc list-inside space-y-1.5 pl-2 mt-3">
            <li>
              <strong className="text-gray-300">Cookies strictement nécessaires</strong> — authentification, sécurité,
              maintien de session, mémorisation de certaines préférences fonctionnelles. Ils ne peuvent pas être désactivés
              depuis le bandeau car le service ne fonctionnerait plus correctement.
            </li>
            <li>
              <strong className="text-gray-300">Mesure de performance Vercel Speed Insights</strong> — indicateurs
              techniques de chargement des pages, sans cookie ni identifiant persistant, sans fonctionnalité publicitaire.
            </li>
            <li>
              <strong className="text-gray-300">Cookies analytiques optionnels</strong> — Google Analytics 4, activés
              avec votre consentement explicite pour mesurer l&apos;audience du site.
            </li>
            <li>
              <strong className="text-gray-300">Cookies publicitaires optionnels</strong> — Google Ads, activés
              avec votre consentement explicite pour mesurer l&apos;efficacité des campagnes et attribuer les conversions.
            </li>
          </ul>
          <p>
            Les services Google (Google Tag Manager, Google Analytics, Google Ads) ne sont pas chargés et aucune requête
            n'est envoyée à Google tant que vous n'avez pas donné votre accord. Si vous refusez, aucune mesure
            d'audience Google n'est réalisée. Vous pouvez retirer ou modifier ce consentement à tout moment en cliquant sur
            «&nbsp;Gérer les cookies&nbsp;» dans le footer public ou sur «&nbsp;Cookies&nbsp;» dans l'espace connecté.
          </p>
          <p>
            Le bandeau mémorise votre choix pendant 13 mois maximum dans votre navigateur, puis le consentement vous est redemandé.
          </p>
        </Section>

        <Section title="10. Modifications de la politique">
          <p>
            Cette politique peut être mise à jour pour refléter des évolutions légales ou fonctionnelles.
            En cas de modification substantielle, vous serez informé par email ou notification dans
            l{"'"}application.
          </p>
        </Section>

        <section className="mt-12 pt-6 border-t border-slate-700 text-xs text-gray-500">
          <p>
            Contact DPO / données personnelles :{" "}
            <a
              href="mailto:contact@mon-syndic-benevole.fr"
              className="text-blue-400 hover:text-blue-300 transition-colors"
            >
              contact@mon-syndic-benevole.fr
            </a>
          </p>
          <p className="mt-2">
            <Link href="/mentions-legales" className="text-blue-400 hover:text-blue-300 transition-colors underline">
              Mentions légales
            </Link>
            {" — "}
            <Link href="/cgu" className="text-blue-400 hover:text-blue-300 transition-colors underline">
              CGU / CGV
            </Link>
          </p>
        </section>
      </main>
    </div>
  );
}
