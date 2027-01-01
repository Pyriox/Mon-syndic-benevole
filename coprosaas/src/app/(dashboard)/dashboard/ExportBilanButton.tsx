'use client';

import { useState } from 'react';
import { Download } from 'lucide-react';
import type { BilanExercice } from '@/lib/bilan-exercice';

export default function ExportBilanButton({ bilan, coproprieteNom }: { bilan: BilanExercice; coproprieteNom: string }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  const exporter = async () => {
    setLoading(true);
    setError(false);
    try {
      // jsPDF n'est chargé qu'à la demande.
      const { telechargerBilanPdf } = await import('./bilan-pdf');
      telechargerBilanPdf(bilan, coproprieteNom);
    } catch {
      setError(true);
    }
    setLoading(false);
  };

  return (
    <div className="flex items-center gap-2">
      {error && <span role="alert" className="text-xs text-red-600">Export impossible</span>}
      <button
        type="button"
        onClick={exporter}
        disabled={loading}
        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
      >
        <Download size={15} />
        {loading ? 'Préparation…' : 'Exporter en PDF'}
      </button>
    </div>
  );
}
