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