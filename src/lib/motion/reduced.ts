// «Уменьшить движение» (prefers-reduced-motion) — единственное место в JS, которое это знает.
// В CSS — один блок @media (prefers-reduced-motion: reduce) в motion.css.

export function reducedMotion(): boolean {
  return typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}
