// Bandeau affiché pendant une session de support, avec le bouton pour en sortir.
export default function SupportBanner({ userEmail }: { userEmail: string }) {
  return (
    <div
      role="status"
      className="fixed bottom-24 md:bottom-4 left-1/2 -translate-x-1/2 z-[60] flex w-max max-w-[calc(100vw-2rem)] items-center gap-3 rounded-full bg-purple-700 py-2 pl-4 pr-2 text-xs text-white shadow-lg"
    >
      <span className="truncate">
        Mode support : vous agissez sur le compte de <strong>{userEmail}</strong>
      </span>
      <form method="post" action="/auth/support/exit">
        <button type="submit" className="rounded-full bg-white px-3 py-1 font-semibold text-purple-800 hover:bg-purple-50">
          Quitter
        </button>
      </form>
    </div>
  );
}
