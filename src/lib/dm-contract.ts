import { z } from "zod";

export const DEFAULT_MAX_CHARS = 280;
export const DEFAULT_MODEL = "openrouter/free";
export const N8N_WEBHOOK_URL_ENV = "N8N_WEBHOOK_URL";
export const N8N_WEBHOOK_SECRET_ENV = "N8N_WEBHOOK_SECRET";

export function readN8nWebhookSettings(env: Record<string, string | undefined>) {
  const url = env[N8N_WEBHOOK_URL_ENV];
  const secret = env[N8N_WEBHOOK_SECRET_ENV]?.trim();
  if (!url || !secret) return null;

  try {
    if (new URL(url).protocol !== "https:") return null;
  } catch {
    return null;
  }

  return { url, secret };
}

export function buildN8nWebhookHeaders(secret: string) {
  return {
    "content-type": "application/json",
    "x-dm-secret": secret.trim(),
  };
}

export function n8nWebhookErrorMessage(status: number): string {
  if (status === 403) {
    return "The app's connection secret doesn't match n8n. Contact the owner.";
  }
  return `The workflow returned an error (${status}). Please try again.`;
}

export const businessSettingsInputSchema = z.object({
  senderName: z.string().trim().min(1, "Your name is required.").max(160),
  senderCompany: z.string().trim().min(1, "Your company is required.").max(200),
  offerSummary: z.string().trim().min(1, "Describe your offer.").max(4000),
  targetAudience: z.string().max(3000).optional(),
  painPoints: z.string().max(3000).optional(),
  desiredCTA: z.string().max(1500).optional(),
  tone: z.string().max(300).optional(),
  maxChars: z.number().int().min(1).max(10000).default(DEFAULT_MAX_CHARS),
  model: z.string().trim().min(1).max(150).default(DEFAULT_MODEL),
  openrouterKey: z.string().max(1200).optional(),
});

export const generateInputSchema = z.object({
  linkedinUrl: z.string().trim().min(1).max(500),
  context: z.string().max(3000).optional(),
});

export type BusinessSettingsInput = z.infer<typeof businessSettingsInputSchema>;

export type PersistedDmSettings = {
  user_id: string;
  sender_name: string;
  sender_company: string;
  offer_summary: string;
  target_audience: string | null;
  pain_points: string | null;
  desired_cta: string | null;
  tone: string | null;
  max_chars: number;
  model: string;
  openrouter_key_ciphertext: string;
};

export type BusinessSettings = {
  senderName: string;
  senderCompany: string;
  offerSummary: string;
  targetAudience: string | null;
  painPoints: string | null;
  desiredCTA: string | null;
  tone: string | null;
  maxChars: number;
  model: string;
  hasOpenrouterKey: boolean;
};

export function toClientSettings(row: PersistedDmSettings): BusinessSettings {
  return {
    senderName: row.sender_name,
    senderCompany: row.sender_company,
    offerSummary: row.offer_summary,
    targetAudience: row.target_audience,
    painPoints: row.pain_points,
    desiredCTA: row.desired_cta,
    tone: row.tone,
    maxChars: row.max_chars,
    model: row.model,
    hasOpenrouterKey: Boolean(row.openrouter_key_ciphertext),
  };
}

export function isLinkedInProfileUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      ["linkedin.com", "www.linkedin.com", "m.linkedin.com"].includes(url.hostname.toLowerCase()) &&
      url.pathname.startsWith("/in/")
    );
  } catch {
    return false;
  }
}

export type WorkflowPayload = {
  senderName: string;
  senderCompany: string;
  offerSummary: string;
  targetAudience?: string;
  painPoints?: string;
  desiredCTA?: string;
  tone?: string;
  maxChars: number;
  openrouterKey: string;
  model: string;
  linkedinUrl: string;
  context?: string;
};

export function buildWorkflowPayload(
  settings: BusinessSettings,
  linkedinUrl: string,
  context: string | undefined,
  openrouterKey: string,
): WorkflowPayload {
  const optionalValue = (value: string | null | undefined) => value?.trim() || undefined;
  const targetAudience = optionalValue(settings.targetAudience);
  const painPoints = optionalValue(settings.painPoints);
  const desiredCTA = optionalValue(settings.desiredCTA);
  const tone = optionalValue(settings.tone);
  const extraContext = optionalValue(context);

  return {
    senderName: settings.senderName,
    senderCompany: settings.senderCompany,
    offerSummary: settings.offerSummary,
    maxChars: settings.maxChars || DEFAULT_MAX_CHARS,
    openrouterKey,
    model: settings.model || DEFAULT_MODEL,
    linkedinUrl,
    ...(targetAudience && { targetAudience }),
    ...(painPoints && { painPoints }),
    ...(desiredCTA && { desiredCTA }),
    ...(tone && { tone }),
    ...(extraContext && { context: extraContext }),
  };
}

export type WorkflowFailure = {
  ok: false;
  error: string;
  message: string;
};

export type WorkflowSuccess = {
  ok: true;
  dm: string;
  words?: number;
  passedChecks?: string | number | boolean | null;
  flags: string[];
  fit?: string | number | boolean | null;
  principlesUsed: string[];
  prospect: { fullName: string; firstName: string };
  model: string;
};

export type WorkflowResult = WorkflowSuccess | WorkflowFailure;

// ---------------------------------------------------------------------------
// Bulk (batch) contract. Additive: nothing above this line was changed.
// ---------------------------------------------------------------------------

export const N8N_BATCH_WEBHOOK_URL_ENV = "N8N_BATCH_WEBHOOK_URL";
export const MAX_BATCH_LINKS = 25;
export const MAX_BACKUP_KEYS = 50;
/** n8n accepts 1–50 keys in total, primary key included. */
export const MAX_PAYLOAD_KEYS = 50;
/**
 * How many profiles run at the same time. A batch is sent to n8n as this many separate calls
 * ("lanes"); n8n runs the calls side by side and works through each lane's rows in order.
 */
export const BATCH_LANES = 5;

/** The lane a row belongs to. Fixed by its position, so a retry keeps the row in its lane. */
export function laneOf(position: number, total: number): number {
  return (position - 1) % Math.max(1, Math.min(BATCH_LANES, total));
}

/** Groups rows by lane, each lane in position order. Empty lanes are left out. */
export function splitIntoLanes<T extends { position: number }>(rows: T[], total: number): T[][] {
  const lanes = new Map<number, T[]>();
  for (const row of [...rows].sort((a, b) => a.position - b.position)) {
    const lane = laneOf(row.position, total);
    lanes.set(lane, [...(lanes.get(lane) ?? []), row]);
  }
  return [...lanes.entries()].sort((a, b) => a[0] - b[0]).map(([, group]) => group);
}

export const PRIMARY_KEY_ID = "primary";
/** A batch with no update for this long, while rows are still queued, is shown as stalled. */
export const BATCH_STALL_MS = 20 * 60 * 1000;

export function readN8nBatchWebhookSettings(env: Record<string, string | undefined>) {
  const url = env[N8N_BATCH_WEBHOOK_URL_ENV]?.trim();
  const secret = env[N8N_WEBHOOK_SECRET_ENV]?.trim();
  if (!url || !secret) return null;

  try {
    if (new URL(url).protocol !== "https:") return null;
  } catch {
    return null;
  }

  return { url, secret };
}

/**
 * Splits pasted text into LinkedIn profile links. Separators: newlines, commas, whitespace.
 * Adds https:// when the scheme is missing, drops query strings and fragments, and removes
 * case-insensitive duplicates. `invalid` keeps the text exactly as the user typed it.
 */
export function parseLinkedInUrls(text: string): { valid: string[]; invalid: string[] } {
  const valid: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();

  for (const raw of text.split(/[\s,]+/)) {
    const token = raw.trim();
    if (!token) continue;

    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(token) ? token : `https://${token}`;
    let cleaned = withScheme;
    try {
      const url = new URL(withScheme);
      url.search = "";
      url.hash = "";
      cleaned = url.toString();
    } catch {
      // keep as typed; it will fail the profile check below
    }

    const key = cleaned.replace(/\/+$/, "").toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    if (isLinkedInProfileUrl(cleaned)) valid.push(cleaned);
    else invalid.push(token);
  }

  return { valid, invalid };
}

export const submitBatchInputSchema = z.object({
  urls: z.array(z.string().trim().min(1).max(500)).min(1).max(MAX_BATCH_LINKS),
  context: z.string().max(3000).optional(),
});

export const batchIdInputSchema = z.object({ batchId: z.string().uuid() });

export const retryBatchInputSchema = z.object({
  batchId: z.string().uuid(),
  itemIds: z.array(z.string().uuid()).min(1).max(MAX_BATCH_LINKS),
});

export const addBackupKeyInputSchema = z.object({
  label: z.string().trim().max(80).default(""),
  key: z.string().trim().min(8).max(1200),
});

export const removeBackupKeyInputSchema = z.object({ id: z.string().uuid() });

export type BackupKeyCandidate = {
  id: string;
  key: string;
  position: number;
  cooldownUntil: string | null;
};

/**
 * Primary key first (always id "primary"), then backups whose cooldown has passed, in position
 * order. Resting backups are left out unless no healthy backup remains; then they are appended,
 * soonest-to-recover first, so n8n still has something to try. Capped at MAX_PAYLOAD_KEYS.
 */
export function orderOpenrouterKeys(
  primaryKey: string,
  backups: BackupKeyCandidate[],
  now: Date = new Date(),
): { id: string; key: string }[] {
  const resting = (b: BackupKeyCandidate) =>
    b.cooldownUntil !== null && new Date(b.cooldownUntil).getTime() > now.getTime();
  const byPosition = (a: BackupKeyCandidate, b: BackupKeyCandidate) => a.position - b.position;

  const healthy = backups.filter((b) => !resting(b)).sort(byPosition);
  const chosen = healthy.length
    ? healthy
    : backups
        .filter(resting)
        .sort(
          (a, b) =>
            new Date(a.cooldownUntil as string).getTime() -
            new Date(b.cooldownUntil as string).getTime(),
        );

  return [
    { id: PRIMARY_KEY_ID, key: primaryKey },
    ...chosen.map(({ id, key }) => ({ id, key })),
  ].slice(0, MAX_PAYLOAD_KEYS);
}

export type BatchPayload = {
  batchId: string;
  callback: { url: string; apikey: string; token: string };
  settings: {
    senderName: string;
    senderCompany: string;
    offerSummary: string;
    targetAudience: string;
    painPoints: string;
    desiredCTA: string;
    tone: string;
    maxChars: number;
    model: string;
    fallbackModels: string[];
  };
  openrouterKeys: { id: string; key: string }[];
  items: { id: string; linkedinUrl: string; context: string }[];
};

export function buildBatchPayload(args: {
  batchId: string;
  callbackUrl: string;
  apikey: string;
  token: string;
  settings: BusinessSettings;
  openrouterKeys: { id: string; key: string }[];
  items: { id: string; linkedinUrl: string; context?: string | null | undefined }[];
}): BatchPayload {
  const text = (value: string | null | undefined) => value?.trim() ?? "";
  const { settings } = args;
  return {
    batchId: args.batchId,
    callback: { url: args.callbackUrl, apikey: args.apikey, token: args.token },
    settings: {
      senderName: settings.senderName,
      senderCompany: settings.senderCompany,
      offerSummary: settings.offerSummary,
      targetAudience: text(settings.targetAudience),
      painPoints: text(settings.painPoints),
      desiredCTA: text(settings.desiredCTA),
      tone: text(settings.tone),
      maxChars: settings.maxChars || DEFAULT_MAX_CHARS,
      model: settings.model || DEFAULT_MODEL,
      fallbackModels: [],
    },
    openrouterKeys: args.openrouterKeys.map(({ id, key }) => ({ id, key })),
    items: args.items.map((item) => ({
      id: item.id,
      linkedinUrl: item.linkedinUrl,
      context: text(item.context),
    })),
  };
}

// ----- Types the UI sees. No key material, ciphertext or token hash appears below. -----

export type BatchItemStatus = "queued" | "done" | "failed";

export type BatchItemView = {
  id: string;
  position: number;
  linkedinUrl: string;
  status: BatchItemStatus;
  error: string | null;
  message: string | null;
  dm: string | null;
  fit: string | null;
  flags: string[];
  model: string | null;
  fullName: string | null;
  updatedAt: string;
};

export type BatchView = {
  id: string;
  status: "running" | "done";
  total: number;
  dispatchError: string | null;
  createdAt: string;
  updatedAt: string;
  items: BatchItemView[];
};

export type BackupKeyView = {
  id: string;
  label: string;
  hint: string;
  lastOutcome: string | null;
  lastCheckedAt: string | null;
  cooldownUntil: string | null;
};

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return null;
}

/** Maps a dm_batch_items row to what the browser may see; drops keyReports and everything else. */
export function toBatchItemView(row: {
  id: string;
  position: number;
  linkedin_url: string;
  status: string;
  error: string | null;
  message: string | null;
  result: unknown;
  updated_at: string;
}): BatchItemView {
  const result = asRecord(row.result);
  const prospect = asRecord(result["prospect"]);
  const flags = Array.isArray(result["flags"])
    ? result["flags"].filter((f): f is string => typeof f === "string")
    : [];
  const status: BatchItemStatus =
    row.status === "done" || row.status === "failed" ? row.status : "queued";
  return {
    id: row.id,
    position: row.position,
    linkedinUrl: row.linkedin_url,
    status,
    error: row.error,
    message: row.message,
    dm: asString(result["dm"]),
    fit: asString(result["fit"]),
    flags,
    model: asString(result["model"]),
    fullName: asString(prospect["fullName"])?.trim() || null,
    updatedAt: row.updated_at,
  };
}

/** The stalled rule: no update for 20 minutes while rows are still queued. Display only. */
export function isBatchStalled(
  batch: Pick<BatchView, "updatedAt" | "items">,
  now: number = Date.now(),
): boolean {
  return (
    batch.items.some((item) => item.status === "queued") &&
    now - new Date(batch.updatedAt).getTime() > BATCH_STALL_MS
  );
}
