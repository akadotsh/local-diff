// Prefer contiguous filename matches, then paths, then ordered characters.
export function quickMatch(label: string, query: string): number {
  const text = label.toLowerCase();
  const needle = query.trim().toLowerCase();
  if (!needle) return 0;
  const start = text.lastIndexOf("/") + 1;
  const exact = text.indexOf(needle, start);
  if (exact >= 0) return exact - start;
  const path = text.indexOf(needle);
  if (path >= 0) return 100 + path;
  let position = -1;
  let gaps = 0;
  for (const character of needle) {
    const next = text.indexOf(character, position + 1);
    if (next < 0) return Infinity;
    gaps += next - position - 1;
    position = next;
  }
  return 1000 + gaps;
}
