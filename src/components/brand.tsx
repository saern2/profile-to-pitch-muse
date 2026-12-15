export const BRAND_NAME = "ConvoConnect";
export const BRAND_TAGLINE = "Know them before you write.";
export const BRAND_DESCRIPTOR = "Researched LinkedIn messages";

/** Two linked C shapes: one conversation joining two people. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true" focusable="false">
      <rect width="64" height="64" rx="15" fill="#0E4A41" />
      <path
        d="M32.07 23.57 A11 11 0 1 0 32.07 40.43"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="6"
        strokeLinecap="round"
      />
      <path
        d="M31.93 23.57 A11 11 0 1 1 31.93 40.43"
        fill="none"
        stroke="#EBA51C"
        strokeWidth="6"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function BrandLockup({ showDescriptor = false }: { showDescriptor?: boolean }) {
  return (
    <span className="flex min-w-0 items-center gap-3">
      <BrandMark className="size-9 shrink-0" />
      <span className="min-w-0">
        <span className="block font-display text-lg font-bold leading-tight tracking-tight">
          {BRAND_NAME}
        </span>
        {showDescriptor ? (
          <span className="hidden text-[10px] font-medium uppercase tracking-[0.12em] text-muted-foreground sm:block">
            {BRAND_DESCRIPTOR}
          </span>
        ) : null}
      </span>
    </span>
  );
}
