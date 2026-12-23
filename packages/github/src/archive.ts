import { GithubError } from "./http";

const archiveLimit = 96 * 1024 * 1024;

export function downloadLocation(
  location: string | null,
  fullName: string,
  sha: string,
) {
  const url = location && URL.parse(location);
  if (
    !url ||
    url.origin !== "https://codeload.github.com" ||
    url.username ||
    url.password ||
    url.hash ||
    !["legacy.tar.gz", "tar.gz"].some(
      (folder) => url.pathname === "/" + fullName + "/" + folder + "/" + sha,
    )
  )
    throw new GithubError("GITHUB_UNSAFE");
  return url;
}

export async function archiveBytes(response: Response) {
  if (!response.ok || !response.body)
    throw new GithubError("GITHUB_UNAVAILABLE");
  if (Number(response.headers.get("content-length")) > archiveLimit) {
    await response.body.cancel();
    throw new GithubError("GITHUB_TOO_LARGE");
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body.getReader();
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    size += chunk.value.byteLength;
    if (size > archiveLimit) {
      await reader.cancel();
      throw new GithubError("GITHUB_TOO_LARGE");
    }
    chunks.push(chunk.value);
  }
  const data = Buffer.concat(chunks, size);
  if (data[0] !== 31 || data[1] !== 139 || data[2] !== 8)
    throw new GithubError("GITHUB_UNSAFE");
  return data;
}

export async function downloadArchive(
  token: string,
  fullName: string,
  sha: string,
): Promise<Uint8Array> {
  try {
    const signal = AbortSignal.timeout(60000);
    const response = await fetch(
      "https://api.github.com/repos/" + fullName + "/tarball/" + sha,
      {
        headers: {
          Authorization: "Bearer " + token,
          "User-Agent": "Pedicule",
          Accept: "application/vnd.github+json",
        },
        redirect: "manual",
        signal,
      },
    );
    await response.body?.cancel();
    if (response.status !== 302) throw new GithubError("GITHUB_UNAVAILABLE");
    const location = downloadLocation(
      response.headers.get("location"),
      fullName,
      sha,
    );
    return await archiveBytes(
      await fetch(location, { redirect: "error", signal }),
    );
  } catch (error) {
    if (error instanceof GithubError) throw error;
    throw new GithubError("GITHUB_UNAVAILABLE");
  }
}
