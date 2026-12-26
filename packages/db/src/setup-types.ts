import type {
  Qualification,
  SetupLaunch,
  SetupPreferences,
  SetupRepository,
} from "@repo/contracts";
export type WebsiteSetup = {
  qualification?: Qualification;
  repository?: SetupRepository;
  editorial?: Omit<
    SetupPreferences,
    "company" | "description" | "country" | "language"
  >;
  age?: { registeredAt: string | null; archivedAt: string | null };
  search?: { linkId: string; date: string };
  inspection?: string;
  inspectionFailed?: boolean;
  launch?: SetupLaunch & { revision: string };
};
