import {
  executionModels,
  isRouter,
  routerModel,
  type ProviderConnection,
  type ProviderState,
} from "@repo/contracts";
import { useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { Actions } from ".";
import { suppliers, time } from "./format";
import ui from "../workspace.module.css";
import styles from "../library/library.module.css";

export function ConnectionPicker({
  connections,
  value,
  onChange,
}: {
  connections: ProviderConnection[];
  value: string;
  onChange: (value: string) => void;
}) {
  const options = connections.map((key) => ({
    value: key.id,
    label: suppliers[key.supplier] + " · " + key.masked,
  }));
  return (
    <div className="grid min-w-0 gap-2">
      <Label htmlFor="project-connection">Verified connection</Label>
      <Select
        items={options}
        value={value || null}
        onValueChange={(id) => id && onChange(id)}
      >
        <SelectTrigger id="project-connection" className="w-full">
          <SelectValue placeholder="Choose a key" />
        </SelectTrigger>
        <SelectContent>
          {options.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export type KeyAction =
  | { type: "Add connection" }
  | {
      type: "Rotate key" | "Verify key" | "Revoke key";
      connection: ProviderConnection;
    };

const options = Object.entries(suppliers).map(([value, label]) => ({
  value,
  label,
}));

const statuses = {
  verified: "Verified",
  unverified: "Unverified",
  revoked: "Revoked",
};

export function Connections({
  state,
  open,
}: {
  state: ProviderState;
  open: Actions["open"];
}) {
  return (
    <>
      <div className={ui.row}>
        <h2>Project keys</h2>
        <Button
          disabled={!state.vaultReady}
          onClick={() => open({ type: "Add connection" })}
        >
          Add connection
        </Button>
      </div>
      <p>
        Keys are encrypted and scoped to this project. Verify access before
        using a key. For routers, verify each model you want to use.
      </p>
      {!state.vaultReady && (
        <p role="alert">Encrypted key storage is unavailable.</p>
      )}
      {!state.connections.length && (
        <div className={styles.welcome}>
          <h2>No connections yet</h2>
          <p>
            Connect your provider account to get started. Your provider handles
            billing directly.
          </p>
        </div>
      )}
      {state.connections.map((connection) => (
        <section key={connection.id} className={styles.card}>
          <div>
            <div className={ui.buttons}>
              <strong>
                {suppliers[connection.supplier]} · {connection.masked}
              </strong>
              <span
                className={
                  connection.status === "verified" ? styles.good : styles.badge
                }
              >
                {statuses[connection.status]}
              </span>
            </div>
            <p>
              Version {connection.version} · Updated{" "}
              {time(connection.updatedAt)}
            </p>
            {connection.verifiedModels.length > 0 &&
              (connection.supplier === "dataforseo" ? (
                <p>DataForSEO account verified.</p>
              ) : (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {connection.verifiedModels
                    .filter((model) => !model.startsWith("search:"))
                    .map((model) => {
                      const details = executionModels.find(
                        (item) =>
                          item.model === model &&
                          item.supplier === connection.supplier,
                      );
                      return (
                        <Badge
                          key={model}
                          title={model}
                          variant="secondary"
                          className="h-auto max-w-full wrap-anywhere whitespace-normal"
                        >
                          {details?.label ?? model}
                          {connection.verifiedModels.includes(
                            "search:" + model,
                          ) && " + web"}
                        </Badge>
                      );
                    })}
                </div>
              ))}
          </div>
          {connection.status !== "revoked" && (
            <div className={ui.buttons}>
              <Button
                variant="outline"
                disabled={!state.vaultReady}
                onClick={() => open({ type: "Verify key", connection })}
              >
                Verify
              </Button>
              <Button
                variant="outline"
                disabled={!state.vaultReady}
                onClick={() => open({ type: "Rotate key", connection })}
              >
                Rotate
              </Button>
              <Button
                variant="destructive"
                onClick={() => open({ type: "Revoke key", connection })}
              >
                Revoke
              </Button>
            </div>
          )}
        </section>
      ))}
    </>
  );
}

export function ConnectionForm({
  action,
  targets,
  save,
}: {
  action: KeyAction;
  targets: ProviderState["targets"];
  save: Actions["save"];
}) {
  const input = useRef<HTMLInputElement>(null);
  const connection = "connection" in action ? action.connection : null;
  const path = "/connections/" + connection?.id;
  const [supplier, setSupplier] = useState<string>(
    connection?.supplier ?? "openai",
  );
  const collector = supplier === "dataforseo";
  const routed = connection && isRouter(supplier);
  const choices = targets.filter(
    (t) => t.supplier === supplier && t.channel === "router",
  );
  const [selected, setSelected] = useState<string>();
  const target =
    choices.find((t) => t.id === selected) ??
    choices.find((t) => !t.search && t.model === routerModel) ??
    choices.find((t) => !t.search);
  const proof = routed && target ? { targetId: target.id } : {};
  const items = choices.map((t) => ({ value: t.id, label: t.assistant }));
  const validation =
    supplier === "typesafe" ? (
      <p>
        Check access to Jev with a model list request. No questions will be
        submitted.
      </p>
    ) : collector ? (
      <p>Verify your DataForSEO login with a free account lookup.</p>
    ) : (
      <>
        {routed && (
          <div className="grid gap-2">
            <Label htmlFor="verification-target">Model to verify</Label>
            <Select
              items={items}
              value={target?.id ?? null}
              onValueChange={(id) => id && setSelected(id)}
            >
              <SelectTrigger id="verification-target" className="w-full">
                <SelectValue placeholder="Choose a model" />
              </SelectTrigger>
              <SelectContent>
                {items.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <p>
          {connection && suppliers[connection.supplier]} may charge for one
          short test request.
          {target?.search &&
            " This includes web search. The response must include a source."}
        </p>
      </>
    );

  if (connection && action.type === "Verify key")
    return (
      <>
        {validation}
        <Button
          disabled={Boolean(routed && !target)}
          onClick={() =>
            save(
              path + "/verify",
              "POST",
              { version: connection.version, ...proof },
              "Key verified.",
            )
          }
        >
          Verify key
        </Button>
      </>
    );
  if (connection && action.type === "Revoke key")
    return (
      <>
        <p>
          Stop this project from using {connection.masked}. To disable the key
          elsewhere, revoke it at {suppliers[connection.supplier]}.
        </p>
        <Button
          variant="destructive"
          onClick={() =>
            save(
              path + "/revoke",
              "POST",
              { version: connection.version },
              "Key revoked.",
            )
          }
        >
          Revoke key
        </Button>
      </>
    );
  return (
    <form
      autoComplete="off"
      className={styles.stack}
      onSubmit={(event) => {
        event.preventDefault();
        const login = new FormData(event.currentTarget).get("login");
        const key =
          (collector ? String(login).trim() + ":" : "") + input.current!.value;
        input.current!.value = "";
        if (connection)
          return save(
            path,
            "PATCH",
            { key, version: connection.version, ...proof },
            "Key verified and rotated.",
          );
        save(
          "/connections",
          "POST",
          { supplier, key },
          "Key saved. Verify it before use.",
        );
      }}
    >
      {connection ? (
        <>
          <p>
            The current key {connection.masked} stays in use until the
            replacement passes verification.
            {routed &&
              " Rotating clears previous model permissions. Verify any other models again before use."}
          </p>
          {validation}
        </>
      ) : (
        <div className="grid gap-2">
          <Label htmlFor="provider-supplier">Supplier</Label>
          <Select
            items={options}
            value={supplier}
            onValueChange={(value) => value && setSupplier(value)}
          >
            <SelectTrigger id="provider-supplier" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {options.map(({ value, label }) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {collector && (
        <label>
          API login
          <Input
            name="login"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            pattern="[^: ]+"
            required
          />
        </label>
      )}
      <label>
        {collector ? "API password" : "API key"}
        <Input
          key={supplier}
          type="password"
          ref={input}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          minLength={collector ? 1 : 16}
          maxLength={512}
          pattern={collector ? "[!-~]+" : "[!-~]{16,512}"}
          required
        />
      </label>
      <p>
        {collector ? (
          <>
            Use the login and password from{" "}
            <a
              className="underline"
              href="https://app.dataforseo.com/api-access"
              target="_blank"
              rel="noreferrer"
            >
              DataForSEO API Access
            </a>
            .
          </>
        ) : (
          "Use the supplier’s API key."
        )}{" "}
        {!connection && "Saving a key makes no request to the supplier."}
      </p>
      <Button type="submit" disabled={Boolean(routed && !target)}>
        {connection ? "Rotate key" : "Save key"}
      </Button>
    </form>
  );
}
