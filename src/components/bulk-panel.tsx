import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import {
  Check,
  CircleAlert,
  Clipboard,
  Clock,
  LoaderCircle,
  RotateCcw,
  Sparkles,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { getDmBatch, retryDmBatchItems, submitDmBatch } from "@/lib/dm-batch.functions";
import {
  batchCounts,
  copyAllText,
  failureText,
  formatDuration,
  rowStateLabel,
  rowStates,
  type RowState,
} from "@/lib/dm-batch-display";
import {
  BATCH_LANES,
  MAX_BATCH_LINKS,
  parseLinkedInUrls,
  type BatchItemView,
  type BatchView,
} from "@/lib/dm-contract";

const POLL_MS = 3000;

type Props = {
  batchId: string | undefined;
  onBatchChange: (batchId: string | undefined) => void;
};

export function BulkPanel({ batchId, onBatchChange }: Props) {
  return batchId ? (
    <BatchResults batchId={batchId} onNewBatch={() => onBatchChange(undefined)} />
  ) : (
    <BulkForm onSubmitted={onBatchChange} />
  );
}

function BulkForm({ onSubmitted }: { onSubmitted: (batchId: string) => void }) {
  const submit = useServerFn(submitDmBatch);
  const [text, setText] = useState("");
  const [context, setContext] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [needsSettings, setNeedsSettings] = useState(false);

  const parsed = useMemo(() => parseLinkedInUrls(text), [text]);
  const tooMany = parsed.valid.length > MAX_BATCH_LINKS;
  const canSubmit =
    parsed.valid.length > 0 && !tooMany && parsed.invalid.length === 0 && !submitting;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setErrorMessage("");
    setNeedsSettings(false);
    try {
      const result = await submit({ data: { urls: parsed.valid, context } });
      if (result.ok) {
        onSubmitted(result.batchId);
        return;
      }
      setErrorMessage(result.message);
      setNeedsSettings(
        result.error === "missing_fields" || result.error === "openrouter_key_decryption_failed",
      );
    } catch {
      setErrorMessage("The batch could not be started. Check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section aria-labelledby="bulk-heading" className="max-w-3xl">
      <h2 id="bulk-heading" className="text-lg font-semibold">
        Prospect profiles
      </h2>
      <form onSubmit={handleSubmit} className="mt-6 space-y-6">
        <div className="space-y-2">
          <Label htmlFor="bulk-links">
            LinkedIn profile links{" "}
            <span className="font-normal text-muted-foreground">
              · one per line, up to {MAX_BATCH_LINKS}
            </span>
          </Label>
          <Textarea
            id="bulk-links"
            rows={9}
            spellCheck={false}
            className="font-mono text-sm"
            placeholder={
              "https://www.linkedin.com/in/first-person\nhttps://www.linkedin.com/in/second-person"
            }
            value={text}
            onChange={(event) => setText(event.target.value)}
            aria-describedby="bulk-links-count"
          />
          <div id="bulk-links-count" aria-live="polite" className="space-y-1 text-sm">
            <p className="tabular-nums text-muted-foreground">
              <span className={parsed.valid.length ? "font-medium text-foreground" : undefined}>
                {parsed.valid.length} valid
              </span>
              {" · "}
              <span className={parsed.invalid.length ? "font-medium text-destructive" : undefined}>
                {parsed.invalid.length} not usable
              </span>
            </p>
            {tooMany ? (
              <p className="text-destructive">
                That is {parsed.valid.length - MAX_BATCH_LINKS} more than the limit of{" "}
                {MAX_BATCH_LINKS}. Remove some to continue.
              </p>
            ) : null}
            {parsed.invalid.length ? (
              <div className="text-destructive">
                <p>These are not LinkedIn profile links. Fix or remove them to continue:</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-5 font-mono text-xs">
                  {parsed.invalid.slice(0, 8).map((value) => (
                    <li key={value} className="break-all">
                      {value}
                    </li>
                  ))}
                  {parsed.invalid.length > 8 ? <li>and {parsed.invalid.length - 8} more</li> : null}
                </ul>
              </div>
            ) : null}
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor="bulk-context">
            Context for every message{" "}
            <span className="font-normal text-muted-foreground">· optional</span>
          </Label>
          <Textarea
            id="bulk-context"
            rows={3}
            maxLength={3000}
            placeholder="For example, everyone here attended last week's webinar."
            value={context}
            onChange={(event) => setContext(event.target.value)}
          />
        </div>
        {errorMessage ? (
          <p role="alert" className="text-sm leading-6 text-destructive">
            {errorMessage}{" "}
            {needsSettings ? (
              <Link to="/settings" className="font-medium underline underline-offset-4">
                Open Settings
              </Link>
            ) : null}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-4">
          <Button type="submit" size="lg" disabled={!canSubmit}>
            {submitting ? (
              <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
            ) : (
              <Sparkles aria-hidden="true" />
            )}
            {submitting
              ? "Starting…"
              : `Research & write ${parsed.valid.length || ""} ${parsed.valid.length === 1 ? "DM" : "DMs"}`.replace(
                  /\s+/g,
                  " ",
                )}
          </Button>
          <span className="max-w-sm text-xs leading-5 text-muted-foreground">
            Up to {BATCH_LANES} profiles are handled at the same time on the server. You can close
            this tab once the batch has started.
          </span>
        </div>
      </form>
    </section>
  );
}

function StatusCell({ state }: { state: RowState }) {
  const label = rowStateLabel(state);
  if (state.kind === "working") {
    return (
      <span className="inline-flex items-center gap-2 font-medium text-primary">
        <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin" />
        {label}
      </span>
    );
  }
  if (state.kind === "waiting") {
    return (
      <span className="inline-flex items-center gap-2 text-muted-foreground">
        <Clock aria-hidden="true" className="size-3.5" />
        {label}
      </span>
    );
  }
  if (state.kind === "done") {
    return (
      <span className="inline-flex items-center gap-2 font-medium text-foreground">
        <Check aria-hidden="true" className="size-3.5 text-primary" />
        {label}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-2 font-medium text-destructive">
      <CircleAlert aria-hidden="true" className="size-3.5" />
      {label}
    </span>
  );
}

function BatchResults({ batchId, onNewBatch }: { batchId: string; onNewBatch: () => void }) {
  const loadBatch = useServerFn(getDmBatch);
  const retry = useServerFn(retryDmBatchItems);
  const [batch, setBatch] = useState<BatchView | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "missing">("loading");
  const [loadFailed, setLoadFailed] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState("");
  const inFlight = useRef(false);

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const { batch: fresh } = await loadBatch({ data: { batchId } });
      setLoadFailed(false);
      setBatch(fresh);
      setState(fresh ? "ready" : "missing");
    } catch {
      // A failed check is a connection problem on this page, not a failed batch.
      setLoadFailed(true);
    } finally {
      inFlight.current = false;
    }
  }, [batchId, loadBatch]);

  useEffect(() => {
    setBatch(null);
    setState("loading");
    void refresh();
  }, [refresh]);

  const hasQueued = batch?.items.some((item) => item.status === "queued") ?? false;
  const keepChecking = state === "loading" || hasQueued;

  useEffect(() => {
    if (!keepChecking) return;
    const poll = window.setInterval(() => void refresh(), POLL_MS);
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => {
      window.clearInterval(poll);
      window.clearInterval(tick);
    };
  }, [keepChecking, refresh]);

  async function copy(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((current) => (current === id ? null : current)), 1800);
    } catch {
      setCopiedId(null);
    }
  }

  async function handleRetry(items: BatchItemView[]) {
    if (!items.length) return;
    setRetrying(true);
    setRetryError("");
    try {
      const result = await retry({ data: { batchId, itemIds: items.map((item) => item.id) } });
      if (!result.ok) setRetryError(result.message);
      await refresh();
      setNow(Date.now());
    } catch {
      setRetryError("The retry could not be started. Check your connection and try again.");
    } finally {
      setRetrying(false);
    }
  }

  if (state === "loading" && !batch) {
    return (
      <div
        className="flex items-center gap-3 py-12 text-sm text-muted-foreground"
        aria-live="polite"
      >
        <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
        {loadFailed ? "Still trying to load this batch…" : "Loading this batch…"}
      </div>
    );
  }

  if (!batch) {
    return (
      <div className="max-w-xl border border-dashed border-border px-6 py-10">
        <p className="font-medium">This batch could not be found.</p>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          The link may be incomplete, or the batch belongs to another account.
        </p>
        <Button type="button" variant="outline" className="mt-5" onClick={onNewBatch}>
          Start a new batch
        </Button>
      </div>
    );
  }

  const states = rowStates(batch, now);
  const counts = batchCounts(batch);
  const stalled = [...states.values()].some((row) => row.kind === "stalled");
  const failedItems = batch.items.filter((item) => item.status === "failed");
  const stalledItems = batch.items.filter((item) => states.get(item.id)?.kind === "stalled");
  const allText = copyAllText(batch);
  const started = new Date(batch.createdAt);
  const sinceProgress = now - new Date(batch.updatedAt).getTime();
  const keysExhausted = batch.items.some((item) => item.error === "all_keys_exhausted");
  // Retrying mid-run would cut off rows still in progress, so it waits for the batch to settle.
  const canRetryFailed = failedItems.length > 0 && (!hasQueued || stalled);

  return (
    <section aria-labelledby="batch-heading">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 id="batch-heading" className="text-lg font-semibold">
            {hasQueued
              ? stalled
                ? "This batch stopped responding"
                : `Working through ${batch.total} ${batch.total === 1 ? "profile" : "profiles"}`
              : "Batch finished"}
          </h2>
          <p className="mt-2 text-sm tabular-nums text-muted-foreground" aria-live="polite">
            {counts.done} done · {counts.failed} failed · {counts.queued} to go
            {hasQueued && !stalled ? (
              <>
                {" · "}running for {formatDuration(now - started.getTime())}
                {" · "}last progress {formatDuration(sinceProgress)} ago
              </>
            ) : null}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {allText ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void copy("all", allText)}
            >
              {copiedId === "all" ? <Check aria-hidden="true" /> : <Clipboard aria-hidden="true" />}
              {copiedId === "all"
                ? "Copied"
                : `Copy all ${counts.done} ${counts.done === 1 ? "DM" : "DMs"}`}
            </Button>
          ) : null}
          {failedItems.length ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!canRetryFailed || retrying}
              title={canRetryFailed ? undefined : "Available once the batch has finished"}
              onClick={() => void handleRetry(failedItems)}
            >
              {retrying ? (
                <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
              ) : (
                <RotateCcw aria-hidden="true" />
              )}
              Retry {failedItems.length} failed
            </Button>
          ) : null}
          <Button type="button" variant="ghost" size="sm" onClick={onNewBatch}>
            New batch
          </Button>
        </div>
      </div>

      {hasQueued && !stalled ? (
        <p className="mt-5 max-w-3xl border-l-2 border-primary pl-4 text-sm leading-6 text-muted-foreground">
          Up to {BATCH_LANES} profiles are handled at the same time on the server. One profile can
          take several minutes when a scraper needs more than one attempt. You can close this tab:
          the work continues, and this page address will show the results when you come back.
        </p>
      ) : null}
      {stalled ? (
        <div
          role="alert"
          className="mt-5 max-w-3xl rounded-sm border border-destructive/30 bg-destructive/5 px-5 py-4"
        >
          <p className="font-medium">No progress for over 20 minutes.</p>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            Finished rows are safe. The remaining{" "}
            {stalledItems.length === 1 ? "row has" : "rows have"} not been marked as failed; you can
            send {stalledItems.length === 1 ? "it" : "them"} again.
          </p>
          <Button
            type="button"
            size="sm"
            className="mt-3"
            disabled={retrying}
            onClick={() => void handleRetry([...stalledItems, ...failedItems])}
          >
            {retrying ? (
              <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
            ) : (
              <RotateCcw aria-hidden="true" />
            )}
            Send the remaining rows again
          </Button>
        </div>
      ) : null}
      {batch.dispatchError && failedItems.some((item) => item.error === "workflow_unavailable") ? (
        <p role="alert" className="mt-5 max-w-3xl text-sm leading-6 text-destructive">
          The batch could not be handed to the workflow: {batch.dispatchError}
        </p>
      ) : null}
      {keysExhausted ? (
        <p className="mt-5 max-w-3xl text-sm leading-6 text-muted-foreground">
          Some rows ran out of usable OpenRouter keys.{" "}
          <Link to="/settings" className="font-medium text-primary underline underline-offset-4">
            Add credit or a backup key in Settings
          </Link>
          , then retry the failed rows.
        </p>
      ) : null}
      {retryError ? (
        <p role="alert" className="mt-4 text-sm text-destructive">
          {retryError}
        </p>
      ) : null}
      {loadFailed ? (
        <p role="status" className="mt-4 text-sm text-muted-foreground">
          This page could not check for updates just now. The batch itself is not affected; checking
          again shortly.
        </p>
      ) : null}

      <div className="mt-7 border-y border-border">
        <Table className="min-w-[56rem]">
          <TableHeader>
            <TableRow>
              <TableHead className="w-10 text-right">#</TableHead>
              <TableHead className="w-52">Profile</TableHead>
              <TableHead className="w-48">Status</TableHead>
              <TableHead className="min-w-80">Message</TableHead>
              <TableHead className="w-40">Fit</TableHead>
              <TableHead className="w-36">Flags</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {batch.items.map((item) => {
              const rowState = states.get(item.id) ?? { kind: "waiting", ahead: 0 };
              return (
                <TableRow key={item.id} className="align-top">
                  <TableCell className="text-right tabular-nums text-muted-foreground">
                    {item.position}
                  </TableCell>
                  <TableCell>
                    {item.fullName ? <p className="font-medium">{item.fullName}</p> : null}
                    <a
                      href={item.linkedinUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="break-all text-xs text-primary underline underline-offset-4"
                    >
                      {item.linkedinUrl.replace(/^https:\/\/(www\.)?/, "")}
                    </a>
                  </TableCell>
                  <TableCell>
                    <StatusCell state={rowState} />
                  </TableCell>
                  <TableCell>
                    {item.status === "done" && item.dm ? (
                      <div className="flex items-start gap-3">
                        <p className="min-w-0 flex-1 whitespace-pre-wrap leading-6">{item.dm}</p>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => void copy(item.id, item.dm ?? "")}
                          aria-label={`Copy the message for row ${item.position}`}
                        >
                          {copiedId === item.id ? (
                            <Check aria-hidden="true" />
                          ) : (
                            <Clipboard aria-hidden="true" />
                          )}
                          {copiedId === item.id ? "Copied" : "Copy"}
                        </Button>
                      </div>
                    ) : item.status === "failed" ? (
                      <p className="leading-6 text-muted-foreground">
                        {failureText(item)}{" "}
                        {item.error === "all_keys_exhausted" ? (
                          <Link
                            to="/settings"
                            className="font-medium text-primary underline underline-offset-4"
                          >
                            Open Settings
                          </Link>
                        ) : null}
                      </p>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="text-muted-foreground">{item.fit ?? "—"}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {item.status === "done"
                      ? item.flags.length
                        ? item.flags.join(" · ")
                        : "None"
                      : "—"}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}
