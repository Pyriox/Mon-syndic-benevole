// Les listes s'ouvrent sur l'année en cours : sans ce lien, elles semblent vidées en janvier.
import Link from 'next/link';

export default function EarlierYearLink({ annee }: { annee: number }) {
  return (
    <p className="text-center text-sm">
      <Link href={`?annee=${annee}`} className="inline-block py-2 font-medium text-blue-600 hover:underline">
        Voir l’année {annee}
      </Link>
    </p>
  );
}
