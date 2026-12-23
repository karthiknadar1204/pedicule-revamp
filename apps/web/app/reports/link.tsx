import { Bell } from "lucide-react";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { reportsPath } from "../insights/links";

export function ReportsLink({
  workspace,
  project,
}: {
  workspace: string;
  project: string;
}) {
  return (
    <Link
      prefetch={false}
      href={reportsPath(workspace, project)}
      className={buttonVariants({ variant: "outline" })}
    >
      <Bell aria-hidden />
      Reports &amp; alerts
    </Link>
  );
}
