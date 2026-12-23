import { z } from "zod/mini";
import { resourceId } from "./workspaces";
import { timing } from "./schedules";

export const slackStart = z.strictObject({
  workspaceId: resourceId,
  projectId: resourceId,
});
const clock = z.nullable(
  z.string().check(z.regex(/^([01]\d|2[0-3]):[0-5]\d$/)),
);
export const notificationSettings = z
  .strictObject({
    email: z.boolean(),
    slack: z.boolean(),
    alerts: z.boolean(),
    frequency: z.enum(["off", "immediate", "daily", "weekly"]),
    timeZone: timing.shape.timeZone,
    quietStart: clock,
    quietEnd: clock,
    threshold: z.int().check(z.gte(15), z.lte(100)),
  })
  .check(
    z.refine((s) =>
      s.quietStart === null
        ? s.quietEnd === null
        : s.quietEnd !== null && s.quietStart !== s.quietEnd,
    ),
  );
export type NotificationSettings = z.infer<typeof notificationSettings>;
export const subscriptionInput = z.strictObject({
  scope: z.enum(["workspace", "project"]),
  settings: z.nullable(notificationSettings),
});
export type SubscriptionInput = z.infer<typeof subscriptionInput>;
export const defaultNotifications: NotificationSettings = {
  email: false,
  slack: false,
  alerts: false,
  frequency: "off",
  timeZone: "UTC",
  quietStart: null,
  quietEnd: null,
  threshold: 15,
};

const count = z.int().check(z.nonnegative());
const when = z.iso.datetime();
const optionalText = z.nullable(z.string());
const reportEdition = z.object({
  id: resourceId,
  groupId: resourceId,
  revision: count,
  startedAt: when,
  createdAt: when,
  partial: z.boolean(),
  total: count,
  answered: count,
  mentioned: count,
  cited: count,
  targets: z.array(
    z.object({
      checkId: resourceId,
      question: z.string(),
      assistant: z.string(),
      model: z.string(),
      search: z.boolean(),
      outcome: z.string(),
      mentioned: z.nullable(z.boolean()),
      cited: z.nullable(z.boolean()),
    }),
  ),
});
export type ReportEdition = z.infer<typeof reportEdition>;
export const notificationDashboard = z.object({
  workspace: notificationSettings,
  project: z.nullable(notificationSettings),
  email: z.string(),
  emailAvailable: z.boolean(),
  slackAvailable: z.boolean(),
  slackTeam: optionalText,
  reports: z.array(reportEdition),
  alerts: z.array(
    z.object({
      id: resourceId,
      kind: z.string(),
      title: z.string(),
      detail: z.string(),
      drop: z.nullable(z.number()),
      createdAt: when,
      resolvedAt: z.nullable(when),
    }),
  ),
  deliveries: z.array(
    z.object({
      id: resourceId,
      channel: z.enum(["email", "slack"]),
      subject: z.string(),
      reportId: z.nullable(resourceId),
      status: z.enum([
        "pending",
        "sending",
        "sent",
        "delivered",
        "bounced",
        "failed",
        "uncertain",
        "suppressed",
      ]),
      createdAt: when,
      sentAt: z.nullable(when),
      reason: optionalText,
      externalId: optionalText,
    }),
  ),
});
export type NotificationDashboard = z.infer<typeof notificationDashboard>;
