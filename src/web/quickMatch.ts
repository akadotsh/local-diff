// Prefer contiguous filename matches, then paths, then ordered characters.
export function quickMatchPrepared(text: string, start: number, needle: string): number {
  if (!needle) return 0;
  const exact = text.indexOf(needle, start);
  if (exact >= 0) return exact - start;
  const path = text.indexOf(needle);
  if (path >= 0) return 100 + path;
  let position = -1;
  let gaps = 0;
  for (let i = 0; i < needle.length; i++) {
    const next = text.indexOf(needle[i], position + 1);
    if (next < 0) return Infinity;
    gaps += next - position - 1;
    position = next;
  }
  return 1000 + gaps;
}

export function quickMatch(label: string, query: string): number {
  const needle = query.trim().toLowerCase();
  if (!needle) return 0;
  const text = label.toLowerCase();
  return quickMatchPrepared(text, text.lastIndexOf("/") + 1, needle);
}
