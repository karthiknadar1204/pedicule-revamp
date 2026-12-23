import type {
  GoogleFailure,
  GoogleLink,
  GoogleProperty,
} from "@repo/contracts";
import { LoaderCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { periodName } from "../../insights/links";
import { localDate } from "../providers/format";

export const serviceNames = {
  search: "Search Console",
  analytics: "Google Analytics 4",
};
export const failureText = {
  reconnect: "Reconnect the Google account to resume imports.",
  forbidden: "Check that this Google account still has access to the property.",
  quota: "Google’s request limit was reached. The import will retry later.",
  retry: "Google is temporarily unavailable. The import will retry later.",
  invalid: "Check the property and its permissions before syncing again.",
} satisfies Record<GoogleFailure, string>;

export function propertyName(property: GoogleProperty) {
  if (property.service === "search") return property.id;
  return [
    property.name,
    property.id,
    property.siteUrl,
    property.streamId && "Stream " + property.streamId,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function importing(link: GoogleLink) {
  return link.status === "syncing" || link.status === "queued";
}

const labels = {
  queued: "Queued",
  syncing: "Syncing",
  ready: "Synced",
  failed: "Needs attention",
};

export function SyncStatus({ link }: { link: GoogleLink }) {
  return (
    <Badge
      variant="secondary"
      className={
        link.status === "ready"
          ? "text-chart-3"
          : link.status === "failed"
            ? "text-chart-4"
            : ""
      }
    >
      {importing(link) && (
        <LoaderCircle className="motion-safe:animate-spin" aria-hidden />
      )}
      {labels[link.status]}
    </Badge>
  );
}

export function SyncDetails({ link }: { link: GoogleLink }) {
  const zone = link.property.timeZone;
  return (
    <div className="grid gap-1 text-[13px] text-muted-foreground">
      <p>
        {link.from && link.to && periodName(link.from, link.to) + " · "}
        {zone}
      </p>
      {link.lastSyncedAt && (
        <p>
          Last sync{" "}
          <time dateTime={link.lastSyncedAt}>
            {localDate(link.lastSyncedAt, zone)}
          </time>
        </p>
      )}
      {link.error && <p className="text-chart-4">{failureText[link.error]}</p>}
      {link.limited && (
        <p className="text-chart-4">
          Google may have limited the data for this property.
        </p>
      )}
    </div>
  );
}
