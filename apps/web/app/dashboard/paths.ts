export const workspacesPath = "/api/v1/workspaces";

export function portfolio(workspaceId: string) {
  return `/dashboard?workspace=${encodeURIComponent(workspaceId)}`;
}

export function workspacePath(workspaceId: string) {
  return `${workspacesPath}/${encodeURIComponent(workspaceId)}`;
}
