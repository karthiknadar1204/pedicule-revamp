export const workspacesPath = "/api/v1/workspaces";

export function portfolio(workspaceId: string) {
  return `/dashboard?workspace=${encodeURIComponent(workspaceId)}`;
}

export function workspacePath(workspaceId: string) {
  return `${workspacesPath}/${encodeURIComponent(workspaceId)}`;
}

export function distinguishNames<T extends { id: string; name: string }>(
  items: T[],
) {
  const counts = new Map<string, number>();
  for (const { name } of items) counts.set(name, (counts.get(name) ?? 0) + 1);
  return items.map((item) =>
    counts.get(item.name) === 1
      ? item
      : {
          ...item,
          name: `${item.name} (${item.id.slice(0, 8)})`,
        },
  );
}
