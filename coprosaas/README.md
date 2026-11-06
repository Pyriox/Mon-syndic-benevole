This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Analytics

Le contrat opérationnel GTM / GA4 est documenté dans [GTM_CONTRACT.md](./GTM_CONTRACT.md). Toute modification du conteneur doit respecter ce document pour éviter les doubles comptages et la réintroduction de pages internes.

## Support administrateur

Dans la fiche d'une copropriété, la section « Appels de fonds » permet de modifier le titre et l'échéance, et de modifier les postes et clés de répartition d'un brouillon. La répartition est recalculée lors de son émission. Les avis déjà envoyés, les documents archivés et les rappels déjà envoyés ne sont pas modifiés ou renvoyés automatiquement.

Un appel publié ou importé peut être annulé en conservant son historique ; pour un appel publié, les dettes impayées sont retirées des soldes. La suppression définitive retire l'appel et ses lignes mais conserve les écritures et les documents archivés. Elle est bloquée en présence de paiements enregistrés et dans certains cas d'historique financier nécessitant une vérification manuelle. Éviter les interventions simultanées du syndic pendant les opérations de support.

La fiche utilisateur permet de modifier les coordonnées des fiches copropriétaires explicitement liées au compte. Seuls les champs modifiés sont synchronisés sur toutes ces fiches ; sans fiche liée, les coordonnées postales et le téléphone ne sont pas disponibles. L'activation des actions sur les appels nécessite l'application de la migration `20261106_admin_appels_support.sql` sur Supabase.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
