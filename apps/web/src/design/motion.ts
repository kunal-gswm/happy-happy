import type { Transition, Variants } from 'framer-motion';

export const EASE_CINEMATIC: [number, number, number, number] = [0.22, 1, 0.36, 1];

export const PAGE_TRANSITION: Transition = {
  duration: 0.28,
  ease: EASE_CINEMATIC,
};

export const pageVariants: Variants = {
  initial: { opacity: 0, y: 10 },
  animate: { opacity: 1, y: 0, transition: PAGE_TRANSITION },
  exit: { opacity: 0, y: -6, transition: { duration: 0.18 } },
};

export const modalVariants: Variants = {
  initial: { opacity: 0, scale: 0.96 },
  animate: { opacity: 1, scale: 1, transition: { duration: 0.22, ease: EASE_CINEMATIC } },
  exit: { opacity: 0, scale: 0.96, transition: { duration: 0.16 } },
};

export const heroTextVariants: Variants = {
  initial: { opacity: 0, y: 14 },
  animate: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.45, ease: EASE_CINEMATIC },
  },
};
