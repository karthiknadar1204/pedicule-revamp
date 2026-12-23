export class GithubError extends Error {
  constructor(
    readonly code:
      | "GITHUB_ACCESS"
      | "GITHUB_UNAVAILABLE"
      | "GITHUB_CHANGED"
      | "GITHUB_READ_ONLY"
      | "GITHUB_UNSAFE"
      | "GITHUB_TOO_LARGE",
    readonly status?: number,
  ) {
    super(code);
  }
}

type Endpoint = "installation" | "resource" | "oauth";

export function failure(endpoint: Endpoint, status: number) {
  if (endpoint === "installation" && (status === 404 || status === 410))
    return new GithubError("GITHUB_ACCESS");
  if (endpoint === "oauth" && (status === 400 || status === 401))
    return new GithubError("GITHUB_ACCESS");
  return new GithubError("GITHUB_UNAVAILABLE", status);
}

export async function readJson(
  endpoint: Endpoint,
  pending: Promise<Response>,
): Promise<unknown> {
  try {
    const response = await pending;
    if (!response.ok) {
      await response.body?.cancel();
      throw failure(endpoint, response.status);
    }
    return await response.json();
  } catch (error) {
    if (error instanceof GithubError) throw error;
    throw new GithubError("GITHUB_UNAVAILABLE");
  }
}
