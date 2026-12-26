import type {
  Qualification,
  RepositoryReview,
  SetupLaunch,
  SetupPreferences,
  SetupRepository,
} from "@repo/contracts";
export type WebsiteSetup = {
  qualification?: Qualification;
  repository?: SetupRepository;
  repositoryReview?: RepositoryReview;
  githubJob?: string;
  reconnect?: string;
  editorial?: Omit<
    SetupPreferences,
    "company" | "description" | "country" | "language"
  >;
  age?: { registeredAt: string | null; archivedAt: string | null };
  search?: { linkId: string; date: string };
  inspection?: string;
  inspectionFailed?: boolean;
  launch?: Omit<SetupLaunch, "research"> & {
    revision: string;
    researchAuthorization?: string;
  };
};
