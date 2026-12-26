import type { RepositoryIdentity } from "./identity";
import type { NativeImplementation } from "./native";

export type PreviewComparison = {
  path: string;
  width: number;
  height: number;
  mode: "server" | "prerender" | "static";
  title: string;
  heading: string;
  overflow: number;
  live: null | {
    title: string;
    heading: string;
    overflow: number;
    pixelsChanged: number;
    canonicalMatches: boolean;
    missingLinks: number;
  };
};
export type RepositoryPreview =
  | {
      status: "pending" | "unverified" | "unavailable" | "failed";
      reason: string;
    }
  | {
      status: "complete";
      id: string;
      expiresAt: string;
      captures: PreviewComparison[];
    };
export type RepositoryInspection = {
  sha: string;
  site: string;
  inspectedAt: string;
  files: number;
  excluded: number;
  deployments: number;
  pages: number;
  proposal: string | null;
  identity: RepositoryIdentity;
  implementation: NativeImplementation | null;
  preview: RepositoryPreview | null;
};
