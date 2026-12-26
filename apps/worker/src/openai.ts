import {
  type Funding,
  type ObservationRoute,
  type PriceVersion,
  type TopicVariation,
} from "@repo/contracts";
import type { checkRunner } from "@repo/db";

type Runner = ReturnType<typeof checkRunner>;
export type Submission = Parameters<Runner["record"]>[2];
export type Completion = Parameters<Runner["complete"]>[2];

export type RequestSpec = {
  route: ObservationRoute;
  funding: Funding;
  repeat: number;
  language: string;
  attemptId: string;
  purpose: "measurement" | "onboarding" | "assessment";
  variation?: TopicVariation;
  question: string;
  instructions: string;
  model: string;
  search: boolean;
  market: string;
  inputTokens: number;
  outputTokens: number;
  entities: { name: string; aliases: string[]; exclusions: string[] }[];
  price: PriceVersion;
};
