import {
  isBatchStalled,
  laneOf,
  type BackupKeyView,
  type BatchItemView,
  type BatchView,
} from "./dm-contract";

export type RowState =
  | { kind: "done" }
  | { kind: "failed" }
  | { kind: "working" }
  | { kind: "waiting"; ahead: number }
  | { kind: "stalled" };

/**
 * What each row should say. A batch runs in lanes (see laneOf): n8n handles each lane's rows in
 * order, so the first queued row of every lane is "working" and the rows behind it in the same
 * lane wait. Rows are shown as stalled only after 20 silent minutes.
 */
export function rowStates(batch: BatchView, now: number = Date.now()): Map<string, RowState> {
  const stalled = isBatchStalled(batch, now);
  const states = new Map<string, RowState>();
  const queuedInLane = new Map<number, number>();
  for (const item of [...batch.items].sort((a, b) => a.position - b.position)) {
    if (item.status === "done") states.set(item.id, { kind: "done" });
    else if (item.status === "failed") states.set(item.id, { kind: "failed" });
    else {
      const lane = laneOf(item.position, batch.total);
      const ahead = queuedInLane.get(lane) ?? 0;
      if (stalled) states.set(item.id, { kind: "stalled" });
      else if (ahead === 0) states.set(item.id, { kind: "working" });
      else states.set(item.id, { kind: "waiting", ahead });
      queuedInLane.set(lane, ahead + 1);
    }
  }
  return states;
}

export function rowStateLabel(state: RowState): string {
  switch (state.kind) {
    case "done":
      return "Done";
    case "failed":
      return "Failed";
    case "working":
      return "Working on it";
    case "waiting":
      return `Waiting (${state.ahead} ahead)`;
    case "stalled":
      return "Stopped responding";
  }
}

const plainReasons: Record<string, string> = {
  invalid_url: "This is not a LinkedIn profile link.",
  scrape_failed: "The profile could not be read. It may be private, removed or mistyped.",
  ai_error: "The writing model returned an error.",
  all_keys_exhausted:
    "None of your OpenRouter keys could be used (no credit, invalid, or rate limited).",
  empty_ai_response: "The writing model returned nothing.",
  workflow_unavailable: "The workflow could not be started.",
};

/** The reason for a failed row in plain words: the workflow's own message first. */
export function failureText(item: Pick<BatchItemView, "error" | "message">): string {
  const message = item.message?.trim();
  if (message) return message;
  return (item.error && plainReasons[item.error]) || "This row did not finish.";
}

export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours) return `${hours}h ${minutes}m`;
  if (minutes) return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
  return `${seconds}s`;
}

export function batchCounts(batch: BatchView) {
  const count = (status: BatchItemView["status"]) =>
    batch.items.filter((item) => item.status === status).length;
  return { done: count("done"), failed: count("failed"), queued: count("queued") };
}

/** All finished DMs as one block of text, in row order. */
export function copyAllText(batch: BatchView): string {
  return [...batch.items]
    .sort((a, b) => a.position - b.position)
    .filter((item) => item.status === "done" && item.dm)
    .map((item) => `${item.fullName || item.linkedinUrl}\n${item.linkedinUrl}\n${item.dm}`)
    .join("\n\n");
}

const outcomeText: Record<string, string> = {
  ok: "Worked on its last use",
  no_credit: "Out of credit on its last use",
  invalid: "Rejected by OpenRouter on its last use",
  rate_limited: "Rate limited on its last use",
  error: "Returned an error on its last use",
};

export function describeKeyStatus(key: BackupKeyView, now: number = Date.now()): string {
  const outcome = key.lastOutcome
    ? (outcomeText[key.lastOutcome] ?? key.lastOutcome)
    : "Not used yet";
  const resting = key.cooldownUntil && new Date(key.cooldownUntil).getTime() > now;
  if (!resting) return outcome;
  const until = new Date(key.cooldownUntil as string).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return `${outcome} · resting until ${until}`;
}
