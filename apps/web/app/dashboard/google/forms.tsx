import {
  googleMatch,
  googleServiceName,
  type GoogleGrant,
  type GoogleProperty,
  type GoogleService,
} from "@repo/contracts";
import { useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { propertyName, serviceNames } from "./status";

export function AccessForm({
  initial,
  authorize,
}: {
  initial: GoogleService[];
  authorize: (services: GoogleService[]) => void;
}) {
  const [services, setServices] = useState(initial);
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        authorize(services);
      }}
    >
      <p>
        Choose what Pedicule can read. After signing in to Google, select the
        properties you want to share with this project.
      </p>
      <div className="grid gap-2">
        {googleServiceName.options.map((service) => (
          <label
            key={service}
            className="flex cursor-pointer items-center gap-3 rounded-lg border p-3 hover:bg-muted"
          >
            <input
              type="checkbox"
              aria-label={serviceNames[service]}
              checked={services.includes(service)}
              onChange={(event) =>
                setServices(
                  event.target.checked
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
          </label>
        ))}
      </div>
      <Button type="submit" disabled={!services.length}>
        Continue to Google <ArrowUpRight />
      </Button>
    </form>
  );
}

export function PropertyForm({
  accounts,
  grantId,
  properties,
  project,
  service,
  siteUrl,
  discover,
  link,
}: {
  accounts: GoogleGrant[];
  grantId: string;
  properties: GoogleProperty[] | null;
  project: string;
  service: GoogleService;
  siteUrl: string | null;
  discover: (grantId: string) => void;
  link: (property: GoogleProperty) => void;
}) {
  const [selected, setSelected] = useState("");
  const options = properties
    ?.map((property) => ({
      property,
      match: googleMatch(siteUrl, property),
    }))
    .sort((a, b) => Number(b.match) - Number(a.match));
  const choice = selected && options ? options[Number(selected)] : null;
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (choice) link(choice.property);
      }}
    >
      <p>
        Choose a {serviceNames[service]} property for <strong>{project}</strong>
        {siteUrl && <> ({siteUrl})</>}.
      </p>
      <label className="grid gap-1.5">
        Google account
        <select
          aria-label="Google account"
          value={grantId}
          onChange={(e) => discover(e.target.value)}
        >
          {accounts.map((account) => (
            <option value={account.id} key={account.id}>
              {account.email}
            </option>
          ))}
        </select>
      </label>
      {options &&
        (options.length ? (
          <>
            {siteUrl && !options.some(({ match }) => match) && (
              <p className="text-[13px] text-chart-4" role="status">
                No {service === "analytics" ? "web stream" : "property"} matches{" "}
                {new URL(siteUrl).hostname}. Check the Google account before
                linking a different address.
              </p>
            )}
            <label className="grid gap-1.5">
              Property
              <select
                aria-label="Property"
                required
                value={selected}
                onChange={(e) => setSelected(e.target.value)}
              >
                <option value="" disabled>
                  Select a property
                </option>
                {options.map(({ property, match }, i) => (
                  <option key={i} value={i}>
                    {match && "Suggested · "}
                    {propertyName(property)}
                  </option>
                ))}
              </select>
            </label>
            {choice && (
              <div className="grid gap-2 text-[13px]">
                <p>
                  {propertyName(choice.property)} · {choice.property.timeZone}
                </p>
                {!choice.match && siteUrl && (
                  <label
                    className="flex items-start gap-2 text-chart-4"
                    key={selected}
                  >
                    <input type="checkbox" required className="mt-1" />
                    The address differs from this website. I confirm this
                    property belongs to {project}.
                  </label>
                )}
                <p className="text-muted-foreground">
                  Linking starts daily imports. Project members can view the
                  reports.
                </p>
              </div>
            )}
            <Button type="submit" disabled={!choice}>
              Link property
            </Button>
          </>
        ) : (
          <p>
            No accessible {serviceNames[service]}{" "}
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
