import type {
  Proposal,
  ReportRecord,
  ResearchCandidate,
  ResearchSignal,
} from "@repo/contracts";
import { sql } from "drizzle-orm";
import { insightPeriod, samples } from "./detect-insights";
import { currentInsights } from "./insights";
import type { ProviderScope } from "./provider-targets";
import { reportDays } from "./report-records";
import { similar, terms } from "./research-choices-math";
import type { Tx } from "./tenant";

type Question = {
  id: string;
  revision: number;
  productId: string;
  company: string;
  text: string;
  topic: string;
  intent: string;
};
type Answer = Awaited<ReturnType<typeof samples>>[number];
type Evidence = { subjects: Set<string>[]; signals: ResearchSignal[] };

async function activeQuestions(
  tx: Tx,
  { workspaceId, projectId }: ProviderScope,
) {
  const result = await tx.execute<Question>(sql`
    select p.id,p.revision,p.product_id as "productId",s.company,t.name as topic,
      r.data->>'text' as text,r.data->>'intent' as intent
    from prompts p
    join site_profiles s using(workspace_id,project_id)
    join prompt_revisions r on (r.workspace_id,r.project_id,r.prompt_id,r.revision)=(p.workspace_id,p.project_id,p.id,p.revision)
    join topics t on (t.workspace_id,t.project_id,t.id)=(r.workspace_id,r.project_id,r.topic_id)
    where p.workspace_id=${workspaceId} and p.project_id=${projectId}
      and s.reviewed and p.status='approved' and r.data->>'track'='monitoring'
      and r.data->>'productId'=p.product_id::text
      and split_part(lower(r.data->>'language'),'-',1)=split_part(lower(s.language),'-',1)
    order by p.created_at,p.id`);
  return result.rows;
}

async function answersFor(tx: Tx, scope: ProviderScope, questions: Question[]) {
  if (!questions.length) return [];
  const current = new Map(questions.map((q) => [q.id, q]));
  const unique = new Map<string, ReportRecord>();
  const period = await insightPeriod(tx, scope);
  const days = await reportDays(tx, scope, period, true);
  for (const row of days.flatMap((day) => day.records)) {
    if (!row.answered || !row.answerId || row.track !== "monitoring") continue;
    const q = current.get(row.promptId);
    if (
      q &&
      q.revision === row.revision &&
      q.productId === row.productId &&
      q.company === row.company
    )
      unique.set(row.answerId, row);
  }
  const records = await samples(tx, scope, [...unique.values()]);
  return records.filter((row) => !row.unresolved).reverse();
}

function questionEvidence(
  q: Question,
  answers: Answer[],
  confirmed: Set<string>,
): Evidence {
  const groups = new Map<string, Answer[]>();
  function add(key: string, row: Answer) {
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  for (const row of answers) {
    if (!row.mentions) add("missing_brand", row);
    if (row.citations && !row.owned) add("missing_citation", row);
    for (const assessment of row.assessments ?? []) {
      const { name, recommended } = assessment;
      if (
        recommended &&
        confirmed.has(name) &&
        row.rivals.includes(name) &&
        row.names.includes(name)
      )
        add("competitor:" + name, row);
    }
  }
  const signals: ResearchSignal[] = [
    {
      kind: "question",
      text: q.text,
      questionId: q.id,
      answerId: answers[0]?.answerId ?? null,
      insightId: null,
    },
  ];
  for (const [key, proof] of groups) {
    const kind =
      key === "missing_brand" || key === "missing_citation"
        ? key
        : "competitor";
    const subject =
      kind === "competitor" ? key.slice("competitor:".length) : q.company;
    const markets = [...new Set(proof.map((row) => row.market))].sort();
    signals.push({
      kind,
      questionId: q.id,
      answerId: proof[0]!.answerId,
      insightId: null,
      text: `${subject} · ${proof.length} ${proof.length === 1 ? "answer" : "answers"} · ${markets.join(", ")}`,
    });
  }
  return { subjects: [q.text, q.topic, q.intent].map(terms), signals };
}

function attachInsights(
  index: Map<string, Evidence>,
  proposals: Proposal[],
  answers: Answer[],
  questions: Question[],
) {
  const valid = new Map(answers.map((row) => [row.answerId, row]));
  const prompts = new Map(questions.map((q) => [q.id, q]));
  for (const proposal of proposals) {
    if (proposal.status === "dismissed" || proposal.status === "duplicate")
      continue;
    const subjects: Set<string>[] = [];
    const linked = new Set<string>();
    for (const finding of proposal.findings) {
      if (finding.rule === "data_quality") continue;
      for (const entry of finding.evidence) {
        if (entry.kind === "keyword") subjects.push(terms(entry.label));
        const row = entry.answerId ? valid.get(entry.answerId) : null;
        if (
          entry.answerId &&
          (!row ||
            (entry.analysisRevision != null &&
              entry.analysisRevision !== row.analysisRevision))
        )
          continue;
        const prompt = prompts.get(entry.promptId ?? row?.promptId ?? "");
        if (
          !prompt ||
          (row && prompt.id !== row.promptId) ||
          (entry.revision != null && entry.revision !== prompt.revision)
        )
          continue;
        linked.add(prompt.id);
      }
    }
    const signal: ResearchSignal = {
      kind: "insight",
      text: proposal.title,
      insightId: proposal.id,
      questionId: null,
      answerId: null,
    };
    for (const id of linked)
      index.get(id)?.signals.push({ ...signal, questionId: id });
    if (subjects.length)
      index.set(proposal.id, { subjects, signals: [signal] });
  }
}

function relevant(query: Set<string>, subject: Set<string>) {
  return (
    similar(query, subject) ||
    (query.size > 1 && [...query].every((word) => subject.has(word)))
  );
}

function signalsFor(candidate: ResearchCandidate, index: Evidence[]) {
  const keyword = terms(candidate.keyword);
  const cluster = terms(candidate.cluster ?? "");
  const linked = new Set<string>();
  const signals: ResearchSignal[] = [];
  for (const group of index) {
    if (
      !group.subjects.some(
        (subject) => relevant(keyword, subject) || relevant(cluster, subject),
      )
    )
      continue;
    for (const signal of group.signals) {
      if (signal.insightId && linked.has(signal.insightId)) continue;
      if (signal.insightId) linked.add(signal.insightId);
      signals.push(signal);
    }
  }
  return signals;
}

export async function prioritize(
  tx: Tx,
  scope: ProviderScope,
  candidates: ResearchCandidate[],
): Promise<ResearchCandidate[]> {
  if (!candidates.length) return [];
  const questions = await activeQuestions(tx, scope);
  const answers = await answersFor(tx, scope, questions);
  const rivals = await tx.execute<{ name: string }>(sql`
    select name from competitors
    where workspace_id=${scope.workspaceId} and project_id=${scope.projectId}
      and data->>'confirmed'='true'`);
  const confirmed = new Set(rivals.rows.map((row) => row.name));
  const index = new Map<string, Evidence>();
  for (const q of questions) {
    index.set(
      q.id,
      questionEvidence(
        q,
        answers.filter((row) => row.promptId === q.id),
        confirmed,
      ),
    );
  }
  const { proposals } = await currentInsights(tx, scope);
  attachInsights(index, proposals, answers, questions);
  const evidence = [...index.values()];
  const result: ResearchCandidate[] = candidates.map((row) => ({
    ...row,
    priority: null,
    signals: signalsFor(row, evidence),
  }));
  const order = result
    .filter((row) => row.rank !== null)
    .map((row) => ({
      row,
      count: new Set(row.signals.map((signal) => signal.kind)).size,
    }));
  order.sort((a, b) => b.count - a.count || a.row.rank! - b.row.rank!);
  for (const [index, { row }] of order.entries()) row.priority = index + 1;
  return result;
}
