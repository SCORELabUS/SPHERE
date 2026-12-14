/**
 * Moves a bottom-right overlay (the editor's alerts) clear of ORBIT's open panel,
 * which is 380px wide from the `sm` breakpoint on (`editor-orbit-panel.tsx`).
 */
export const ALERTS_BESIDE_ORBIT_PANEL = 'sm:right-[380px]';

/** Lifts a bottom-right overlay above ORBIT's button (`bottom-6`, `h-14`: 80px). */
export const ALERTS_ABOVE_ORBIT_BUTTON = 'pb-24';

/** Where the editor's alerts go: beside the open panel, above the button, or in the corner. */
export function alertsClearOfOrbit(orbit: { enabled: boolean; open: boolean }): string {
  if (!orbit.enabled) return '';
  return orbit.open ? ALERTS_BESIDE_ORBIT_PANEL : ALERTS_ABOVE_ORBIT_BUTTON;
}
