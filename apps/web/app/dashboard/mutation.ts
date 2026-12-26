import { useState, useTransition } from "react";

async function write(
  path: string,
  method: "POST" | "PATCH" | "DELETE",
  data?: object,
  errors?: Record<string, string>,
) {
  const response = await fetch(path, {
    method,
    headers: data && { "Content-Type": "application/json" },
    body: JSON.stringify(data),
    redirect: "error",
  });
  if (response.status === 401) {
    window.location.reload();
    throw new Error("Please sign in again.");
  }
  if (response.status === 403 || response.status === 404) {
    throw new Error(
      "You no longer have access. Refresh the page to see your workspaces.",
    );
  }
  if (!response.ok && errors) {
    const problem = await response.json().catch(() => null);
    const message = errors[problem?.code];
    if (typeof message === "string") throw new Error(message);
  }
  if (response.status === 409) {
    throw new Error(
      "This change conflicts with the current record. Refresh and try again.",
    );
  }
  if (response.status === 400)
    throw new Error("Check the details and try again.");
  if (!response.ok)
    throw new Error("Could not save this change. Please try again.");
  return response;
}

export function useMutation() {
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  function run(action: (send: typeof write) => Promise<void>) {
    setError("");
    start(async () => {
      try {
        await action(write);
      } catch (cause) {
        setError(
          cause instanceof Error && !(cause instanceof TypeError)
            ? cause.message
            : "Could not connect. Check your connection and try again.",
        );
      }
    });
  }
  return { run, pending, error, clearError: () => setError("") };
}
