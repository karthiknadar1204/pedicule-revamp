import { agent37, discardAgent37 } from "./agent37";
import {
  cleanupSandbox,
  previewSite,
  runPreview,
  PreviewError,
  type PreviewCapture,
  type PreviewInput,
} from "./index";

type Env = Record<string, string | undefined>;

function agentKey(env: Env) {
  const backend = env.PUBLICATION_SANDBOX;
  if (
    backend === "docker" ||
    (backend === undefined &&
      [undefined, "development", "test"].includes(env.NODE_ENV))
  )
    return null;
  const key = env.AGENT37_API_KEY?.trim();
  if (backend === "agent37" && key) return key;
  throw new PreviewError("SANDBOX_UNAVAILABLE");
}

export async function buildPreview(
  input: PreviewInput,
  env: Env,
): Promise<PreviewCapture[]> {
  const key = agentKey(env);
  if (!key) return previewSite(input);
  const remote = await agent37(input.id, key);
  try {
    return await runPreview(input, remote.docker);
  } finally {
    await remote.close();
  }
}

export async function discardPreview(id: string, env: Env) {
  const key = agentKey(env);
  if (!key) return cleanupSandbox(id);
  await discardAgent37(id, key);
}
