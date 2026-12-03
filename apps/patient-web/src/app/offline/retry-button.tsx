'use client';

export function RetryButton({ label }: { label: string }) {
  return (
    <div>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="min-h-11 rounded-lg bg-[var(--brand-primary)] px-4 font-semibold text-[var(--brand-on-primary)]"
      >
        {label}
      </button>
    </div>
  );
}
