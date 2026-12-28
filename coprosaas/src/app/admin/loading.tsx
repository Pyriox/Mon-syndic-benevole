import PageLoadingState from '@/components/ui/PageLoadingState';

export default function AdminLoading() {
  return (
    <PageLoadingState>
      <div className="animate-pulse space-y-4">
        <div className="h-8 w-56 rounded-lg bg-gray-200" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-28 rounded-2xl bg-gray-200" />
          ))}
        </div>
        <div className="h-80 rounded-2xl bg-gray-200" />
      </div>
    </PageLoadingState>
  );
}
