// Catégorie comptable d'un poste de budget (comparaison budget / dépenses).
'use client';

import { LABELS_CATEGORIE } from '@/lib/utils';

export default function CategorieSelect({ value, onChange, className }: {
  value: string | null | undefined;
  onChange: (categorie: string) => void;
  className: string;
}) {
  return (
    <select aria-label="Catégorie du poste" value={value || 'autre'} onChange={(e) => onChange(e.target.value)} className={className}>
      {Object.entries(LABELS_CATEGORIE).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </select>
  );
}
