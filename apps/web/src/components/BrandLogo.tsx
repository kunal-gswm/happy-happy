import { motion } from 'framer-motion';

export const BRAND_LOGO_COLORS = {
  charcoal: '#17191D',
  nearBlack: '#111317',
  softWhite: '#F0F1F3',
  cinematicBlue: '#A8B9D1',
  steelBlue: '#7188A7',
} as const;

export type BrandLogoVariant =
  | 'horizontal'
  | 'icon'
  | 'compact'
  | 'monochrome'
  | 'light'
  | 'dark';

interface BrandLogoProps {
  variant?: BrandLogoVariant;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  showWordmark?: boolean;
  className?: string;
}

const SIZE_MAP = {
  xs: { icon: 20, text: 'text-[13px]' },
  sm: { icon: 26, text: 'text-[15px]' },
  md: { icon: 32, text: 'text-[17px]' },
  lg: { icon: 42, text: 'text-[22px]' },
  xl: { icon: 56, text: 'text-[28px]' },
} as const;

export function BrandLogo({
  variant = 'horizontal',
  size = 'md',
  showWordmark,
  className = '',
}: BrandLogoProps) {
  const { icon: iconPx, text: textSize } = SIZE_MAP[size];
  const isIconOnly = showWordmark === false || variant === 'icon';
  const isCompact = variant === 'compact';

  const leftFill =
    variant === 'light' ? BRAND_LOGO_COLORS.nearBlack : BRAND_LOGO_COLORS.softWhite;
  const playFill =
    variant === 'monochrome'
      ? BRAND_LOGO_COLORS.softWhite
      : variant === 'light'
        ? BRAND_LOGO_COLORS.steelBlue
        : BRAND_LOGO_COLORS.cinematicBlue;
  const rightFill =
    variant === 'monochrome'
      ? BRAND_LOGO_COLORS.softWhite
      : variant === 'light'
        ? BRAND_LOGO_COLORS.charcoal
        : BRAND_LOGO_COLORS.steelBlue;
  const wordmarkColor =
    variant === 'light' ? 'text-[#111317]' : 'text-[#F0F1F3]';

  return (
    <span
      className={`inline-flex items-center select-none ${
        isCompact ? 'gap-2' : 'gap-3'
      } ${className}`}
    >
      <svg
        width={iconPx}
        height={iconPx}
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect x="9" y="12" width="10" height="40" rx="2" fill={leftFill} />
        <path d="M23 20L41 32L23 44V20Z" fill={playFill} />
        <rect x="45" y="12" width="10" height="40" rx="2" fill={rightFill} />
      </svg>

      {!isIconOnly && (
        <span
          className={`font-semibold tracking-[-0.02em] leading-none whitespace-nowrap ${textSize} ${wordmarkColor}`}
        >
          Happy Happy
        </span>
      )}
    </span>
  );
}

export function BrandSplash({ label = 'Loading Happy Happy...' }: { label?: string }) {
  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#17191D]">
      <motion.div
        initial={{ opacity: 0, scale: 0.94 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
        className="flex flex-col items-center gap-4"
      >
        <motion.div
          animate={{ opacity: [0.85, 1, 0.85] }}
          transition={{ duration: 1.8, repeat: Infinity, ease: 'easeInOut' }}
        >
          <BrandLogo variant="dark" size="xl" showWordmark={false} />
        </motion.div>
        <div className="text-[18px] font-semibold tracking-[-0.02em] text-[#F0F1F3]">
          Happy Happy
        </div>
        <div className="text-[12px] text-[#707782]">{label}</div>
      </motion.div>
    </div>
  );
}
