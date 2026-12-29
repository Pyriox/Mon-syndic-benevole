// ============================================================
// Blog — métadonnées des articles
// ============================================================

// Auteur unique de tous les articles — affiché en byline et dans le JSON-LD
// pour l'E-E-A-T (qui a écrit le contenu et pourquoi lui faire confiance).
export const BLOG_AUTHOR = {
  name: 'Fabien',
  role: 'Fondateur de Mon Syndic Bénévole · syndic bénévole',
  bio: "Fabien a géré sa propre copropriété en tant que syndic bénévole avant de créer Mon Syndic Bénévole. Les guides du blog s'appuient sur cette expérience de terrain et sont recoupés avec les textes officiels (Légifrance, Service-Public.fr, ANIL, ANAH).",
};

export interface BlogPost {
  slug: string;
  title: string;
  metaTitle?: string; // balise <title> courte (≤70 car.) — n'affecte pas le h1
  description: string;
  publishedAt: string; // ISO date string
  updatedAt?: string;
  readingTime: number; // minutes
  category: string;
  keywords: string[];
  toc: { id: string; text: string }[];
  faqs?: { q: string; a: string }[];
}

const drafts: BlogPost[] = [
  {
    slug: 'gerer-copropriete-sans-syndic-professionnel',
    title: 'Gérer sa copropriété sans syndic professionnel : guide complet {annee}',
    metaTitle: 'Gérer sa copropriété sans syndic professionnel',
    description:
      'Est-ce légal de gérer sa copropriété sans syndic professionnel ? Oui — l’ANAH recensait 52 839 syndics bénévoles au 1er janvier 2024. Découvrez les obligations, les erreurs à éviter et les outils pour se lancer sereinement.',
    publishedAt: '2026-03-19',
    updatedAt: '2026-05-06',
    readingTime: 8,
    category: 'Guide pratique',
    keywords: [
      'syndic bénévole',
      'gestion copropriété sans syndic professionnel',
      'logiciel syndic bénévole',
      'obligations syndic bénévole',
      'avantages syndic bénévole vs syndic professionnel',
      'comment gérer une copropriété bénévole',
      'passer syndic professionnel à syndic bénévole',
    ],
    toc: [
      { id: 'ce-que-dit-la-loi', text: 'Ce que la loi dit — en 3 lignes' },
      { id: 'profils', text: 'Trois profils, trois organisations différentes' },
      { id: 'temps-reel', text: 'Combien de temps ça prend vraiment' },
      { id: 'economie', text: 'Ce que ça représente concrètement en économies' },
      { id: 'responsabilites', text: 'Les vraies responsabilités du syndic bénévole' },
      { id: 'cas-pratiques', text: '3 situations difficiles et comment les gérer' },
      { id: 'pourquoi-se-perdent', text: 'Pourquoi autant de syndics bénévoles abandonnent en cours de route' },
      { id: 'quand-professionnel', text: 'Les 4 cas où un syndic professionnel reste plus adapté' },
      { id: 'comment-passer', text: 'Comment passer d\'un syndic professionnel à un syndic bénévole en 5 étapes' },
      { id: 'questions-frequentes', text: 'Questions fréquentes' },
      { id: 'en-resume', text: 'En résumé' },
    ],
    faqs: [
      {
        q: "Un copropriétaire sans formation peut-il être syndic bénévole ?",
        a: "Oui. La loi du 10 juillet 1965 n'impose aucun diplôme, agrément ou formation spécifique pour devenir syndic bénévole. Il suffit d'être copropriétaire et d'être élu en assemblée générale à la majorité de l'article 25.",
      },
      {
        q: "Le syndic bénévole a-t-il les mêmes obligations légales qu'un syndic professionnel ?",
        a: "Oui. Le syndic bénévole est soumis aux mêmes obligations légales que tout syndic : convoquer l'AG, tenir les comptes, gérer le fonds de travaux, déclarer les sinistres dans les délais contractuels, archiver les documents.",
      },
      {
        q: "Combien coûte une gestion en syndic bénévole par rapport à un syndic professionnel ?",
        a: "Un syndic professionnel facture en moyenne 150 à 300 € par lot et par an. Une gestion bénévole avec un logiciel dédié revient à quelques dizaines d'euros par mois pour l'ensemble de la copropriété, quel que soit le nombre de lots.",
      },
      {
        q: "Comment passer d'un syndic professionnel à un syndic bénévole ?",
        a: "La transition nécessite un vote en AG à la majorité de l'article 25, la récupération auprès de l'ancien syndic de l'état de trésorerie et des références bancaires sous 15 jours puis de l'ensemble des archives sous un mois, l'ouverture d'un compte bancaire séparé au nom du syndicat, et la notification des prestataires du changement.",
      },
      {
        q: "Peut-on ne pas avoir de syndic dans une copropriété ?",
        a: "Non. La loi du 10 juillet 1965 impose l'existence d'un syndic dans toute copropriété, sans exception. Ce qui est libre, c'est la nature du syndic : professionnel ou bénévole. Gérer sans syndic professionnel signifie confier la gestion à un copropriétaire élu, pas supprimer toute organisation. Une copropriété sans aucun syndic est en situation irrégulière.",
      },
      {
        q: "Quelles sont les obligations légales d'une copropriété gérée en bénévole ?",
        a: "Les obligations sont identiques à celles d'une copropriété avec un syndic professionnel : AG annuelle avec 21 jours de préavis minimum, appels de fonds trimestriels, compte bancaire séparé au nom du syndicat, fonds de travaux ALUR sur compte rémunéré séparé (si plus de 10 lots), assurance multirisques immeuble, archivage des documents pendant 10 ans. Le bénévolat concerne la personne qui exerce — pas le niveau d'exigence légale.",
      },
      {
        q: "Peut-on rémunérer un syndic bénévole ?",
        a: "Oui. L'assemblée générale peut voter une rémunération forfaitaire ou des défraiements pour les dépenses engagées dans l'exercice du mandat. Il n'existe aucune obligation de travailler gratuitement.",
      },
      {
        q: "Et si personne ne veut endosser le rôle de syndic bénévole ?",
        a: "En l'absence de syndic, tout copropriétaire peut saisir le tribunal judiciaire pour faire désigner un administrateur provisoire — en général un professionnel dont les honoraires sont à la charge de la copropriété. Mieux vaut anticiper la passation de mandat avant d'en arriver là.",
      },
      {
        q: "Le syndic bénévole peut-il gérer les impayés de charges ?",
        a: "Oui. Il dispose des mêmes recours légaux qu'un professionnel : mise en demeure par lettre recommandée, injonction de payer auprès du tribunal judiciaire, inscription d'hypothèque légale sur le lot du débiteur. La procédure est identique — seule l'organisation interne diffère.",
      },
    ],
  },
  {
    slug: 'appel-de-fonds-copropriete-calcul-repartition',
    title: 'Appel de fonds copropriété : calcul, répartition et erreurs à éviter ({annee})',
    metaTitle: 'Appel de fonds copropriété {annee} : calcul, modèle, répartition',
    description:
      'Appel de fonds copropriété : définition, calcul par tantièmes, modèle d\'avis de paiement, régularisation et impayés. Guide complet {annee} pour syndics bénévoles.',
    publishedAt: '2026-03-19',
    updatedAt: '2026-05-06',
    readingTime: 9,
    category: 'Guide pratique – Finances',
    keywords: [
      'appel de fonds copropriété',
      'calcul appel de fonds copropriété',
      'modèle appel de fonds copropriété',
      'appel de fonds exemple',
      'répartition charges copropriété tantièmes',
      'tantièmes millièmes copropriété',
      'budget prévisionnel copropriété',
      'impayés charges copropriété procédure',
      'appel de fonds trimestriel',
      'charges générales spéciales copropriété',
    ],
    toc: [
      { id: 'definition', text: 'Qu\'est-ce qu\'un appel de fonds, exactement ?' },
      { id: 'tantiemes', text: 'La base de tout : les tantièmes' },
      { id: 'types-charges', text: 'Les deux types de charges et leur répartition' },
      { id: 'calcul-trimestriel', text: 'Comment calculer un appel de fonds trimestriel : la méthode pas à pas' },
      { id: 'template-avis', text: 'Modèle d\'appel de fonds (avis de paiement) : exemple et mentions obligatoires' },
      { id: 'appel-exceptionnel', text: 'L\'appel de fonds exceptionnel : même logique, calendrier différent' },
      { id: 'impayes', text: 'Ce qui se passe quand un copropriétaire ne paie pas' },
      { id: 'regularisation', text: 'La régularisation annuelle : l\'étape que tout le monde redoute' },
      { id: 'manuel-vs-outil', text: 'Ce que ça représente de faire ça manuellement' },
      { id: 'fonds-travaux-alur', text: 'Appel de fonds et fonds de travaux ALUR : ne pas confondre' },
      { id: 'questions-frequentes', text: 'Questions fréquentes' },
      { id: 'ce-quil-faut-retenir', text: 'Ce qu\'il faut retenir' },
    ],
    faqs: [
      {
        q: "À quelle fréquence émettre les appels de fonds en copropriété ?",
        a: "Les appels de fonds de budget prévisionnel sont émis chaque trimestre, en début de trimestre (1er janvier, 1er avril, 1er juillet, 1er octobre). Les appels exceptionnels pour travaux suivent le calendrier voté en AG.",
      },
      {
        q: "Comment calculer la part d'un copropriétaire dans un appel de fonds ?",
        a: "La quote-part se calcule en multipliant le montant total de l'appel par les tantièmes du lot, divisés par le total des tantièmes de la copropriété. Exemple : 120 tantièmes sur 1 000, appel trimestriel de 3 600 € → 432 € pour ce lot.",
      },
      {
        q: "Que faire si un copropriétaire ne paie pas ses charges ?",
        a: "La procédure est progressive : mise en demeure, puis injonction de payer auprès du tribunal judiciaire. Le syndicat bénéficie d'une hypothèque légale sur le lot du débiteur. Une relance proactive dès le premier retard évite généralement d'en arriver là.",
      },
      {
        q: "Quelle est la différence entre appel de fonds et fonds de travaux ALUR ?",
        a: "L'appel de fonds couvre les charges courantes et les travaux votés. Le fonds de travaux ALUR est une cotisation annuelle obligatoire (5 % du budget minimum) placée sur un compte séparé pour anticiper les gros travaux futurs.",
      },
      {
        q: "Quelle est la différence entre un appel de fonds et un appel de provisions ?",
        a: "Aucune différence de fond : ce sont deux noms pour la même chose. La loi du 10 juillet 1965 (art. 14-1) parle de \u00ab provisions \u00bb pour désigner les sommes dues au titre du budget prévisionnel, tandis que \u00ab appel de fonds \u00bb est le terme courant utilisé par les syndics et les copropriétaires pour désigner la demande de paiement de ces provisions. Un avis de paiement peut donc indifféremment porter l'un ou l'autre intitulé.",
      },
      {
        q: "Un appel de fonds est-il une facture ?",
        a: "Non. Une facture correspond à une prestation déjà rendue, avec un montant définitif. L'appel de fonds est une provision — une avance sur des dépenses à venir dont le montant réel ne sera connu qu'à la clôture de l'exercice. C'est pour cela qu'une régularisation (complément à payer ou trop-perçu à rembourser) intervient chaque année après approbation des comptes en AG.",
      },
      {
        q: "Les tantièmes peuvent-ils changer au cours de la vie d'une copropriété ?",
        a: "Rarement. Une modification des tantièmes nécessite un vote à l'unanimité des copropriétaires en assemblée générale, puis une modification du règlement de copropriété enregistrée chez le notaire. En pratique, les tantièmes restent stables toute la vie d'une copropriété sauf réunion ou division de lots.",
      },
      {
        q: "Que se passe-t-il si l'AG n'a pas encore voté le budget avant l'échéance de l'appel ?",
        a: "Le syndic peut appeler des provisions égales au quart du dernier budget approuvé (article 14-2 de la loi de 1965), dans l'attente de la tenue de l'AG. Cette disposition légale évite une rupture de trésorerie sans nécessiter de nouveau vote.",
      },
    ],
  },
  {
    slug: 'fonds-de-travaux-alur-obligations-montant-gestion',
    title: 'Fonds de travaux ALUR : obligations, montant et gestion pratique ({annee})',
    metaTitle: 'Fonds de travaux loi ALUR : obligations, montant, gestion',
    description:
      'Fonds de travaux loi ALUR, obligatoire pour toutes les copropriétés depuis 2025 : montant minimum, déblocage, intérêts, vente d’un lot. Guide complet pour syndics bénévoles.',
    publishedAt: '2026-03-19',
    updatedAt: '2026-05-06',
    readingTime: 8,
    category: 'Guide pratique – Finances & Réglementation',
    keywords: [
      'fonds de travaux ALUR',
      'fonds travaux loi ALUR',
      'loi ALUR copropriété travaux',
      'fonds travaux ALUR obligatoire',
      'déblocage fonds travaux ALUR',
      'intérêts fonds travaux ALUR',
      'montant maximum fonds travaux ALUR',
      'fonds travaux ALUR en cas de vente',
      'cotisation fonds travaux',
      'compte séparé fonds travaux',
    ],
    toc: [
      { id: 'contexte-loi-alur', text: 'Pourquoi ce fonds existe : le contexte de la loi ALUR' },
      { id: 'qui-est-concerne', text: 'Qui est concerné ?' },
      { id: 'montant-minimum', text: 'Le montant minimum : ce que dit la loi' },
      { id: 'planification', text: 'Comment calculer un plan de dotation réaliste' },
      { id: 'vote-ag', text: 'Le vote en AG : quelle majorité ?' },
      { id: 'compte-separe', text: 'Un compte bancaire séparé : l\'obligation méconnue' },
      { id: 'utilisation', text: 'Déblocage et utilisation : à quoi peuvent servir ces fonds ?' },
      { id: 'vente-lot', text: 'Ce qui se passe lors de la vente d\'un lot' },
      { id: 'risques', text: 'Les risques en cas de non-respect' },
      { id: 'notre-outil', text: 'Gérer le fonds de travaux sans erreur : ce que l\'outil automatise' },
      { id: 'dtg', text: 'Fonds de travaux et plan pluriannuel de travaux (PPT)' },
      { id: 'questions-frequentes', text: 'Questions fréquentes' },
      { id: 'ce-quil-faut-retenir', text: 'Ce qu\'il faut retenir' },
    ],
    faqs: [
      {
        q: "Le fonds de travaux ALUR est-il obligatoire pour toutes les copropriétés ?",
        a: "Oui, depuis le 1er janvier 2025 (loi Habitat dégradé du 9 avril 2024), le fonds de travaux est obligatoire pour toutes les copropriétés soumises à la loi du 10 juillet 1965, quelle que soit leur taille. La dérogation dont bénéficiaient les copropriétés de 10 lots et moins a été supprimée.",
      },
      {
        q: "Quel est le montant minimum du fonds de travaux obligatoire ?",
        a: "Le minimum légal est de 5 % du montant du budget prévisionnel des charges courantes voté en AG. Lorsqu'un plan pluriannuel de travaux (PPT) a été adopté, un second seuil s'ajoute : 2,5 % du montant des travaux prévus par ce plan, le plus élevé des deux montants s'appliquant. L'AG peut voter un montant supérieur selon les besoins de l'immeuble.",
      },
      {
        q: "Les sommes versées au fonds de travaux sont-elles remboursables lors d'une vente ?",
        a: "Non. Lors de la vente d'un lot, les sommes versées au fonds de travaux restent acquises à la copropriété. Elles ne sont pas remboursables au vendeur.",
      },
      {
        q: "Sur quel compte bancaire doit être placé le fonds de travaux ?",
        a: "Le fonds de travaux doit obligatoirement être placé sur un compte bancaire séparé du compte courant de la copropriété, au nom du syndicat des copropriétaires.",
      },
      {
        q: "Le montant du fonds de travaux peut-il être augmenté en cours d'exercice ?",
        a: "Non sans nouveau vote. Si des travaux importants sont projetés, c'est à l'AG de voter un montant supérieur au plancher légal. Il est possible de convoquer une AG extraordinaire pour cela.",
      },
      {
        q: "Que se passe-t-il si le fonds est insuffisant pour financer les travaux votés ?",
        a: "L'écart est couvert par un appel exceptionnel complémentaire, voté en AG. Le fonds de travaux existant vient en déduction du total à appeler.",
      },
      {
        q: "Un copropriétaire peut-il refuser de payer la cotisation fonds de travaux ?",
        a: "Non. Une fois voté en AG, ce montant est exigible de tous selon leurs tantièmes. Les procédures de recouvrement sont identiques à celles utilisées pour les charges impayées ordinaires.",
      },
      {
        q: "Que se passe-t-il si l'AG ne vote pas le montant du fonds de travaux ?",
        a: "La copropriété est en infraction légale. Tout copropriétaire peut saisir le tribunal judiciaire pour faire constater l'irrégularité et contraindre la tenue d'une nouvelle AG avec cette résolution à l'ordre du jour.",
      },
      {
        q: "Comment débloquer les fonds du compte séparé pour payer des travaux ?",
        a: "Une fois les travaux votés en AG et le devis signé, le syndic vire le montant nécessaire depuis le compte du fonds de travaux (Livret A du syndicat) vers le compte courant de la copropriété, sur présentation des factures ou situations de travaux. Aucune démarche administrative particulière n'est requise — c'est une opération bancaire décidée par l'AG et exécutée par le syndic, à tracer dans la comptabilité.",
      },
      {
        q: "À qui appartiennent les intérêts produits par le fonds de travaux ALUR ?",
        a: "Les intérêts générés par le compte séparé (généralement un Livret A ouvert au nom du syndicat) reviennent à la copropriété et viennent grossir le fonds — ils ne sont pas reversés individuellement aux copropriétaires. Ils s'ajoutent à la réserve disponible pour les travaux futurs.",
      },
      {
        q: "Existe-t-il un montant maximum pour le fonds de travaux ALUR ?",
        a: "Non. La loi fixe uniquement un plancher (5 % du budget prévisionnel, ou 2,5 % du montant des travaux si un PPT a été adopté), pas de plafond. L'AG peut voter un montant supérieur aussi élevé que nécessaire pour couvrir les travaux à venir — c'est même recommandé pour les immeubles anciens ou avec des équipements en fin de vie.",
      },
    ],
  },
  // ── Nouveaux articles ────────────────────────────────────────────────────────
  {
    slug: 'comment-devenir-syndic-benevole',
    title: 'Comment devenir syndic bénévole ? Guide complet : élection, démarches, obligations',
    metaTitle: 'Comment devenir syndic bénévole ? Guide {annee}',
    description:
      'Élu syndic bénévole ? Voici quoi faire : archives en 15 jours, compte bancaire du syndicat, prestataires notifiés. Checklist + modèles LRAR inclus.',
    // 147 chars
    publishedAt: '2026-03-21',
    updatedAt: '2026-05-06',
    readingTime: 10,
    category: 'Guide pratique – Devenir syndic',
    keywords: [
      'comment devenir syndic bénévole',
      'syndic bénévole',
      'élection syndic bénévole',
      'devenir syndic copropriété',
      'démarches syndic bénévole',
      'syndic non professionnel',
    ],
    toc: [
      { id: 'conditions-legales', text: 'Qui peut devenir syndic bénévole ?' },
      { id: 'election-ag', text: 'L\'élection en AG : comment ça se passe ?' },
      { id: 'remplacer-syndic-professionnel', text: 'Remplacer un syndic professionnel par un syndic bénévole' },
      { id: '48h', text: 'J+1 : les premières actions dans les 48h' },
      { id: '30-premiers-jours', text: 'Les 30 premiers jours : 5 démarches indispensables' },
      { id: 'premier-trimestre', text: 'Le premier trimestre : ce qui vous attend concrètement' },
      { id: 'obligations-recurrentes', text: 'Les obligations récurrentes une fois en poste' },
      { id: 'premieres-questions-copros', text: 'Les 5 premières questions des copropriétaires' },
      { id: 'erreurs-debut', text: 'Les 4 erreurs classiques qui coûtent des heures (ou pire, des procès)' },
      { id: 'questions-frequentes', text: 'Questions fréquentes' },
      { id: 'en-resume', text: 'En résumé' },
    ],
    faqs: [
      {
        q: "Faut-il un diplôme ou une formation pour devenir syndic bénévole ?",
        a: "Non. Aucun diplôme, agrément ou formation n'est requis. Il suffit d'être copropriétaire de l'immeuble et d'être élu en assemblée générale à la majorité de l'article 25.",
      },
      {
        q: "Quelles sont les premières démarches après l'élection comme syndic bénévole ?",
        a: "Dans les 30 premiers jours : récupérer auprès de l'ancien syndic l'état de trésorerie et les références bancaires (sous 15 jours), puis l'ensemble des archives (sous un mois), ouvrir un compte bancaire au nom du syndicat des copropriétaires, notifier les prestataires, constituer le registre des copropriétaires, et identifier les contrats en cours.",
      },
      {
        q: "Le syndic bénévole peut-il être rémunéré ?",
        a: "Oui, si l'assemblée générale vote une rémunération. La loi ne l'interdit pas. En pratique, beaucoup de syndics bénévoles exercent sans rémunération ou avec une compensation forfaitaire modeste.",
      },
      {
        q: "Combien de temps prend la gestion d'une copropriété en syndic bénévole ?",
        a: "Pour un immeuble de 5 à 20 lots, comptez entre 2 et 5 heures par mois en gestion courante, plus 4 à 8 heures pour la préparation de l'AG annuelle. Un logiciel dédié réduit significativement ce temps.",
      },
      {
        q: "Comment remplacer un syndic professionnel par un syndic bénévole ?",
        a: "La résolution doit figurer à l'ordre du jour de l'AG avec une candidature formalisée à l'avance. L'élection se fait à la majorité de l'article 25. La prise d'effet coïncide avec la fin du contrat du syndic professionnel — respectez le préavis contractuel (généralement 3 mois avant l'AG). Une fois élu, l'ancien syndic doit transmettre l'état de trésorerie et les références bancaires sous 15 jours, puis l'ensemble des archives sous un mois.",
      },
      {
        q: "Quelle est la durée d'un mandat de syndic bénévole ?",
        a: "La durée est fixée par l'assemblée générale, dans la limite de 3 ans maximum (art. 28 du décret du 17 mars 1967). La plupart des AG votent des mandats de 1 ou 2 ans. Le mandat est renouvelable indéfiniment, à condition d'être réélu à chaque fois.",
      },
      {
        q: "Le syndic bénévole est-il responsable en cas de sinistre ?",
        a: "Le syndic bénévole engage sa responsabilité civile s'il commet une faute dans l'exercice de ses fonctions — par exemple, ne pas déclarer un sinistre dans les délais ou laisser l'assurance MRI expirer. Il n'est pas personnellement responsable des dégâts si l'assurance multirisques immeuble est valide et correctement maintenue. Vérifiez que votre assurance habitation couvre la responsabilité civile du mandataire.",
      },
    ],
  },
  {
    slug: 'obligations-syndic-benevole',
    title: 'Obligations du syndic bénévole : liste complète, délais légaux et sanctions ({annee})',
    metaTitle: 'Obligations du syndic bénévole : guide {annee}',
    description:
      'Syndic bénévole : 11 échéances légales, 5 fautes qui engagent votre responsabilité, modèles convocation/PV/mise en demeure. Checklist {annee} incluse.',
    publishedAt: '2026-03-21',
    updatedAt: '2026-04-15',
    readingTime: 9,
    category: 'Guide pratique – Obligations légales',
    keywords: [
      'obligations syndic bénévole',
      'responsabilités syndic bénévole',
      'obligations légales copropriété',
      'checklist syndic bénévole',
      'loi copropriété syndic',
      'mandat syndic obligations',
    ],
    toc: [
      { id: 'cadre-legal', text: 'D\'où viennent ces obligations ? Le cadre légal' },
      { id: 'calendrier-annuel', text: 'Le calendrier complet des obligations annuelles' },
      { id: 'convocation-ag', text: 'Modèle de convocation d’AG conforme' },
      { id: 'pv-ag', text: 'Modèle de procès-verbal d’AG' },
      { id: 'mise-en-demeure', text: 'Modèle de mise en demeure pour charges impayées' },
      { id: 'erreurs-a-eviter', text: '5 erreurs qui finissent en contentieux' },
      { id: 'checklist', text: 'Checklist des obligations par période' },
      { id: 'questions-frequentes', text: 'Questions fréquentes' },
      { id: 'en-resume', text: 'En résumé' },
    ],
    faqs: [
      {
        q: "Quelles sont les principales obligations légales du syndic bénévole ?",
        a: "Le syndic bénévole doit : convoquer l'AG annuelle avec 21 jours de préavis, tenir les comptes, émettre les appels de fonds trimestriels, gérer le fonds de travaux ALUR, maintenir l'assurance multirisques immeuble, et archiver les documents pendant 10 ans.",
      },
      {
        q: "Le syndic bénévole est-il obligé d'ouvrir un compte bancaire séparé ?",
        a: "Oui. La loi du 10 juillet 1965 (article 18-2) impose que le compte soit ouvert au nom du syndicat des copropriétaires, distinct des comptes personnels du syndic. Un second compte séparé est requis pour le fonds de travaux.",
      },
      {
        q: "Quelle est la responsabilité du syndic bénévole en cas de faute ?",
        a: "Le syndic bénévole engage sa responsabilité civile comme tout mandataire. En cas de faute (AG non convoquée dans les délais, absence d'assurance, comptabilité irrégulière), il peut être mis en cause par les copropriétaires lésés.",
      },
      {
        q: "Combien de temps faut-il conserver les documents de copropriété ?",
        a: "Les documents doivent être conservés pendant au moins 10 ans : procès-verbaux d'AG, contrats, factures, correspondances importantes.",
      },
      {
        q: "Quelles sanctions encourt le syndic bénévole en cas de manquement ?",
        a: "Les sanctions varient selon la gravité : contestation des résolutions d'AG dans les 2 mois suivant la notification du PV, action en responsabilité civile devant le tribunal judiciaire si la faute cause un préjudice, et dans les cas les plus graves, désignation d'un administrateur provisoire par le président du TJ.",
      },
      {
        q: "Le syndic bénévole est-il obligé de tenir une comptabilité ?",
        a: "Oui. Le décret 2005-240 impose une comptabilité d'engagement pour toutes les copropriétés de plus de 10 lots. Pour les copropriétés de 10 lots ou moins, une comptabilité de caisse est tolérée. Dans tous les cas, des annexes comptables doivent être présentées en AG et les comptes (courant + fonds de travaux) doivent rester séparés.",
      },
      {
        q: "Qu'est-ce que l'état daté et qui doit le fournir ?",
        a: "L'état daté est un document établi par le syndic lors de la vente d'un lot : il récapitule les charges dues par le vendeur et les appels votés à venir. Le syndic dispose de 15 jours pour le fournir au notaire. Tout retard peut bloquer la signature de l'acte.",
      },
    ],
  },
  {
    slug: 'logiciel-syndic-benevole',
    title: 'Comparatif logiciel syndic bénévole ({annee}) : comment bien choisir',
    metaTitle: 'Comparatif logiciel syndic bénévole {annee} : prix et fonctions',
    description:
      'Comment choisir son logiciel de syndic bénévole ? Comparatif des fonctions indispensables, des prix (à partir de 360 €/an) et guide de migration depuis Excel.',
    publishedAt: '2026-03-21',
    updatedAt: '2026-05-06',
    readingTime: 9,
    category: 'Guide pratique – Outils & Logiciels',
    keywords: [
      'comparatif logiciel syndic bénévole',
      'comment choisir logiciel syndic bénévole',
      'logiciel gestion copropriété',
      'outil syndic bénévole',
      'application copropriété',
      'excel vs logiciel copropriété',
    ],
    toc: [
      { id: 'excel-vs-logiciel', text: 'La comparaison honnête : Excel, logiciel dédié, syndic pro' },
      { id: 'pourquoi-excel-ne-suffit-pas', text: 'Pourquoi Excel ne suffit plus après un an' },
      { id: 'fonctionnalites-indispensables', text: 'Les 6 fonctionnalités vraiment indispensables' },
      { id: 'migration-excel', text: 'Comment migrer depuis Excel en 30 minutes' },
      { id: 'couts', text: 'Le vrai coût : Excel, logiciel dédié, syndic pro' },
      { id: 'criteres-de-choix', text: 'Les critères de choix décisifs' },
      { id: 'questions-frequentes', text: 'Questions fréquentes' },
      { id: 'logiciel-gratuit', text: 'Existe-t-il un logiciel syndic bénévole gratuit ?' },
      { id: 'en-resume', text: 'En résumé' },
    ],
    faqs: [
      {
        q: "Quel logiciel choisir pour gérer une copropriété en syndic bénévole ?",
        a: "Un bon logiciel de syndic bénévole doit couvrir : la gestion des lots et tantièmes, la génération automatique des appels de fonds, le suivi des paiements, la comptabilité (compte courant + fonds de travaux séparé), la gestion des AG et l'accès des copropriétaires à leurs documents.",
      },
      {
        q: "À partir de combien de lots est-il utile d'utiliser un logiciel de gestion de copropriété ?",
        a: "Dès le deuxième lot. Même une petite copropriété de 3 ou 4 lots a besoin d'un suivi rigoureux des appels de fonds, des paiements et des AG. Le temps gagné justifie le coût dès la première année.",
      },
      {
        q: "Combien coûte un logiciel de gestion pour syndic bénévole ?",
        a: "Mon Syndic Bénévole coûte à partir de 30 € par mois (360 €/an) pour les copropriétés jusqu'à 10 lots, et jusqu'à 80 € par mois (960 €/an) en lots illimités. C'est à comparer à 1 500–5 000 € par an pour un syndic professionnel sur un immeuble de 10 à 20 lots.",
      },
      {
        q: "Un logiciel de syndic bénévole est-il conforme aux obligations légales ?",
        a: "Mon Syndic Bénévole intègre la gestion du fonds de travaux ALUR sur compte séparé, la comptabilité en parties doubles pour les copropriétés de plus de 10 lots, et les modèles de documents conformes aux obligations légales.",
      },
      {
        q: "Existe-t-il un logiciel gratuit pour syndic bénévole ?",
        a: "Excel est gratuit mais ne produit aucun document légal conforme, ne gère pas le fonds de travaux ALUR sur compte séparé, et ne trace pas les relances. Pour les petites copropriétés, c'est tenable la première année. Au-delà, le coût réel c'est votre temps (6–10 h/mois) et le risque légal. Mon Syndic Bénévole propose un essai gratuit de 14 jours sans engagement.",
      },
      {
        q: "Quelle est la différence entre un logiciel syndic bénévole et un logiciel de syndic professionnel ?",
        a: "Un logiciel pour syndic bénévole est conçu pour être utilisé directement par le copropriétaire élu, sans formation technique. Il automatise les calculs, génère les documents légaux et alerte sur les échéances. Un logiciel de syndic professionnel est plus complexe, plus cher (1 000 à 5 000 €/mois) et surdimensionné pour une copropriété de 5 à 50 lots.",
      },
      {
        q: "Peut-on essayer un logiciel de gestion de copropriété avant d'acheter ?",
        a: "Oui. Mon Syndic Bénévole propose un essai gratuit de 14 jours donnant accès à toutes les fonctionnalités. Aucun engagement ni paiement requis pour démarrer.",
      },
      {
        q: "Le logiciel syndic bénévole fonctionne-t-il sur mobile ?",
        a: "Oui. Mon Syndic Bénévole est accessible depuis un navigateur mobile pour les consultations rapides — vérifier un solde, voir l'historique d'un paiement, consulter une convocation. Les fonctions de saisie complexes restent plus confortables sur ordinateur.",
      },
    ],
  },
  {
    slug: 'migrer-vers-mon-syndic-benevole',
    title: 'Migrer vers Mon Syndic Bénévole : guide complet en 7 étapes',
    metaTitle: 'Migrer vers Mon Syndic Bénévole en 7 étapes',
    description:
      'Migrez vers Mon Syndic Bénévole en une demi-journée : lots, tantièmes, soldes de départ, fonds de travaux, premier appel de fonds — guide complet en 7 étapes.',
    // 155 chars
    publishedAt: '2026-03-28',
    updatedAt: '2026-05-06',
    readingTime: 10,
    category: 'Guide pratique – Migration & Prise en main',
    keywords: [
      'migrer logiciel syndic bénévole',
      'reprendre gestion copropriété',
      'passer syndic professionnel bénévole logiciel',
      'migration données copropriété',
      'démarrer syndic bénévole logiciel',
      'importer copropriété logiciel gestion',
    ],
    toc: [
      { id: 'avant-de-commencer', text: 'Ce que vous devez rassembler avant de commencer' },
      { id: 'etape-1', text: 'Étape 1 — Créer la copropriété' },
      { id: 'etape-2', text: 'Étape 2 — Saisir les lots et les tantièmes' },
      { id: 'etape-3', text: 'Étape 3 — Inviter les copropriétaires' },
      { id: 'etape-4', text: 'Étape 4 — Reprendre le solde comptable de départ' },
      { id: 'etape-5', text: 'Étape 5 — Créer le premier appel de fonds' },
      { id: 'etape-6', text: 'Étape 6 — Importer les documents clés' },
      { id: 'etape-7', text: 'Étape 7 — Vérification avant le premier envoi' },
      { id: 'ce-que-vous-gagnez', text: 'Ce que vous gagnez concrètement le premier mois' },
      { id: 'questions-frequentes', text: 'Questions fréquentes' },
      { id: 'en-resume', text: 'En résumé' },
    ],
    faqs: [
      {
        q: 'Combien de temps faut-il pour migrer depuis un syndic professionnel ?',
        a: "Pour une copropriété de 10 à 20 lots, comptez environ 2 heures si vous avez tous vos documents en main. La majorité du temps est consacrée à la saisie des tantièmes et des données copropriétaires.",
      },
      {
        q: "Faut-il ressaisir tout l'historique comptable des années précédentes ?",
        a: "Non. Seul le solde de départ à la date de migration est nécessaire. L'historique des exercices précédents peut rester dans vos archives — il n'impacte pas la gestion courante sur Mon Syndic Bénévole.",
      },
      {
        q: "Peut-on migrer en cours d'année, sans attendre le 1er janvier ?",
        a: "Oui. La migration est indépendante du calendrier de l'exercice. Si vous démarrez en cours de trimestre, renseignez le solde à la date exacte de migration. L'exercice en cours se poursuit normalement depuis cette date.",
      },
      {
        q: "Les données sont-elles sécurisées lors de la migration ?",
        a: "Mon Syndic Bénévole est hébergé sur infrastructure européenne conforme au RGPD, avec chiffrement en transit et au repos. Des sauvegardes automatiques quotidiennes protègent contre toute perte accidentelle.",
      },
      {
        q: "Que se passe-t-il si je souhaite arrêter Mon Syndic Bénévole plus tard ?",
        a: "Vos données restent accessibles tant que votre compte est actif. Les PDF générés (avis d'appel de fonds, convocations, PV) sont téléchargeables depuis chaque section et peuvent être archivés avant de quitter. Aucun engagement de durée minimum au-delà de chaque mois souscrit.",
      },
    ],
  },
  {
    slug: 'assemblee-generale-copropriete-guide',
    title: 'Assemblée générale copropriété : guide complet {annee} (convocation, votes, PV)',
    metaTitle: 'Assemblée générale copropriété {annee} : convocation, votes, PV',
    description:
      'Assemblée générale de copropriété : définition, convocation J-21, ordre du jour, majorités art. 24/25/26, modèle de PV. Guide complet + templates légaux.',
    // 149 chars
    publishedAt: '2026-04-15',
    updatedAt: '2026-05-06',
    readingTime: 11,
    category: 'Guide pratique – Assemblée générale',
    keywords: [
      'assemblée générale copropriété',
      'qu’est-ce qu’une assemblée générale de copropriété',
      'préparer AG copropriété',
      'convoquer assemblée générale copropriété',
      'ordre du jour AG copropriété',
      'règles de majorité assemblée générale copropriété',
      'procès-verbal AG copropriété',
      'convocation AG copropriété délai 21 jours',
    ],
    toc: [
      { id: 'definition', text: 'Qu\'est-ce qu\'une assemblée générale de copropriété ?' },
      { id: 'quand-ag', text: 'Quand tenir l\'AG : les dates légales' },
      { id: 'preparation', text: 'J-8 semaines : préparer le contenu de l\'AG' },
      { id: 'convocation', text: 'La convocation : template et points légaux (J-21)' },
      { id: 'regles-majorite', text: 'Les règles de majorité : articles 24, 25 et 26' },
      { id: 'deroulement', text: 'Le jour de l\'AG : conduire la séance' },
      { id: 'pv-redaction', text: 'Le procès-verbal : rédiger, signer, notifier' },
      { id: 'apres-ag', text: 'Après l\'AG : les suites à donner sans attendre' },
      { id: 'erreurs', text: '5 erreurs qui peuvent invalider votre AG' },
      { id: 'outil', text: 'Ce que Mon Syndic Bénévole automatise dans le cycle AG' },
      { id: 'questions-frequentes', text: 'Questions fréquentes' },
      { id: 'en-resume', text: 'En résumé' },
    ],
    faqs: [
      {
        q: "Quel est le délai légal pour convoquer une assemblée générale de copropriété ?",
        a: "La convocation doit être réceptionnée par chaque copropriétaire au moins 21 jours calendaires avant la date de l'AG (art. 9 décret du 17 mars 1967). Ce délai court à partir de la première présentation de la lettre recommandée, pas de la date d'envoi. Prévoyez systématiquement 24 jours de marge.",
      },
      {
        q: "Quelle majorité faut-il pour voter le budget prévisionnel en AG ?",
        a: "Le budget prévisionnel est voté à la majorité de l'article 24, c'est-à-dire à la majorité des copropriétaires présents ou représentés. C'est la majorité la plus simple à atteindre parmi les votes courants d'une AG ordinaire.",
      },
      {
        q: "Peut-on voter en assemblée générale sans être présent ?",
        a: "Oui, de deux façons : délégation de pouvoir à un autre copropriétaire, ou vote par correspondance via le formulaire joint à la convocation. Il n'y a pas de quorum en copropriété : l'AG peut donc se tenir avec peu de présents. En revanche, l'adoption d'une résolution dépend toujours des tantièmes représentés et de la majorité requise.",
      },
      {
        q: "Dans quel délai faut-il envoyer le procès-verbal après l'AG ?",
        a: "Le procès-verbal doit être notifié dans le mois aux copropriétaires opposants ou défaillants. En pratique, beaucoup de syndics l'adressent à tous les copropriétaires pour garder une preuve d'information uniforme. Le délai de 2 mois pour contester une résolution court à partir de cette notification.",
      },
      {
        q: "Que se passe-t-il si la majorité de l'article 25 n'est pas atteinte ?",
        a: "Si une résolution de l'art. 25 recueille plus d'un tiers des voix sans atteindre la majorité absolue, un second vote à la majorité simple de l'art. 24 peut être organisé immédiatement dans la même AG (art. 25-1). Ce second tour peut se tenir sans nouvelle convocation.",
      },
      {
        q: "Combien de temps faut-il pour préparer une AG de copropriété ?",
        a: "Sans outil dédié : 6 à 9 heures sur 3 à 4 semaines (clôture des comptes, convocations, publipostage, rédaction du PV). Avec Mon Syndic Bénévole, où les données sont enregistrées au fil de l'année : 1 h 30 à 2 heures au total.",
      },
      {
        q: "Quel est le délai légal pour contester une décision d'assemblée générale de copropriété ?",
        a: "Le délai de contestation est de 2 mois à compter de la notification du procès-verbal aux copropriétaires opposants ou défaillants (art. 42 de la loi du 10 juillet 1965). Tant que le PV n'a pas été notifié, ce délai ne commence pas à courir. Seuls les copropriétaires qui ont voté contre (opposants) ou qui étaient absents sans représentation (défaillants) peuvent contester.",
      },
      {
        q: "Un locataire peut-il assister à l'assemblée générale de copropriété ?",
        a: "Oui, un locataire peut assister à l'AG mais sans droit de vote. Seuls les copropriétaires (ou leurs mandataires munis d'une délégation de pouvoir) peuvent voter. Le locataire peut être entendu à titre consultatif sur les questions relatives à la jouissance de son lot si le syndic l'accepte.",
      },
      {
        q: "Que faire si le syndic ne convoque pas l'assemblée générale dans les délais ?",
        a: "Le conseil syndical peut mettre en demeure le syndic d'organiser l'AG. À défaut, un ou plusieurs copropriétaires représentant au moins le quart des voix du syndicat peuvent convoquer eux-mêmes l'AG (art. 8 du décret du 17 mars 1967). En cas de carence grave, le président du tribunal judiciaire peut désigner un administrateur provisoire.",
      },
      {
        q: "Comment se déroule une assemblée générale de copropriété ?",
        a: "Dans l'ordre : vérification des présents et des pouvoirs (feuille de présence), désignation du président de séance et du secrétaire, puis vote de chaque résolution de l'ordre du jour à la majorité requise (art. 24, 25 ou 26). Le procès-verbal est rédigé et signé séance tenante, puis notifié aux copropriétaires opposants ou défaillants dans le mois qui suit.",
      },
    ],
  },
  {
    slug: 'copropriete-sans-syndic-que-faire',
    title: 'Copropriété sans syndic : est-ce légal et que faire ?',
    metaTitle: 'Copropriété sans syndic : est-ce légal ? Que faire',
    description:
      'Copropriété sans syndic : mandat expiré, démission, révocation... Est-ce légal ? Risques (banque, assurance, vente), sanctions et comment régulariser en {annee}.',
    // 156 chars
    publishedAt: '2026-09-10',
    readingTime: 10,
    category: 'Guide pratique – Syndic',
    keywords: [
      'copropriété sans syndic',
      'copropriété sans syndic que faire',
      'que faire sans syndic de copropriété',
      'immeuble sans syndic',
      'copro sans syndic',
      'absence de syndic',
      'copropriété sans syndic sanction',
      'petite copropriété sans syndic',
      'assurance copropriété sans syndic',
      'nommer un syndic bénévole',
    ],
    toc: [
      { id: 'legal', text: 'Peut-on légalement avoir une copropriété sans syndic ?' },
      { id: 'cas-frequents', text: 'Dans quels cas une copropriété se retrouve sans syndic ?' },
      { id: 'risques', text: 'Quels sont les risques concrets ?' },
      { id: 'sanction', text: 'Y a-t-il une amende ou une sanction automatique ?' },
      { id: 'regulariser', text: 'Comment régulariser une copropriété sans syndic' },
      { id: 'qui-convoque-ag', text: 'Qui peut convoquer l\'assemblée générale sans syndic ?' },
      { id: 'nommer-syndic-benevole', text: 'Comment nommer un syndic bénévole' },
      { id: 'syndic-pro-ou-benevole', text: 'Faut-il forcément reprendre un syndic professionnel ?' },
      { id: 'petite-copropriete', text: 'Cas particulier : la petite copropriété de 2 à 5 lots' },
      { id: 'checklist', text: 'Que faire immédiatement : checklist' },
      { id: 'questions-frequentes', text: 'Questions fréquentes' },
      { id: 'en-resume', text: 'En résumé' },
    ],
    faqs: [
      {
        q: "Est-il obligatoire d'avoir un syndic ?",
        a: "Oui. L'article 17 de la loi du 10 juillet 1965 impose qu'un syndic administre tout syndicat de copropriétaires, quelle que soit la taille de l'immeuble. Seule la nature du syndic (professionnel, bénévole, syndicat coopératif) est laissée au choix des copropriétaires.",
      },
      {
        q: "Une copropriété peut-elle fonctionner sans syndic ?",
        a: "Pas normalement, et pas durablement. Le syndicat des copropriétaires continue d'exister juridiquement, mais sans syndic, plus personne n'est habilité à mouvementer le compte bancaire, signer des contrats, représenter le syndicat en justice ou établir les documents nécessaires à une vente.",
      },
      {
        q: "Qui paie les factures lorsqu'il n'y a plus de syndic ?",
        a: "En théorie, personne n'est légalement habilité à valider et régler les factures du syndicat tant qu'aucun syndic n'est en exercice. Cette situation doit être régularisée au plus vite par l'élection d'un nouveau syndic.",
      },
      {
        q: "Peut-on vendre un appartement si la copropriété n'a pas de syndic ?",
        a: "C'est compliqué mais pas nécessairement impossible. Le notaire demande systématiquement un état daté établi par le syndic ; sans syndic pour l'établir, la vente est généralement retardée le temps qu'un syndic (ou un administrateur provisoire désigné par le tribunal judiciaire) soit en mesure de le produire.",
      },
      {
        q: "Qui peut convoquer une assemblée générale sans syndic ?",
        a: "Dans l'ordre : le conseil syndical (si l'AG n'a pas été réunie depuis plus de 12 mois), un copropriétaire habilité par le règlement de copropriété, ou à défaut un ou plusieurs copropriétaires représentant au moins le quart des voix du syndicat (art. 8 du décret du 17 mars 1967). En dernier recours, un administrateur provisoire peut être désigné par le président du tribunal judiciaire.",
      },
      {
        q: "Peut-on devenir syndic bénévole du jour au lendemain ?",
        a: "L'élection elle-même prend le temps d'une AG (convoquée avec un délai de 21 jours). Une fois élu en revanche, le nouveau syndic bénévole peut agir dès le lendemain : ouvrir le compte bancaire, notifier les prestataires, réunir les documents de la copropriété. Aucune formation ni période de carence n'est requise.",
      },
      {
        q: "Que se passe-t-il si personne ne veut être syndic ?",
        a: "Si aucun copropriétaire ne se porte candidat et qu'aucun syndic professionnel n'est retenu, tout intéressé peut saisir le président du tribunal judiciaire pour faire désigner un administrateur provisoire, chargé des pouvoirs du syndic le temps qu'une solution stable soit trouvée. Ses honoraires sont à la charge de la copropriété.",
      },
      {
        q: "Une copropriété de deux lots doit-elle avoir un syndic ?",
        a: "Oui. Le régime simplifié des petites copropriétés (ordonnance du 30 octobre 2019) allège certaines règles de fonctionnement pour les copropriétés de 2 à 5 lots, mais ne supprime pas l'obligation légale d'avoir un syndic prévue par l'article 17 de la loi de 1965.",
      },
    ],
  },
];

// « {annee} » suit la date de dernière relecture, pas le calendrier : un guide juridique
// ne doit pas s'annoncer à jour sans avoir été relu. Pour changer l'année, mettre à jour `updatedAt`.
function withReviewYear(post: BlogPost): BlogPost {
  const year = (post.updatedAt ?? post.publishedAt).slice(0, 4);
  const fill = (text: string) => text.replaceAll('{annee}', year);
  return { ...post, title: fill(post.title), metaTitle: post.metaTitle && fill(post.metaTitle), description: fill(post.description) };
}

export const posts: BlogPost[] = drafts.map(withReviewYear);

export function getPost(slug: string): BlogPost | undefined {
  return posts.find((p) => p.slug === slug);
}

export function formatPublishedAt(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}
