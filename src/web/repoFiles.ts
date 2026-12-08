export type RepoListing = {
  paths: string[];
  statuses: Record<string, string>;
};

let cachedKey = "";
let cachedPromise: Promise<RepoListing> | undefined;

export function fetchRepoListing(token: string, repoRevision: number): Promise<RepoListing> {
  const key = `${repoRevision}:${token}`;
  if (cachedPromise && cachedKey === key) return cachedPromise;
  const pending = fetch("/api/files", { headers: { "x-review-token": token } }).then(async response => {
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not load repository files");
    return data as RepoListing;
  });
  cachedKey = key;
  cachedPromise = pending;
  pending.catch(() => {
    if (cachedPromise === pending) cachedPromise = undefined;
  });
  return pending;
}
