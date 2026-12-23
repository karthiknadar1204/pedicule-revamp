import type { ProviderConnection, ProviderState } from "@repo/contracts";
import { useRef, useState } from "react";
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
        <button
          className={ui.primary}
          disabled={!state.vaultReady}
          onClick={() => open({ type: "Add connection" })}
        >
          Add connection
        </button>
      </div>
      <p>
        Keys are encrypted and scoped to this project. Verify a key once to use
        it for manual and scheduled work.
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
            {connection.verifiedModels.length > 0 && (
              <p>
                {connection.supplier === "dataforseo"
                  ? "Account verified for US English checks."
                  : connection.verifiedModels.join(", ")}
              </p>
            )}
          </div>
          {connection.status !== "revoked" && (
            <div className={ui.buttons}>
              <button
                className={ui.secondary}
                disabled={!state.vaultReady}
                onClick={() => open({ type: "Verify key", connection })}
              >
                Verify
              </button>
              <button
                className={ui.secondary}
                disabled={!state.vaultReady}
                onClick={() => open({ type: "Rotate key", connection })}
              >
                Rotate
              </button>
              <button
                className={ui.remove}
                onClick={() => open({ type: "Revoke key", connection })}
              >
                Revoke
              </button>
            </div>
          )}
        </section>
      ))}
    </>
  );
}

export function ConnectionForm({
  action,
  save,
}: {
  action: KeyAction;
  save: Actions["save"];
}) {
  const input = useRef<HTMLInputElement>(null);
  const connection = "connection" in action ? action.connection : null;
  const path = "/connections/" + connection?.id;
  const [supplier, setSupplier] = useState<string>(
    connection?.supplier ?? "openai",
  );
  const collector = supplier === "dataforseo";

  if (connection && action.type === "Verify key")
    return (
      <>
        {collector ? (
          <p>Verify your DataForSEO login with a free account lookup.</p>
        ) : (
          <p>
            Check {connection.masked} with {suppliers[connection.supplier]} for
            access. Verification reads account and model information. The
            supplier may charge for validation.
          </p>
        )}
        <button
          className={ui.primary}
          onClick={() =>
            save(
              path + "/verify",
              "POST",
              { version: connection.version },
              "Key verified.",
            )
          }
        >
          Verify key
        </button>
      </>
    );
  if (connection && action.type === "Revoke key")
    return (
      <>
        <p>
          Stop this project from using {connection.masked}. To disable the key
          elsewhere, revoke it at {suppliers[connection.supplier]}.
        </p>
        <button
          className={ui.danger}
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
        </button>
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
            { key, version: connection.version },
            "Key rotated. Verify the new version before use.",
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
        <p>
          Replacing {connection.masked} stops this project from using the old
          version. Verify the new key separately.
        </p>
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
        Saving a key makes no request to the supplier.
      </p>
      <Button type="submit">{connection ? "Rotate key" : "Save key"}</Button>
    </form>
  );
}
