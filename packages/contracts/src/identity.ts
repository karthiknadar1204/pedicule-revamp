export type RepositoryIdentity = {
  verdict: "match" | "mismatch" | "unknown" | "ambiguous";
  root: string | null;
  candidates: string[];
  signals: string[];
  assets: { named: number; found: number };
};
