'use client';

import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { anneeCourante, PREMIERE_ANNEE } from '@/lib/exercice';

interface AnneeSelectorProps {
  annee: number;
  min?: number;
  max?: number;
}

const BOUTON = 'inline-flex h-8 w-8 items-center justify-center rounded text-gray-600 hover:bg-gray-100 transition-colors disabled:opacity-30 disabled:hover:bg-transparent';

export default function AnneeSelector({ annee, min = PREMIERE_ANNEE, max = anneeCourante() + 1 }: AnneeSelectorProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const navigate = (year: number) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set('annee', year.toString());
    // Ces paramètres n'ont pas de sens sur une autre année.
    params.delete('page');
    params.delete('new');
    router.push(`${pathname}?${params.toString()}`);
  };

  return (
    <div role="group" aria-label="Exercice affiché" className="flex items-center gap-1 bg-white border border-gray-200 rounded-lg px-1 py-0.5">
      <button
        type="button"
        onClick={() => navigate(annee - 1)}
        disabled={annee <= min}
        className={BOUTON}
        aria-label="Année précédente"
        title="Année précédente"
      >
        <ChevronLeft size={16} />
      </button>
      <span aria-live="polite" className="text-sm font-semibold text-gray-900 px-2 min-w-[3rem] text-center">
        {annee}
      </span>
      <button
        type="button"
        onClick={() => navigate(annee + 1)}
        disabled={annee >= max}
        className={BOUTON}
        aria-label="Année suivante"
        title="Année suivante"
      >
        <ChevronRight size={16} />
      </button>
    </div>
  );
}
