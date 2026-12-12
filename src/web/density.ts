export const compactViewportQuery = '(pointer: fine) and (max-width: 1440px), (pointer: fine) and (max-height: 900px)';
export const wideDiffViewportQuery = '(min-width: 1024px)';

export type DiffStylePreference = 'auto' | 'unified' | 'split';

export function resolveDensity(preference: string | null, compactViewport: boolean): 'comfortable' | 'compact' {
  if (preference === 'comfortable' || preference === 'compact') return preference;
  return compactViewport ? 'compact' : 'comfortable';
}

export function resolveDiffStyle(preference: string | null, wideViewport: boolean): 'unified' | 'split' {
  if (preference === 'unified' || preference === 'split') return preference;
  return wideViewport ? 'split' : 'unified';
}
