import { createHash } from "node:crypto";
import {
  classifyQuestion,
  duplicateKey,
  libraryView,
  type LibraryView,
  type Aliases,
  type CurrentUser,
  type LibraryContext,
  type LibraryFilters,
  type LibraryState,
  type LabelInput,
  type Decision,
  type Proposals,
  type Question,
  type QuestionEdit,
  type QuestionInput,
  type QuestionSet,
  type Review,
  type ReviewInput,
  type RivalInput,
  type SetSummary,
  type ViewInput,
} from "@repo/contracts";
import {
  and,
  count,
  desc,
  eq,
  inArray,
  max,
  sql,
  type SQLWrapper,
} from "drizzle-orm";
import type { Database } from "./index";
import { matches as inProject } from "./provider-targets";
import { authorize, required, tenant, WorkspaceError, type Tx } from "./tenant";
import { projects } from "./workspace-schema";
import { products, siteProfiles, projectDomains } from "./site-schema";
import {
  buyers,
  competitors,
  productAliases,
  prompts,
  promptSets,
  reviews,
  revisions,
  savedViews,
  setMembers,
  topics,
  type CatalogTable,
} from "./library-schema";

type Site = Pick<
  LibraryContext,
  | "company"
  | "brandNames"
  | "hostname"
  | "url"
  | "language"
  | "market"
  | "exclusions"
>;

function fingerprint(input: QuestionInput) {
  return createHash("sha256").update(duplicateKey(input)).digest("hex");
}

function references(context: LibraryContext, filters: LibraryFilters) {
  if (filters.productId)
    required(context.products.find((p) => p.id === filters.productId));
  if (filters.buyerId)
    required(context.buyers.find((b) => b.id === filters.buyerId));
  if (filters.topicId)
    required(context.topics.find((t) => t.id === filters.topicId));
}

function unchanged(question: Question, revision: number) {
  if (question.revision !== revision)
    throw new WorkspaceError(409, "STALE_REVISION");
}

const revisionFields = {
  id: revisions.promptId,
  revision: revisions.revision,
  buyerId: revisions.buyerId,
  topicId: revisions.topicId,
  data: revisions.data,
};

function joinRevision(
  table: typeof setMembers | typeof reviews | typeof prompts,
) {
  return and(
    eq(revisions.workspaceId, table.workspaceId),
    eq(revisions.projectId, table.projectId),
    eq(revisions.promptId, "promptId" in table ? table.promptId : table.id),
    eq(revisions.revision, table.revision),
  );
}

function expandData<T extends { data: object }>(row: T) {
  const { data, ...fields } = row;
  return { ...fields, ...data } as Omit<T, "data"> & T["data"];
}

export function libraryService(
  database: Database,
  actor: CurrentUser,
  workspaceId: string,
  projectId: string,
) {
  const { scoped } = tenant(database, actor);
  const scope = { workspaceId, projectId };
  const stamp = { actorId: actor.id, actorName: actor.name };
  const matches = (table: { workspaceId: SQLWrapper; projectId: SQLWrapper }) =>
    inProject(scope, table);
  const libraryViews = and(
    matches(savedViews),
    sql`${savedViews.data}->'filters' is not null`,
  );

  function access<T>(
    mode: "read" | "write",
    action: (tx: Tx, site: Site) => Promise<T>,
  ) {
    return scoped(workspaceId, projectId, mode, async (tx, role) => {
      const [row] = await tx
        .select({ site: siteProfiles })
        .from(projects)
        .leftJoin(siteProfiles, matches(siteProfiles))
        .where(
          and(
            eq(projects.workspaceId, workspaceId),
            eq(projects.id, projectId),
          ),
        );
      const { site } = required(row);
      if (mode === "write") authorize(role, "prompts.manage");
      if (!site?.reviewed) throw new WorkspaceError(409, "PROFILE_REQUIRED");
      return action(tx, site);
    });
  }

  async function entries<T extends object>(tx: Tx, table: CatalogTable<T>) {
    const rows = await tx
      .select({ id: table.id, name: table.name, data: table.data })
      .from(table)
      .where(matches(table))
      .orderBy(table.name);
    return rows.map(expandData);
  }

  async function offerings(tx: Tx) {
    const items = await tx
      .select({
        id: products.id,
        name: products.name,
        data: productAliases.data,
      })
      .from(products)
      .leftJoin(
        productAliases,
        and(matches(productAliases), eq(productAliases.productId, products.id)),
      )
      .where(matches(products))
      .orderBy(products.position);
    return items.map(({ id, name, data }) => ({
      id,
      name,
      ...(data ?? { aliases: [], exclusions: [], evidence: "" }),
    }));
  }

  async function context(tx: Tx, site: Site): Promise<LibraryContext> {
    const hosts = await tx
      .select({ name: projectDomains.hostname })
      .from(projectDomains)
      .where(matches(projectDomains))
      .orderBy(projectDomains.hostname);
    return {
      company: site.company,
      brandNames: site.brandNames,
      hostname: site.hostname,
      url: site.url,
      language: site.language,
      market: site.market,
      exclusions: site.exclusions,
      subdomains: hosts
        .map((h) => h.name)
        .filter((host) => host !== site.hostname),
      products: await offerings(tx),
      buyers: await entries(tx, buyers),
      topics: await entries(tx, topics),
      competitors: await entries(tx, competitors),
    };
  }

  async function saveEntry<T extends object>(
    tx: Tx,
    table: CatalogTable<T>,
    id: string | null,
    name: string,
    data: T,
  ) {
    try {
      const fields = { id: table.id, name: table.name, data: table.data };
      const [row] = id
        ? await tx
            .update(table)
            .set({ name, data })
            .where(and(matches(table), eq(table.id, id)))
            .returning(fields)
        : await tx
            .insert(table)
            .values({ ...scope, name, data })
            .returning(fields);
      return expandData(required(row));
    } catch (error) {
      if (
        error instanceof Error &&
        (error.cause as { code?: string } | undefined)?.code === "23505"
      )
        throw new WorkspaceError(409, "DUPLICATE_NAME");
      throw error;
    }
  }

  function saveLabel(
    type: "buyers" | "topics",
    id: string | null,
    { name, evidence }: LabelInput,
  ) {
    return access("write", (tx) =>
      saveEntry(tx, type === "buyers" ? buyers : topics, id, name, {
        evidence,
      }),
    );
  }

  function saveRival(id: string | null, { name, ...data }: RivalInput) {
    return access("write", (tx) => saveEntry(tx, competitors, id, name, data));
  }

  function saveProduct(productId: string, data: Aliases) {
    return access("write", async (tx) => {
      const [item] = await tx
        .select({ name: products.name })
        .from(products)
        .where(and(matches(products), eq(products.id, productId)));
      const { name } = required(item);
      await tx
        .insert(productAliases)
        .values({ ...scope, productId, data })
        .onConflictDoUpdate({
          target: [
            productAliases.workspaceId,
            productAliases.projectId,
            productAliases.productId,
          ],
          set: { data },
        });
      return { id: productId, name, ...data };
    });
  }

  async function views(tx: Tx): Promise<LibraryView[]> {
    return tx
      .select({
        id: savedViews.id,
        name: savedViews.name,
        filters: sql<LibraryFilters>`${savedViews.data}->'filters'`,
      })
      .from(savedViews)
      .where(libraryViews)
      .orderBy(savedViews.name);
  }
  function saveView({ name, filters }: ViewInput) {
    return access("write", async (tx, site) => {
      references(await context(tx, site), filters);
      return libraryView.parse(
        await saveEntry(tx, savedViews, null, name, { filters }),
      );
    });
  }

  function deleteView(id: string) {
    return access("write", async (tx) => {
      const [deleted] = await tx
        .delete(savedViews)
        .where(and(libraryViews, eq(savedViews.id, id)))
        .returning({ id: savedViews.id });
      required(deleted);
      return { deleted: true };
    });
  }

  async function current(
    tx: Tx,
    catalog: LibraryContext,
    ids?: string[],
  ): Promise<Question[]> {
    const revision = tx
      .select(revisionFields)
      .from(revisions)
      .where(joinRevision(prompts))
      .limit(1)
      .as("current_revision");
    const rows = await tx
      .select({
        id: prompts.id,
        revision: prompts.revision,
        status: prompts.status,
        buyerId: revision.buyerId,
        topicId: revision.topicId,
        data: revision.data,
      })
      .from(prompts)
      .innerJoinLateral(revision, sql`true`)
      .where(and(matches(prompts), ids ? inArray(prompts.id, ids) : undefined))
      .orderBy(desc(prompts.createdAt), prompts.id);
    return rows.map((row) => ({
      ...expandData(row),
      kind: classifyQuestion(row.data.text, catalog),
    }));
  }

  async function record(tx: Tx, questions: Question[]) {
    await tx.insert(reviews).values(
      questions.map(({ id, revision, status, kind }) => ({
        ...scope,
        ...stamp,
        promptId: id,
        revision,
        status,
        kind,
      })),
    );
  }

  async function revise(tx: Tx, questions: Question[]) {
    await tx.insert(revisions).values(
      questions.map(
        ({ id, revision, buyerId, topicId, status: _, kind: __, ...data }) => ({
          ...scope,
          promptId: id,
          revision,
          buyerId,
          topicId,
          data,
        }),
      ),
    );
    await record(tx, questions);
  }

  async function insert(
    tx: Tx,
    catalog: LibraryContext,
    inputs: QuestionInput[],
  ) {
    const byKey = new Map<string, QuestionInput>();
    for (const input of inputs) {
      references(catalog, input);
      const key = fingerprint(input);
      if (!byKey.has(key)) byKey.set(key, input);
    }
    const rows = await tx
      .insert(prompts)
      .values(
        Array.from(byKey, ([fingerprint, { productId }]) => ({
          ...scope,
          productId,
          fingerprint,
          revision: 1,
          status: "draft" as const,
        })),
      )
      .onConflictDoNothing()
      .returning({ id: prompts.id, fingerprint: prompts.fingerprint });
    const questions = rows.map(({ id, fingerprint }): Question => {
      const input = required(byKey.get(fingerprint));
      return {
        ...input,
        id,
        status: "draft",
        revision: 1,
        kind: classifyQuestion(input.text, catalog),
      };
    });
    if (questions.length) await revise(tx, questions);
    return questions;
  }

  async function applyProposals(
    tx: Tx,
    proposals: Proposals,
    decision: Decision,
    market: string,
  ) {
    const [profile] = await tx
      .select()
      .from(siteProfiles)
      .where(matches(siteProfiles));
    const site = required(profile);
    if (decision.company) {
      await tx
        .update(siteProfiles)
        .set({
          company: proposals.company,
          description: proposals.description,
          editedAt: new Date(),
        })
        .where(matches(siteProfiles));
    }
    if (!decision.accepted.length) return { imported: 0 };
    const catalog = await context(tx, {
      ...site,
      company: decision.company ? proposals.company : site.company,
    });
    const inputs: QuestionInput[] = [];
    const find = <T extends { name: string }>(list: T[], name: string) =>
      list.find((item) => item.name.toLowerCase() === name.toLowerCase());
    async function ensureLabel(
      kind: "buyers" | "topics",
      name: string,
      evidence: string,
    ) {
      const existing = find(catalog[kind], name);
      if (existing) return existing.id;
      const created = await saveEntry(
        tx,
        kind === "buyers" ? buyers : topics,
        null,
        name,
        { evidence },
      );
      catalog[kind].push(created);
      return created.id;
    }
    for (const index of decision.accepted) {
      const item = required(proposals.items[index]);
      const { product, buyer, topic, competitor, evidence } = item;
      const draft = {
        text: item.question,
        language: "en",
        market,
        track: "monitoring",
        journey: "consideration",
        intent: "Evaluate options",
        evidence,
        constraints: "",
        targetUrl: site.url,
      } as const;
      if (proposals.variation) {
        const { productId, buyerId, topicId } = proposals.variation;
        inputs.push({
          ...draft,
          productId,
          buyerId,
          topicId,
          source: "variant",
          specificity: item.specificity,
        });
        continue;
      }
      let offering = find(catalog.products, product);
      if (!offering) {
        if (catalog.products.length >= 20)
          throw new WorkspaceError(409, "PRODUCT_LIMIT");
        const [created] = await tx
          .insert(products)
          .values({
            ...scope,
            name: product,
            position: catalog.products.length,
          })
          .returning({ id: products.id, name: products.name });
        offering = {
          ...required(created),
          aliases: [],
          exclusions: [],
          evidence,
        };
        catalog.products.push(offering);
        await tx.insert(productAliases).values({
          ...scope,
          productId: offering.id,
          data: { aliases: [], exclusions: [], evidence },
        });
      }
      if (competitor && !find(catalog.competitors, competitor)) {
        catalog.competitors.push(
          await saveEntry(tx, competitors, null, competitor, {
            aliases: [],
            exclusions: [],
            domains: [],
            confirmed: false,
            evidence,
          }),
        );
      }
      inputs.push({
        ...draft,
        productId: offering.id,
        buyerId: await ensureLabel("buyers", buyer, evidence),
        topicId: await ensureLabel("topics", topic, evidence),
        source: "onboarding",
      });
    }
    return { imported: (await insert(tx, catalog, inputs)).length };
  }

  function create(input: QuestionInput) {
    return access("write", async (tx, site) => {
      const [question] = await insert(tx, await context(tx, site), [input]);
      if (!question) throw new WorkspaceError(409, "DUPLICATE_QUESTION");
      return question;
    });
  }

  function importQuestions(inputs: QuestionInput[]) {
    return access("write", async (tx, site) => {
      const saved = await insert(
        tx,
        await context(tx, site),
        inputs.map((q) => ({ ...q, source: "csv" })),
      );
      return {
        imported: saved.length,
        duplicates: inputs.length - saved.length,
      };
    });
  }

  function edit(id: string, { revision, ...input }: QuestionEdit) {
    return access("write", async (tx, site) => {
      const catalog = await context(tx, site);
      const previous = required((await current(tx, catalog, [id]))[0]);
      unchanged(previous, revision);
      references(catalog, input);
      const key = fingerprint(input);
      const [match] = await tx
        .select({ id: prompts.id })
        .from(prompts)
        .where(and(matches(prompts), eq(prompts.fingerprint, key)));
      if (match && match.id !== id)
        throw new WorkspaceError(409, "DUPLICATE_QUESTION");
      const question: Question = {
        ...input,
        id,
        revision: revision + 1,
        source: previous.source,
        status: "draft",
        kind: classifyQuestion(input.text, catalog),
      };
      await tx
        .update(prompts)
        .set({
          revision: question.revision,
          status: question.status,
          productId: question.productId,
          fingerprint: key,
        })
        .where(and(matches(prompts), eq(prompts.id, id)));
      await revise(tx, [question]);
      return question;
    });
  }

  function review({ items, status }: ReviewInput) {
    return access("write", async (tx, site) => {
      const ids = items.map((item) => item.id);
      const rows = await current(tx, await context(tx, site), ids);
      const lookup = new Map(rows.map((q) => [q.id, q]));
      for (const { id, revision } of items)
        unchanged(required(lookup.get(id)), revision);
      await tx
        .update(prompts)
        .set({ status })
        .where(and(matches(prompts), inArray(prompts.id, ids)));
      await record(
        tx,
        rows.map((q) => ({ ...q, status })),
      );
      return { updated: rows.length };
    });
  }

  function history(id: string) {
    return access("read", async (tx): Promise<Review[]> => {
      const rows = await tx
        .select({
          ...revisionFields,
          status: reviews.status,
          kind: reviews.kind,
          actorName: reviews.actorName,
          createdAt: reviews.createdAt,
        })
        .from(reviews)
        .innerJoin(revisions, joinRevision(reviews))
        .where(and(matches(reviews), eq(reviews.promptId, id)))
        .orderBy(desc(reviews.createdAt));
      required(rows[0]);
      return rows.map(({ actorName, createdAt, ...row }) => ({
        actorName,
        createdAt: createdAt.toISOString(),
        question: expandData(row),
      }));
    });
  }

  async function summaries(tx: Tx): Promise<SetSummary[]> {
    const rows = await tx
      .select({
        id: promptSets.id,
        actorName: promptSets.actorName,
        version: promptSets.version,
        createdAt: promptSets.createdAt,
        count: count(),
      })
      .from(promptSets)
      .innerJoin(
        setMembers,
        and(matches(setMembers), eq(setMembers.setId, promptSets.id)),
      )
      .where(matches(promptSets))
      .groupBy(promptSets.workspaceId, promptSets.projectId, promptSets.id)
      .orderBy(desc(promptSets.version));
    return rows.map((row) => ({
      ...row,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  function freeze() {
    return access("write", async (tx, site): Promise<QuestionSet> => {
      const catalog = await context(tx, site);
      catalog.competitors = catalog.competitors.filter(
        (rival) => rival.confirmed,
      );
      const questions = (await current(tx, catalog)).filter(
        (q) => q.status === "approved" && q.track === "monitoring",
      );
      if (!questions.length)
        throw new WorkspaceError(409, "NO_APPROVED_QUESTIONS");
      const [last] = await tx
        .select({ version: max(promptSets.version) })
        .from(promptSets)
        .where(matches(promptSets));
      const version = (last?.version ?? 0) + 1;
      const [set] = await tx
        .insert(promptSets)
        .values({ ...scope, ...stamp, version, context: catalog })
        .returning({ id: promptSets.id, createdAt: promptSets.createdAt });
      const { id, createdAt } = required(set);
      await tx.insert(setMembers).values(
        questions.map(({ id: promptId, revision, kind }) => ({
          ...scope,
          setId: id,
          promptId,
          revision,
          kind,
        })),
      );
      return {
        id,
        version,
        actorName: actor.name,
        count: questions.length,
        createdAt: createdAt.toISOString(),
        context: catalog,
        questions,
      };
    });
  }

  function getSet(id: string) {
    return access("read", async (tx): Promise<QuestionSet> => {
      const [set] = await tx
        .select()
        .from(promptSets)
        .where(and(matches(promptSets), eq(promptSets.id, id)));
      const { context, version, createdAt, actorName } = required(set);
      const rows = await tx
        .select({ ...revisionFields, kind: setMembers.kind })
        .from(setMembers)
        .innerJoin(revisions, joinRevision(setMembers))
        .innerJoin(
          prompts,
          and(matches(prompts), eq(prompts.id, setMembers.promptId)),
        )
        .where(and(matches(setMembers), eq(setMembers.setId, id)))
        .orderBy(desc(prompts.createdAt), prompts.id);
      const questions = rows.map((row) => ({
        ...expandData(row),
        status: "approved" as const,
      }));
      return {
        id,
        version,
        createdAt: createdAt.toISOString(),
        actorName,
        context,
        count: rows.length,
        questions,
      };
    });
  }

  function get() {
    return access("read", async (tx, site): Promise<LibraryState> => {
      const catalog = await context(tx, site);
      return {
        ...catalog,
        prompts: await current(tx, catalog),
        sets: await summaries(tx),
        views: await views(tx),
      };
    });
  }
  async function currentCatalog(tx: Tx) {
    const [site] = await tx
      .select()
      .from(siteProfiles)
      .where(matches(siteProfiles));
    return context(tx, required(site));
  }
  return {
    get,
    currentCatalog,
    reportQuestions: async (tx: Tx, ids: string[] | undefined) =>
      current(tx, await currentCatalog(tx), ids),
    products: () => access("read", offerings),
    buyers: () => access("read", (tx) => entries(tx, buyers)),
    topics: () => access("read", (tx) => entries(tx, topics)),
    competitors: () => access("read", (tx) => entries(tx, competitors)),
    prompts: () =>
      access("read", async (tx, site) => current(tx, await context(tx, site))),
    sets: () => access("read", summaries),
    views: () => access("read", views),
    saveLabel,
    saveRival,
    saveView,
    deleteView,
    saveProduct,
    create,
    edit,
    applyProposals,
    importQuestions,
    review,
    history,
    freeze,
    getSet,
  };
}
