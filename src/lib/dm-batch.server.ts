import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/integrations/supabase/types";
import {
  BATCH_STALL_MS,
  MAX_BACKUP_KEYS,
  MAX_BATCH_LINKS,
  buildBatchPayload,
  buildN8nWebhookHeaders,
  n8nWebhookErrorMessage,
  orderOpenrouterKeys,
  parseLinkedInUrls,
  readN8nBatchWebhookSettings,
  splitIntoLanes,
  toBatchItemView,
  type BackupKeyCandidate,
  type BackupKeyView,
  type BatchView,
  type BusinessSettings,
} from "./dm-contract";
import {
  EncryptionSecretUnavailableError,
  decryptProviderKey,
  encryptProviderKey,
  getDmSettingsForGeneration,
} from "./dm-settings.server";

// Row shapes for the round-1 tables (drizzle/migrations/0002_create_dm_batch_storage.sql).
type ApiKeyRow = {
  id: string;
  user_id: string;
  label: string;
  key_ciphertext: string;
  key_hint: string;
  position: number;
  last_outcome: string | null;
  last_checked_at: string | null;
  cooldown_until: string | null;
  created_at: string;
};
type BatchRow = {
  id: string;
  user_id: string;
  status: string;
  total: number;
  callback_token_hash: string;
  dispatch_error: string | null;
  created_at: string;
  updated_at: string;
};
type BatchItemRow = {
  id: string;
  batch_id: string;
  user_id: string;
  position: number;
  linkedin_url: string;
  context: string | null;
  status: string;
  result: unknown;
  error: string | null;
  message: string | null;
  created_at: string;
  updated_at: string;
};

type UserScopedClient = SupabaseClient<Database>;
type QueryError = { code?: string; message?: string } | null;
type QueryResult<T> = PromiseLike<{ data: T | null; error: QueryError }>;

/** The few query shapes this file uses, typed loosely so no generated type is required. */
type LooseQuery<T> = QueryResult<T[]> & {
  select(columns?: string): LooseQuery<T>;
  insert(values: Partial<T> | Partial<T>[]): LooseQuery<T>;
  update(values: Partial<T>): LooseQuery<T>;
  delete(): LooseQuery<T>;
  eq(column: keyof T & string, value: string): LooseQuery<T>;
  in(column: keyof T & string, values: string[]): LooseQuery<T>;
  order(column: keyof T & string, options?: { ascending?: boolean }): LooseQuery<T>;
  maybeSingle(): QueryResult<T>;
  single(): QueryResult<T>;
};

function table<T>(supabase: UserScopedClient, name: string): LooseQuery<T> {
  return (supabase as unknown as { from(table: string): LooseQuery<T> }).from(name);
}
const apiKeys = (supabase: UserScopedClient) => table<ApiKeyRow>(supabase, "dm_user_api_keys");
const batches = (supabase: UserScopedClient) => table<BatchRow>(supabase, "dm_batches");
const batchItems = (supabase: UserScopedClient) => table<BatchItemRow>(supabase, "dm_batch_items");

const NOT_READY_MESSAGE =
  "Bulk mode is not switched on yet: the database update for it has not been applied.";

function isMissingTable(error: QueryError): boolean {
  if (!error) return false;
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    /does not exist|could not find the table/i.test(error.message ?? "")
  );
}

export type BatchFailure = { ok: false; error: string; message: string; invalid?: string[] };
export type SubmitBatchResult =
  { ok: true; batchId: string; skippedKeyLabels: string[] } | BatchFailure;
export type RetryBatchResult = { ok: true; batchId: string; retried: number } | BatchFailure;

export type BatchDeps = {
  env: Record<string, string | undefined>;
  fetch: typeof fetch;
  now: () => Date;
};

// fetch is wrapped so it is never called as a method of this object: Cloudflare Workers
// (Lovable's hosting) reject that with "Illegal invocation".
const defaultDeps = (): BatchDeps => ({
  env: process.env,
  fetch: (input, init) => fetch(input, init),
  now: () => new Date(),
});

function redact(value: string, secrets: string[]): string {
  return secrets.reduce(
    (message, secret) => (secret ? message.split(secret).join("[redacted]") : message),
    value,
  );
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function generateCallbackToken(): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(32)));
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function readCallbackSettings(env: Record<string, string | undefined>) {
  const base = env["SUPABASE_URL"]?.trim().replace(/\/+$/, "");
  const apikey = env["SUPABASE_PUBLISHABLE_KEY"]?.trim();
  if (!base || !apikey) return null;
  try {
    if (new URL(base).protocol !== "https:") return null;
  } catch {
    return null;
  }
  return { url: `${base}/rest/v1/rpc/record_dm_batch_result`, apikey };
}

// ----- Backup OpenRouter keys -------------------------------------------------------------

function toKeyView(row: ApiKeyRow): BackupKeyView {
  return {
    id: row.id,
    label: row.label,
    hint: row.key_hint,
    lastOutcome: row.last_outcome,
    lastCheckedAt: row.last_checked_at,
    cooldownUntil: row.cooldown_until,
  };
}

export async function listBackupKeys(
  supabase: UserScopedClient,
  userId: string,
): Promise<{ ready: boolean; keys: BackupKeyView[] }> {
  const { data, error } = await apiKeys(supabase)
    .select("id,label,key_hint,last_outcome,last_checked_at,cooldown_until,position,created_at")
    .eq("user_id", userId)
    .order("position", { ascending: true });
  if (isMissingTable(error)) return { ready: false, keys: [] };
  if (error) throw new Error("Your backup keys could not be loaded.");
  return { ready: true, keys: (data ?? []).map(toKeyView) };
}

export async function addBackupKey(
  supabase: UserScopedClient,
  userId: string,
  input: { label: string; key: string },
): Promise<{ ok: true; key: BackupKeyView } | BatchFailure> {
  const key = input.key.trim();
  const { data: existing, error: listError } = await apiKeys(supabase)
    .select("id,position")
    .eq("user_id", userId);
  if (isMissingTable(listError)) {
    return { ok: false, error: "bulk_not_ready", message: NOT_READY_MESSAGE };
  }
  if (listError) throw new Error("Your backup key could not be saved.");
  const rows = existing ?? [];
  if (rows.length >= MAX_BACKUP_KEYS) {
    return {
      ok: false,
      error: "too_many_keys",
      message: `You can keep up to ${MAX_BACKUP_KEYS} backup keys. Remove one first.`,
    };
  }

  const position = rows.reduce((max, row) => Math.max(max, row.position), -1) + 1;
  const { data, error } = await apiKeys(supabase)
    .insert({
      user_id: userId,
      label: input.label.trim(),
      key_ciphertext: await encryptProviderKey(key),
      key_hint: key.slice(-4),
      position,
    })
    .select("id,label,key_hint,last_outcome,last_checked_at,cooldown_until")
    .single();
  if (error || !data) throw new Error("Your backup key could not be saved.");
  return { ok: true, key: toKeyView(data) };
}

export async function removeBackupKey(
  supabase: UserScopedClient,
  userId: string,
  id: string,
): Promise<{ ok: true }> {
  const { error } = await apiKeys(supabase).delete().eq("user_id", userId).eq("id", id);
  if (error) throw new Error("That backup key could not be removed.");
  return { ok: true };
}

async function loadDecryptedBackups(
  supabase: UserScopedClient,
  userId: string,
): Promise<{ candidates: BackupKeyCandidate[]; skippedLabels: string[] }> {
  const { data, error } = await apiKeys(supabase)
    .select("id,label,key_hint,key_ciphertext,position,cooldown_until")
    .eq("user_id", userId)
    .order("position", { ascending: true });
  // Backup keys are optional: if they cannot be read, the batch still runs on the primary key.
  if (error) return { candidates: [], skippedLabels: [] };

  const candidates: BackupKeyCandidate[] = [];
  const skippedLabels: string[] = [];
  for (const row of data ?? []) {
    try {
      candidates.push({
        id: row.id,
        key: await decryptProviderKey(row.key_ciphertext),
        position: row.position,
        cooldownUntil: row.cooldown_until,
      });
    } catch (decryptError) {
      if (decryptError instanceof EncryptionSecretUnavailableError) throw decryptError;
      skippedLabels.push(row.label || `key ending ${row.key_hint}`);
    }
  }
  return { candidates, skippedLabels };
}

// ----- Batches ----------------------------------------------------------------------------

type GenerationContext =
  | {
      ok: true;
      settings: BusinessSettings;
      keys: { id: string; key: string }[];
      skippedLabels: string[];
      webhook: { url: string; secret: string };
      callback: { url: string; apikey: string };
    }
  | BatchFailure;

async function loadGenerationContext(
  supabase: UserScopedClient,
  userId: string,
  deps: BatchDeps,
): Promise<GenerationContext> {
  const generation = await getDmSettingsForGeneration(supabase, userId);
  if (!generation) {
    return {
      ok: false,
      error: "missing_fields",
      message: "Add your business details and OpenRouter key in Settings before starting a batch.",
    };
  }
  if ("keyNeedsReplacement" in generation) {
    return {
      ok: false,
      error: "openrouter_key_decryption_failed",
      message:
        "Your saved OpenRouter key could not be decrypted. Re-enter your OpenRouter key in Settings, then try again.",
    };
  }
  const webhook = readN8nBatchWebhookSettings(deps.env);
  const callback = readCallbackSettings(deps.env);
  if (!webhook || !callback) {
    return {
      ok: false,
      error: "workflow_not_configured",
      message: "The bulk workflow is not connected yet. Please try again later.",
    };
  }
  const { candidates, skippedLabels } = await loadDecryptedBackups(supabase, userId);
  return {
    ok: true,
    settings: generation.settings,
    keys: orderOpenrouterKeys(generation.openrouterKey, candidates, deps.now()),
    skippedLabels,
    webhook,
    callback,
  };
}

/** Sends one lane of rows to n8n. Returns null on 202, otherwise a plain, secret-free reason. */
async function dispatchLane(
  context: Extract<GenerationContext, { ok: true }>,
  batchId: string,
  token: string,
  items: { id: string; linkedinUrl: string; context?: string | null | undefined }[],
  deps: BatchDeps,
): Promise<string | null> {
  const secrets = [...context.keys.map((k) => k.key), context.webhook.secret, token];
  const payload = buildBatchPayload({
    batchId,
    callbackUrl: context.callback.url,
    apikey: context.callback.apikey,
    token,
    settings: context.settings,
    openrouterKeys: context.keys,
    items,
  });
  try {
    const response = await deps.fetch(context.webhook.url, {
      method: "POST",
      headers: buildN8nWebhookHeaders(context.webhook.secret),
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20_000),
    });
    if (response.status === 202) return null;
    if (response.status === 403) return n8nWebhookErrorMessage(403);

    let detail = "";
    try {
      const body: unknown = JSON.parse(await response.text());
      if (typeof body === "object" && body !== null && "message" in body) {
        const message = (body as { message: unknown }).message;
        if (typeof message === "string") detail = ` ${message.slice(0, 400)}`;
      }
    } catch {
      // no readable body; the status alone is reported
    }
    return redact(`${n8nWebhookErrorMessage(response.status)}${detail}`, secrets);
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      return "The workflow did not answer within 20 seconds. Retry the rows in a moment.";
    }
    return "The workflow could not be reached. Retry the rows in a moment.";
  }
}

type DispatchRow = { id: string; position: number; linkedin_url: string; context: string | null };

/**
 * Sends the rows as up to BATCH_LANES calls at once, so n8n works on several profiles at the
 * same time. A lane that n8n does not accept has only its own rows marked failed.
 */
async function dispatchInLanes(
  supabase: UserScopedClient,
  context: Extract<GenerationContext, { ok: true }>,
  batchId: string,
  total: number,
  token: string,
  rows: DispatchRow[],
  deps: BatchDeps,
): Promise<void> {
  const lanes = splitIntoLanes(rows, total);
  const failures = await Promise.all(
    lanes.map((lane) =>
      dispatchLane(
        context,
        batchId,
        token,
        lane.map((row) => ({ id: row.id, linkedinUrl: row.linkedin_url, context: row.context })),
        deps,
      ),
    ),
  );
  for (const [index, failure] of failures.entries()) {
    if (!failure) continue;
    await markDispatchFailed(
      supabase,
      batchId,
      (lanes[index] ?? []).map((row) => row.id),
      failure,
      deps.now().toISOString(),
    );
  }
}

async function markDispatchFailed(
  supabase: UserScopedClient,
  batchId: string,
  itemIds: string[],
  reason: string,
  now: string,
) {
  await batchItems(supabase)
    .update({ status: "failed", error: "workflow_unavailable", message: reason, updated_at: now })
    .eq("batch_id", batchId)
    .in("id", itemIds)
    // A row n8n already reported on (slow 202) keeps its real result.
    .eq("status", "queued");
  const { data: stillQueued } = await batchItems(supabase)
    .select("id")
    .eq("batch_id", batchId)
    .eq("status", "queued");
  await batches(supabase)
    .update({
      dispatch_error: reason,
      status: stillQueued?.length ? "running" : "done",
      updated_at: now,
    })
    .eq("id", batchId);
}

export async function submitBatch(
  supabase: UserScopedClient,
  userId: string,
  input: { urls: string[]; context?: string | undefined },
  deps: BatchDeps = defaultDeps(),
): Promise<SubmitBatchResult> {
  const { valid, invalid } = parseLinkedInUrls(input.urls.join("\n"));
  if (invalid.length) {
    return {
      ok: false,
      error: "invalid_links",
      message: `Fix or remove ${invalid.length === 1 ? "this link" : "these links"} first: ${invalid.join(", ")}`,
      invalid,
    };
  }
  if (valid.length < 1 || valid.length > MAX_BATCH_LINKS) {
    return {
      ok: false,
      error: "invalid_count",
      message: `Add between 1 and ${MAX_BATCH_LINKS} LinkedIn profile links.`,
    };
  }

  const context = await loadGenerationContext(supabase, userId, deps);
  if (!context.ok) return context;

  const token = generateCallbackToken();
  const { data: batch, error: batchError } = await batches(supabase)
    .insert({ user_id: userId, total: valid.length, callback_token_hash: await sha256Hex(token) })
    .select("id")
    .single();
  if (isMissingTable(batchError)) {
    return { ok: false, error: "bulk_not_ready", message: NOT_READY_MESSAGE };
  }
  if (batchError || !batch) {
    return { ok: false, error: "save_failed", message: "The batch could not be saved. Try again." };
  }

  const sharedContext = input.context?.trim() || null;
  const { data: items, error: itemsError } = await batchItems(supabase)
    .insert(
      valid.map((linkedinUrl, index) => ({
        batch_id: batch.id,
        user_id: userId,
        position: index + 1,
        linkedin_url: linkedinUrl,
        context: sharedContext,
      })),
    )
    .select("id,position,linkedin_url,context");
  if (itemsError || !items || items.length !== valid.length) {
    await batches(supabase)
      .update({ status: "done", dispatch_error: "The rows could not be saved." })
      .eq("id", batch.id);
    return { ok: false, error: "save_failed", message: "The batch could not be saved. Try again." };
  }

  await dispatchInLanes(supabase, context, batch.id, valid.length, token, items, deps);
  return { ok: true, batchId: batch.id, skippedKeyLabels: context.skippedLabels };
}

export async function getBatch(
  supabase: UserScopedClient,
  userId: string,
  batchId: string,
): Promise<{ batch: BatchView | null }> {
  const { data: batch, error } = await batches(supabase)
    .select("id,status,total,dispatch_error,created_at,updated_at")
    .eq("id", batchId)
    .eq("user_id", userId)
    .maybeSingle();
  if (isMissingTable(error)) return { batch: null };
  if (error) throw new Error("The batch could not be loaded.");
  if (!batch) return { batch: null };

  const { data: items, error: itemsError } = await batchItems(supabase)
    .select("id,position,linkedin_url,status,error,message,result,updated_at")
    .eq("batch_id", batchId)
    .eq("user_id", userId)
    .order("position", { ascending: true });
  if (itemsError) throw new Error("The batch could not be loaded.");

  return {
    batch: {
      id: batch.id,
      // Derived from the rows: results that arrive at the same instant can leave the stored
      // batch status one step behind, and the rows are what is true.
      status: (items ?? []).some((item) => item.status === "queued") ? "running" : "done",
      total: batch.total,
      dispatchError: batch.dispatch_error,
      createdAt: batch.created_at,
      updatedAt: batch.updated_at,
      items: (items ?? []).map(toBatchItemView),
    },
  };
}

export async function retryBatchItems(
  supabase: UserScopedClient,
  userId: string,
  input: { batchId: string; itemIds: string[] },
  deps: BatchDeps = defaultDeps(),
): Promise<RetryBatchResult> {
  const { data: batch, error } = await batches(supabase)
    .select("id,total,updated_at")
    .eq("id", input.batchId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error || !batch) {
    return { ok: false, error: "not_found", message: "That batch could not be found." };
  }
  const { data: all, error: itemsError } = await batchItems(supabase)
    .select("id,position,linkedin_url,context,status")
    .eq("batch_id", input.batchId)
    .eq("user_id", userId)
    .order("position", { ascending: true });
  if (itemsError || !all) {
    return { ok: false, error: "not_found", message: "That batch could not be loaded." };
  }

  // Retrying rotates the callback token, which would orphan rows n8n is still working on.
  // So a retry is allowed only when nothing is queued, or the batch has gone silent.
  const queued = all.filter((item) => item.status === "queued");
  const stalled =
    queued.length > 0 &&
    deps.now().getTime() - new Date(batch.updated_at).getTime() > BATCH_STALL_MS;
  if (queued.length > 0 && !stalled) {
    return {
      ok: false,
      error: "batch_running",
      message: "This batch is still running. Retry the failed rows once it finishes.",
    };
  }

  const wanted = new Set(input.itemIds);
  const targets = all.filter(
    (item) => (item.status === "failed" && wanted.has(item.id)) || item.status === "queued",
  );
  if (!targets.length) {
    return { ok: false, error: "nothing_to_retry", message: "There are no failed rows to retry." };
  }

  const context = await loadGenerationContext(supabase, userId, deps);
  if (!context.ok) return context;

  const token = generateCallbackToken();
  const now = deps.now().toISOString();
  const targetIds = targets.map((item) => item.id);
  const { error: rotateError } = await batches(supabase)
    .update({
      callback_token_hash: await sha256Hex(token),
      status: "running",
      dispatch_error: null,
      updated_at: now,
    })
    .eq("id", input.batchId);
  const { error: resetError } = await batchItems(supabase)
    .update({ status: "queued", result: null, error: null, message: null, updated_at: now })
    .eq("batch_id", input.batchId)
    .in("id", targetIds);
  if (rotateError || resetError) {
    return {
      ok: false,
      error: "save_failed",
      message: "The retry could not be started. Try again.",
    };
  }

  await dispatchInLanes(supabase, context, input.batchId, batch.total, token, targets, deps);
  return { ok: true, batchId: input.batchId, retried: targets.length };
}
