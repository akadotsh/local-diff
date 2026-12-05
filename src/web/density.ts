export const compactViewportQuery = '(pointer: fine) and (max-width: 1440px), (pointer: fine) and (max-height: 900px)';

export function resolveDensity(preference: string | null, compactViewport: boolean): 'comfortable' | 'compact' {
  if (preference === 'comfortable' || preference === 'compact') return preference;
  return compactViewport ? 'compact' : 'comfortable';
}
