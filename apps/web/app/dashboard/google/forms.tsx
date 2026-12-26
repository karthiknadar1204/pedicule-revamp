import {
  googleMatch,
  setupProperty,
  googleServiceName,
  type GoogleGrant,
  type GoogleProperty,
  type GoogleService,
} from "@repo/contracts";
import { useId, useState } from "react";
import {
  ArrowUpRight,
  ChartColumn,
  CircleUserRound,
  Globe,
  TriangleAlert,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
} from "@/components/ui/combobox";
import { DialogClose, DialogDescription } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { propertyName, serviceNames } from "./status";

export function AccessForm({
  initial,
  authorize,
  setupEnabled,
}: {
  initial: GoogleService[];
  setupEnabled: boolean;
  authorize: (services: GoogleService[], setupAccess: boolean) => void;
}) {
  const [services, setServices] = useState(initial);
  const [setupAccess, setSetupAccess] = useState(false);
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        authorize(
          services,
          setupEnabled && services.includes("search") && setupAccess,
        );
      }}
    >
      <DialogDescription>
        Choose which reports Pedicule can read. You’ll select the properties
        after signing in to Google.
      </DialogDescription>
      <div className="grid gap-2">
        {googleServiceName.options.map((service) => (
          <Label
            key={service}
            className="cursor-pointer gap-3 rounded-lg border p-3 leading-5 transition-colors hover:bg-muted has-data-checked:border-primary/70 has-data-checked:bg-primary/5"
          >
            <Checkbox
              aria-label={serviceNames[service]}
              checked={services.includes(service)}
              onCheckedChange={(checked) =>
                setServices(
                  checked
                    ? [...services, service]
                    : services.filter((s) => s !== service),
                )
              }
            />
            <span>
              <strong>{serviceNames[service]}</strong>
              <span className="block text-[13px] text-muted-foreground">
                {service === "search"
                  ? "Search queries, clicks and impressions"
                  : "Landing pages, traffic sources and key events"}
              </span>
            </span>
          </Label>
        ))}
      </div>
      {setupEnabled && services.includes("search") && (
        <Label className="cursor-pointer items-start gap-3 rounded-lg border p-3 leading-5">
          <Checkbox
            aria-label="Allow Search Console setup"
            checked={setupAccess}
            onCheckedChange={setSetupAccess}
          />
          <span>
            <strong>Allow Search Console setup</strong>
            <span className="block text-[13px] text-muted-foreground">
              Optional. Allow Google site verification, adding a property and
              submitting sitemaps. A separate confirmation is required to change
              a repository.
            </span>
          </span>
        </Label>
      )}
      <Button type="submit" disabled={!services.length}>
        Continue to Google <ArrowUpRight />
      </Button>
    </form>
  );
}

function propertyTitle(property: GoogleProperty) {
  return property.service === "search"
    ? property.id.replace(/^sc-domain:/, "")
    : property.name;
}

function PropertyDetails({ property }: { property: GoogleProperty }) {
  if (property.service === "search")
    return property.id.startsWith("sc-domain:")
      ? "Domain property"
      : "URL prefix";
  return (
    <>
      {property.siteUrl && (
        <span className="block wrap-anywhere">{property.siteUrl}</span>
      )}
      <span className="flex flex-wrap gap-x-3">
        <span>Property {property.id}</span>
        <span>Stream {property.streamId}</span>
      </span>
    </>
  );
}

export function PropertyForm({
  setup,
  accounts,
  grantId,
  properties,
  project,
  service,
  siteUrl,
  discover,
  link,
}: {
  setup: boolean;
  accounts: GoogleGrant[];
  grantId: string;
  properties: GoogleProperty[] | null;
  project: string;
  service: GoogleService;
  siteUrl: string | null;
  discover: (grantId: string) => void;
  link: (property: GoogleProperty) => void;
}) {
  const accountId = useId();
  const propertyId = useId();
  const [choice, setChoice] = useState<GoogleProperty | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const matches = (item: GoogleProperty) =>
    service === "search"
      ? !!siteUrl && setupProperty(siteUrl, item)
      : googleMatch(siteUrl, item);
  const exactFolder =
    service === "search" && !!siteUrl && new URL(siteUrl).pathname !== "/";
  const options = properties
    ?.filter((item) => (!setup && !exactFolder) || matches(item))
    .sort((a, b) => Number(matches(b)) - Number(matches(a)));
  const mismatch = choice && siteUrl && !matches(choice);
  const canLink = choice && (!mismatch || (!setup && confirmed));
  const Icon = service === "search" ? Globe : ChartColumn;
  return (
    <form
      className="grid min-w-0 grid-cols-1 gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (choice && canLink) link(choice);
      }}
    >
      <DialogDescription className="-mt-2 text-[13px]">
        {serviceNames[service]} for{" "}
        <strong className="text-foreground">{project}</strong>
        {siteUrl && <> · {setup ? siteUrl : new URL(siteUrl).hostname}</>}
      </DialogDescription>
      <div className="grid min-w-0 grid-cols-1 gap-2">
        <Label htmlFor={accountId}>Google account</Label>
        <Select
          items={accounts.map(({ id, email }) => ({ value: id, label: email }))}
          value={grantId}
          onValueChange={(id) => {
            if (id && id !== grantId) discover(id);
          }}
        >
          <SelectTrigger
            id={accountId}
            className="w-full min-w-0 gap-2 data-[size=default]:h-9"
          >
            <CircleUserRound aria-hidden className="text-muted-foreground" />
            <SelectValue className="min-w-0 truncate" />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectGroup>
              {accounts.map((account) => (
                <SelectItem
                  value={account.id}
                  key={account.id}
                  className="cursor-pointer py-2"
                >
                  <span className="whitespace-normal wrap-anywhere">
                    {account.email}
                  </span>
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>
      {options &&
        (options.length ? (
          <>
            <div className="grid min-w-0 grid-cols-1 gap-2">
              <Label htmlFor={propertyId}>Property</Label>
              <Combobox<GoogleProperty>
                items={options}
                itemToStringLabel={propertyName}
                value={choice}
                onValueChange={(property) => {
                  setChoice(property);
                  setConfirmed(false);
                }}
                autoHighlight
              >
                <ComboboxTrigger
                  id={propertyId}
                  render={<Button variant="outline" type="button" />}
                  className="h-9 w-full min-w-0 gap-2 text-sm font-normal data-placeholder:text-muted-foreground"
                >
                  <Icon aria-hidden className="text-muted-foreground" />
                  <span className="flex-1 truncate text-left">
                    {choice ? propertyTitle(choice) : "Select a property"}
                  </span>
                </ComboboxTrigger>
                <ComboboxContent className="min-w-0 shadow-xl">
                  <ComboboxInput
                    aria-label="Search properties"
                    placeholder={
                      service === "search"
                        ? "Search by domain or URL"
                        : "Search by name, URL or ID"
                    }
                    showTrigger={false}
                  />
                  <ComboboxEmpty>No matching properties</ComboboxEmpty>
                  <ComboboxList>
                    {(property: GoogleProperty) => (
                      <ComboboxItem
                        key={property.streamId ?? property.id}
                        value={property}
                        className="cursor-pointer py-2 pl-2"
                      >
                        <span className="grid min-w-0 flex-1 gap-1 wrap-anywhere">
                          <span className="flex flex-wrap items-center gap-x-2 font-medium">
                            {propertyTitle(property)}
                            {matches(property) && (
                              <Badge
                                variant="secondary"
                                className="text-chart-3"
                              >
                                Suggested
                              </Badge>
                            )}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            <PropertyDetails property={property} />
                          </span>
                        </span>
                      </ComboboxItem>
                    )}
                  </ComboboxList>
                </ComboboxContent>
              </Combobox>
              {choice && (
                <div className="grid gap-1 text-xs text-muted-foreground">
                  <PropertyDetails property={choice} />
                  <span>{choice.timeZone}</span>
                </div>
              )}
            </div>
            {mismatch ? (
              <Label className="cursor-pointer items-start gap-2.5 rounded-lg border border-chart-4/25 bg-chart-4/5 p-3 text-[13px] font-normal leading-5">
                <Checkbox
                  className="mt-0.5"
                  checked={confirmed}
                  onCheckedChange={setConfirmed}
                  required
                />
                <span>
                  The address differs from this website. I confirm this property
                  belongs to {project}.
                </span>
              </Label>
            ) : siteUrl && !options.some(matches) ? (
              <p
                className="flex items-start gap-2 text-[13px] text-chart-4"
                role="status"
              >
                <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                No {service === "analytics"
                  ? "web stream"
                  : "property"} matches {new URL(siteUrl).hostname}. Check the
                Google account before linking.
              </p>
            ) : (
              <p className="text-[13px] text-muted-foreground">
                Project members can view reports after the first import. Data
                refreshes daily.
              </p>
            )}
            <div className="flex justify-end gap-2 border-t pt-4">
              <DialogClose render={<Button type="button" variant="outline" />}>
                Cancel
              </DialogClose>
              <Button type="submit" disabled={!canLink}>
                Link property
              </Button>
            </div>
          </>
        ) : (
          <p role="status" className="text-sm text-muted-foreground">
            No {setup ? "matching" : "accessible"} {serviceNames[service]}{" "}
            {service === "analytics" ? "web streams" : "properties"} found.
            Check your access or connect another account.
          </p>
        ))}
    </form>
  );
}

export function RevokeAccess({
  grant,
  confirm,
}: {
  grant: GoogleGrant;
  confirm: () => void;
}) {
  return (
    <>
      <p>
        Revoke Pedicule’s reporting access for <strong>{grant.email}</strong>?
      </p>
      {grant.affected.length > 0 && (
        <>
          <p>Imports will stop for all of these connections.</p>
          <ul className="divide-y rounded-lg border px-3 text-[13px]">
            {grant.affected.map((item) => (
              <li className="py-2" key={item.linkId}>
                <strong>{item.projectName}</strong> ·{" "}
                {serviceNames[item.service]}
              </li>
            ))}
          </ul>
        </>
      )}
      <Button variant="destructive" onClick={confirm}>
        Revoke Google access
      </Button>
    </>
  );
}
