import { useWindowDimensions } from 'react-native';

/** Phone vs tablet, portrait vs landscape — every screen lays itself out from this one hook.
 * "Tablet" is a short side of at least 600dp, the standard Android sw600dp breakpoint. */
export function useLayout() {
  const { width, height } = useWindowDimensions();
  const isTablet = Math.min(width, height) >= 600;
  const isLandscape = width > height;
  return {
    width,
    height,
    isTablet,
    isLandscape,
    /** Side-by-side panes (menu + order ticket, list + detail). */
    twoPane: isTablet && isLandscape ? true : width >= 900,
    gutter: isTablet ? 20 : 14,
  };
}

/** How many equal columns of at least `minItemWidth` fit in `available`. */
export function columnsFor(available: number, minItemWidth: number, max = 8): number {
  return Math.max(1, Math.min(max, Math.floor(available / minItemWidth)));
}
