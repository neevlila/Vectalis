import { cn } from '@/components/ui/Primitives';

export function VectalisMark({ className = 'h-8 w-8' }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      fill="none"
      className={cn('shrink-0', className)}
      aria-hidden="true"
    >
      <path
        d="M32 6L55 19.2V44.8L32 58L9 44.8V19.2L32 6Z"
        fill="#081426"
        stroke="#3B82F6"
        strokeOpacity="0.55"
        strokeWidth="2.5"
      />
      <rect x="20" y="35" width="6" height="12" rx="2" fill="#3B82F6" />
      <rect x="29" y="27" width="6" height="20" rx="2" fill="#22D3EE" />
      <rect x="38" y="19" width="6" height="28" rx="2" fill="#F4F7FC" />
      <path
        d="M19 30.5L32 20.5L45 14.5"
        stroke="#8B5CF6"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="45" cy="14.5" r="2.75" fill="#22D3EE" />
    </svg>
  );
}

export function VectalisLogo({
  size = 'md',
  showTagline = false,
  className,
}: {
  size?: 'sm' | 'md' | 'lg';
  showTagline?: boolean;
  className?: string;
}) {
  const iconSizes = { sm: 'h-7 w-7', md: 'h-8 w-8', lg: 'h-10 w-10' };
  const textSizes = { sm: 'text-sm', md: 'text-base', lg: 'text-xl' };

  return (
    <div className={cn('inline-flex items-center gap-2.5', className)}>
      <VectalisMark className={iconSizes[size]} />
      <div className="leading-none">
        <span
          className={cn(
            'block font-bold tracking-[0.12em] text-[var(--text-primary)]',
            textSizes[size]
          )}
        >
          VECTALIS
        </span>
        {showTagline && (
          <span className="mt-1 block text-[11px] font-medium tracking-normal text-[var(--text-muted)]">
            Turn data into direction.
          </span>
        )}
      </div>
    </div>
  );
}
