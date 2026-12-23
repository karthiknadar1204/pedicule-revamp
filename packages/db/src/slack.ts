import { randomUUID } from "node:crypto";
import { can, type CurrentUser, type Proposal } from "@repo/contracts";
import { and, eq } from "drizzle-orm";
import { user } from "./auth-schema";
import type { Database } from "./index";
import { insightService } from "./insights";
import { matches, type ProviderScope } from "./provider-targets";
import { slackInstallations as installs } from "./slack-schema";
import { authorize, required, tenant, WorkspaceError, type Tx } from "./tenant";
import { openSecret, sealSecret } from "./vault";
import { projects } from "./workspace-schema";

export function readSlackConfig(env: Record<string, string | undefined>) {
  const clientId = env.SLACK_CLIENT_ID?.trim();
  const clientSecret = env.SLACK_CLIENT_SECRET?.trim();
  const signingSecret = env.SLACK_SIGNING_SECRET?.trim();
  return clientId && clientSecret && signingSecret
    ? { clientId, clientSecret, signingSecret }
    : null;
}

export type SlackConfig = NonNullable<ReturnType<typeof readSlackConfig>>;
type Installation = typeof installs.$inferSelect;
type Recipient = ProviderScope & { userId: string; email: string };
type Review = Pick<Proposal, "id" | "revision" | "title">;
type Message = Recipient & {
  text: string;
  url: string;
  review?: Review | null;
};
type Receipt =
  | { status: "sent"; externalId: string }
  | { status: "failed" | "uncertain"; reason: string };

export async function slackStatus(tx: Tx, scope: ProviderScope) {
  const [row] = await tx
    .select({ name: installs.teamName })
    .from(installs)
    .where(matches(scope, installs));
  return row?.name ?? null;
}

function context(row: Omit<Installation, "sealed">) {
  return Buffer.from(
    JSON.stringify([
      "slack",
      row.workspaceId.toLowerCase(),
      row.projectId.toLowerCase(),
      row.id,
      row.teamId,
    ]),
  );
}

export function slackService(
  database: Database,
  actor: CurrentUser,
  scope: ProviderScope,
  vaultKey: string | undefined,
) {
  const { workspaceId, projectId } = scope;
  const { scoped } = tenant(database, actor);
  function manage(apply?: (tx: Tx) => Promise<void>) {
    return scoped(
      workspaceId,
      projectId,
      apply ? "write" : "read",
      async (tx, role) => {
        authorize(role, "connections.manage");
        const [row] = await tx
          .select({ id: projects.id })
          .from(projects)
          .where(
            and(
              eq(projects.workspaceId, workspaceId),
              eq(projects.id, projectId),
            ),
          );
        required(row);
        await apply?.(tx);
      },
    );
  }
  const remove = async (tx: Tx) => {
    await tx.delete(installs).where(matches(scope, installs));
  };
  return {
    requireManager: () => manage(),
    disconnect: () => manage(remove),
    connect: (teamId: string, teamName: string, token: string) =>
      manage(async (tx) => {
        const row = {
          workspaceId,
          projectId,
          id: randomUUID(),
          teamId,
          teamName,
        };
        const sealed = sealSecret(context(row), token, vaultKey);
        await remove(tx);
        await tx.insert(installs).values({ ...row, sealed });
      }),
  };
}

function verifiedActor(db: Tx | Database["db"], recipient: Recipient) {
  return db
    .select({ id: user.id, name: user.name, email: user.email })
    .from(user)
    .where(
      and(
        eq(user.id, recipient.userId),
        eq(user.email, recipient.email),
        eq(user.emailVerified, true),
      ),
    );
}

async function installation(database: Database, recipient: Recipient) {
  const [actor] = await verifiedActor(database.db, recipient);
  const { workspaceId, projectId } = recipient;
  return tenant(database, required(actor)).scoped(
    workspaceId,
    projectId,
    "read",
    async (tx, role) => {
      const [row] = await tx
        .select()
        .from(installs)
        .where(matches(recipient, installs));
      return { row: required(row), reviewer: can(role, "actions.manage") };
    },
  );
}

type SlackProfile = {
  id: string;
  team_id: string;
  is_bot: boolean;
  deleted: boolean;
  is_app_user?: boolean;
  is_email_confirmed?: boolean;
  profile: { email?: string };
};

async function slackUser(token: string, teamId: string, email: string) {
  const url = new URL("https://slack.com/api/users.lookupByEmail");
  url.searchParams.set("email", email);
  const response = await fetch(url, {
    headers: { Authorization: "Bearer " + token },
    signal: AbortSignal.timeout(5000),
    redirect: "error",
  });
  if (!response.ok) return null;
  const { ok, user }: { ok: boolean; user?: SlackProfile } =
    await response.json();
  if (
    !ok ||
    !user ||
    user.team_id !== teamId ||
    !/^[UW][A-Z0-9]+$/.test(user.id) ||
    user.is_bot !== false ||
    user.deleted !== false ||
    user.is_app_user ||
    user.is_email_confirmed === false ||
    user.profile.email?.toLowerCase() !== email.toLowerCase()
  )
    return null;
  return user.id;
}

type Card = Recipient & {
  installationId: string;
  proposalId: string;
  revision: number;
  expires: number;
};

function cardContext(teamId: string, slackId: string) {
  return Buffer.from(JSON.stringify(["slack.dismiss", teamId, slackId]));
}

export function slackReviewValue(
  card: Card,
  teamId: string,
  slackId: string,
  vaultKey: string | undefined,
) {
  return sealSecret(
    cardContext(teamId, slackId),
    JSON.stringify(card),
    vaultKey,
  );
}

export async function dismissSlackInsight(
  database: Database,
  vaultKey: string,
  teamId: string,
  slackId: string,
  value: string,
) {
  const card: Card = JSON.parse(
    openSecret(cardContext(teamId, slackId), value, vaultKey),
  );
  const [actor] = await verifiedActor(database.db, card);
  const { workspaceId, projectId, proposalId, revision } = card;
  const service = insightService(
    database,
    required(actor),
    workspaceId,
    projectId,
  );
  await service.review(
    proposalId,
    { action: "dismiss", revision },
    async (tx) => {
      const [row] = await tx
        .select({ id: installs.id })
        .from(installs)
        .where(
          and(
            matches(card, installs),
            eq(installs.id, card.installationId),
            eq(installs.teamId, teamId),
          ),
        );
      required(row);
      required((await verifiedActor(tx, card).for("share"))[0]);
      if (card.expires <= Date.now())
        throw new WorkspaceError(409, "SLACK_EXPIRED");
    },
  );
}

function directMessage(
  input: Message,
  install: Installation,
  channel: string,
  review: Review | null,
  vaultKey: string | undefined,
) {
  const { workspaceId, projectId, userId, email, url } = input;
  const text = input.text.slice(0, 2900);
  const plain = (text: string) => ({ type: "plain_text", text });
  const blocks: object[] = [{ type: "section", text: plain(text) }];
  if (review) {
    const value = slackReviewValue(
      {
        workspaceId,
        projectId,
        userId,
        email,
        installationId: install.id,
        proposalId: review.id,
        revision: review.revision,
        expires: Date.now() + 7 * 86400000,
      },
      install.teamId,
      channel,
      vaultKey,
    );
    blocks.push({
      type: "section",
      text: plain(review.title.slice(0, 1000)),
      accessory: {
        type: "button",
        action_id: "dismiss_insight",
        text: plain("Dismiss insight"),
        value,
        confirm: {
          title: plain("Dismiss this insight?"),
          text: plain("This hides the insight for everyone in this project."),
          confirm: plain("Dismiss"),
          deny: plain("Cancel"),
        },
      },
    });
  }
  blocks.push({
    type: "section",
    text: {
      type: "mrkdwn",
      text: "<" + url.replaceAll("&", "&amp;") + "|Open in Pedicule>",
    },
  });
  return {
    channel,
    text,
    blocks,
    mrkdwn: false,
    unfurl_links: false,
    unfurl_media: false,
  };
}

export async function sendSlack(
  database: Database,
  vaultKey: string | undefined,
  input: Message,
): Promise<Receipt> {
  let sending = false;
  try {
    const { row } = await installation(database, input);
    const token = openSecret(context(row), row.sealed, vaultKey);
    const channel = await slackUser(token, row.teamId, input.email);
    if (!channel)
      return { status: "failed", reason: "SLACK_ACCOUNT_UNAVAILABLE" };
    const current = await installation(database, input);
    if (current.row.id !== row.id)
      return { status: "failed", reason: "SLACK_CHANGED" };
    const body = JSON.stringify(
      directMessage(
        input,
        row,
        channel,
        current.reviewer ? (input.review ?? null) : null,
        vaultKey,
      ),
    );
    sending = true;
    const response = await fetch("https://slack.com/api/chat.postMessage", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json; charset=utf-8",
      },
      body,
      signal: AbortSignal.timeout(8000),
      redirect: "error",
    });
    if (response.status === 429)
      return { status: "failed", reason: "SLACK_RATE_LIMITED" };
    const result: {
      ok: boolean;
      error?: string;
      channel?: string;
      ts?: string;
    } = await response.json();
    if (response.ok && result.ok && result.channel && result.ts)
      return { status: "sent", externalId: result.channel + ":" + result.ts };
    if (
      response.status < 500 &&
      result.ok === false &&
      result.error &&
      !["internal_error", "fatal_error", "request_timeout"].includes(
        result.error,
      )
    )
      return { status: "failed", reason: "SLACK_REJECTED" };
  } catch {
    if (!sending) return { status: "failed", reason: "SLACK_UNAVAILABLE" };
  }
  return { status: "uncertain", reason: "SLACK_UNCONFIRMED" };
}
