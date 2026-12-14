import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useServerFn } from "@tanstack/react-start";
import { KeyRound, LoaderCircle, Plus, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  addOpenrouterKey,
  listOpenrouterKeys,
  removeOpenrouterKey,
} from "@/lib/dm-batch.functions";
import { describeKeyStatus } from "@/lib/dm-batch-display";
import { MAX_BACKUP_KEYS, type BackupKeyView } from "@/lib/dm-contract";

export function BackupKeysSection() {
  const list = useServerFn(listOpenrouterKeys);
  const add = useServerFn(addOpenrouterKey);
  const remove = useServerFn(removeOpenrouterKey);
  const [keys, setKeys] = useState<BackupKeyView[]>([]);
  const [ready, setReady] = useState(true);
  const [loading, setLoading] = useState(true);
  const [label, setLabel] = useState("");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const load = useCallback(async () => {
    try {
      const result = await list();
      setKeys(result.keys);
      setReady(result.ready);
    } catch {
      setErrorMessage("Your backup keys could not be loaded. Refresh to try again.");
    } finally {
      setLoading(false);
    }
  }, [list]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setErrorMessage("");
    try {
      const result = await add({ data: { label, key: value } });
      if (result.ok) {
        setKeys((current) => [...current, result.key]);
        setLabel("");
        setValue("");
      } else {
        setErrorMessage(result.message);
      }
    } catch {
      setErrorMessage("That key could not be saved. Check it and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRemove(id: string) {
    setBusy(true);
    setErrorMessage("");
    try {
      await remove({ data: { id } });
      setKeys((current) => current.filter((key) => key.id !== id));
    } catch {
      setErrorMessage("That key could not be removed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="backup-keys-heading" className="mt-12 border-t border-border pt-8">
      <div className="grid gap-2 sm:grid-cols-[minmax(0,0.65fr)_minmax(0,1.35fr)] sm:gap-8">
        <div>
          <h2 id="backup-keys-heading" className="flex items-center gap-2 font-semibold">
            <KeyRound aria-hidden="true" className="size-4 text-primary" />
            Backup OpenRouter keys
          </h2>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            Used by bulk batches when your main key runs out of credit or is rate limited. Your main
            key above is always tried first.
          </p>
        </div>
        <div className="space-y-5">
          {loading ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
              Loading backup keys…
            </p>
          ) : !ready ? (
            <p className="text-sm leading-6 text-muted-foreground">
              Backup keys are not switched on yet: the database update for bulk mode has not been
              applied.
            </p>
          ) : (
            <>
              {keys.length ? (
                <ul className="divide-y divide-border border-y border-border">
                  {keys.map((key) => (
                    <li key={key.id} className="flex items-center justify-between gap-4 py-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium">
                          {key.label || "Unnamed key"}{" "}
                          <span className="font-mono text-xs font-normal text-muted-foreground">
                            ····{key.hint}
                          </span>
                        </p>
                        <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
                          {describeKeyStatus(key)}
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        onClick={() => void handleRemove(key.id)}
                        aria-label={`Remove the key ending ${key.hint}`}
                      >
                        <Trash2 aria-hidden="true" />
                        Remove
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">No backup keys yet.</p>
              )}
              <form
                onSubmit={handleAdd}
                className="grid gap-4 sm:grid-cols-[minmax(0,0.6fr)_minmax(0,1fr)_auto] sm:items-end"
              >
                <div className="space-y-2">
                  <Label htmlFor="backup-key-label">Name</Label>
                  <Input
                    id="backup-key-label"
                    value={label}
                    onChange={(event) => setLabel(event.target.value)}
                    maxLength={80}
                    placeholder="Optional"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="backup-key-value">OpenRouter key</Label>
                  <Input
                    id="backup-key-value"
                    type="password"
                    autoComplete="new-password"
                    value={value}
                    onChange={(event) => setValue(event.target.value)}
                    minLength={8}
                    maxLength={1200}
                    required
                    placeholder="Paste a key"
                  />
                </div>
                <Button
                  type="submit"
                  variant="outline"
                  disabled={busy || keys.length >= MAX_BACKUP_KEYS}
                >
                  <Plus aria-hidden="true" />
                  Add key
                </Button>
              </form>
              <p className="text-xs leading-5 text-muted-foreground">
                Keys are encrypted before they are saved. Only the last 4 characters are ever shown.
              </p>
            </>
          )}
          {errorMessage ? (
            <p role="alert" className="text-sm text-destructive">
              {errorMessage}
            </p>
          ) : null}
        </div>
      </div>
    </section>
  );
}
