import { resourceId } from "@repo/contracts";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Brand } from "../brand";
import { account } from "../dashboard/api";
import { StartWebsite } from "./start-website";

export const metadata = {
  title: "Set up your website | Pedicule",
  robots: { index: false },
};

export default async function Start({
  searchParams,
}: {
  searchParams: Promise<{ workspace?: string }>;
}) {
  const { workspace } = await searchParams;
  if (workspace && !resourceId.safeParse(workspace).success) notFound();
  const user = await account();
  const back = user
    ? "/dashboard" + (workspace ? "?workspace=" + workspace : "")
    : "/";
  return (
    <main className="mx-auto flex min-h-svh max-w-md flex-col justify-center gap-8 px-5 py-12">
      <Link href={back} className="w-fit" prefetch={false}>
        <Brand />
      </Link>
      <StartWebsite signedIn={!!user} workspaceId={workspace} />
      <Link
        href={back}
        className="w-fit text-sm text-muted-foreground hover:text-foreground"
        prefetch={false}
      >
        {user ? "Back to projects" : "Back to home"}
      </Link>
    </main>
  );
}
