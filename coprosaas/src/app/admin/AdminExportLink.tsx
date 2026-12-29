/** Lien de téléchargement CSV reprenant les filtres de la liste affichée. */
export default function AdminExportLink({
  resource,
  params = {},
}: {
  resource: 'users' | 'coproprietes' | 'emails' | 'analytics' | 'audit' | 'paiements';
  params?: Record<string, string | undefined>;
}) {
  const query = new URLSearchParams(
    Object.entries(params).filter((entry): entry is [string, string] => !!entry[1]),
  ).toString();

  return (
    <a
      href={`/api/admin/export/${resource}${query ? `?${query}` : ''}`}
      download
      className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50"
    >
      Exporter en CSV
    </a>
  );
}
