import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  buildWorkflowPayload,
  buildN8nWebhookHeaders,
  businessSettingsInputSchema,
  generateInputSchema,
  isLinkedInProfileUrl,
  n8nWebhookErrorMessage,
  readN8nWebhookSettings,
  type WorkflowFailure,
  type WorkflowResult,
} from "./dm-contract";
import {
  getDmSettingsForGeneration,
  getUserDmSettings,
  saveUserDmSettings,
} from "./dm-settings.server";

export const getDmSettings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => ({ settings: await getUserDmSettings(context.supabase, context.userId) }));

export const saveDmSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => businessSettingsInputSchema.parse(input))
  .handler(async ({ data, context }) => saveUserDmSettings(context.supabase, context.userId, data));

const workflowErrors = new Set([
  "invalid_url",
  "missing_fields",
  "scrape_failed",
  "ai_error",
  "empty_ai_response",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function displayValue(value: unknown): string | number | boolean | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

function redact(value: string, secrets: string[]): string {
  return secrets.reduce((message, secret) => (secret ? message.split(secret).join("[redacted]") : message), value);
}

function failureFromResponse(value: unknown, fallbackMessage: string, secrets: string[]): WorkflowFailure {
  const body = isRecord(value) ? value : {};
  const error = typeof body["error"] === "string" && workflowErrors.has(body["error"]) ? body["error"] : "workflow_error";
  const rawMessage = typeof body["message"] === "string" ? body["message"] : fallbackMessage;
  return { ok: false, error, message: redact(rawMessage.slice(0, 1200), secrets) };
}

function parseWorkflowResponse(value: unknown, defaultModel: string, secrets: string[]): WorkflowResult {
  if (!isRecord(value)) {
    return { ok: false, error: "empty_ai_response", message: "The workflow returned an empty response. Please try again." };
  }
  if (value["ok"] === false) {
    return failureFromResponse(value, "The workflow could not complete this request.", secrets);
  }
  if (value["ok"] !== true || typeof value["dm"] !== "string" || !value["dm"].trim()) {
    return { ok: false, error: "empty_ai_response", message: "No DM draft came back from the workflow. Please try again." };
  }

  const prospect = isRecord(value["prospect"]) ? value["prospect"] : {};
  const passedChecks = displayValue(value["passedChecks"]);
  const fit = displayValue(value["fit"]);
  return {
    ok: true,
    dm: value["dm"].trim(),
    ...(typeof value["words"] === "number" && Number.isFinite(value["words"]) && { words: value["words"] }),
    ...(passedChecks !== undefined && { passedChecks }),
    flags: stringArray(value["flags"]),
    ...(fit !== undefined && { fit }),
    principlesUsed: stringArray(value["principlesUsed"]),
    prospect: {
      fullName: typeof prospect["fullName"] === "string" ? prospect["fullName"] : "",
      firstName: typeof prospect["firstName"] === "string" ? prospect["firstName"] : "",
    },
    model: typeof value["model"] === "string" ? value["model"] : defaultModel,
  };
}

export const generateLinkedInDm = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => generateInputSchema.parse(input))
  .handler(async ({ data, context }): Promise<WorkflowResult> => {
    const linkedinUrl = data.linkedinUrl.trim();
    if (!isLinkedInProfileUrl(linkedinUrl)) {
      return { ok: false, error: "invalid_url", message: "Enter a valid LinkedIn profile URL to continue." };
    }

    const generationSettings = await getDmSettingsForGeneration(context.supabase, context.userId);
    if (!generationSettings) {
      return {
        ok: false,
        error: "missing_fields",
        message: "Add your business details and OpenRouter key in Settings before generating a DM.",
      };
    }
    if ("keyNeedsReplacement" in generationSettings) {
      return {
        ok: false,
        error: "openrouter_key_decryption_failed",
        message: "Your saved OpenRouter key could not be decrypted. Re-enter your OpenRouter key in Settings, then try again.",
      };
    }

    const webhook = readN8nWebhookSettings(process.env);
    if (!webhook) {
      return { ok: false, error: "workflow_not_configured", message: "The DM workflow is not connected yet. Please try again later." };
    }

    const payload = buildWorkflowPayload(generationSettings.settings, linkedinUrl, data.context, generationSettings.openrouterKey);
    try {
      const response = await fetch(webhook.url, {
        method: "POST",
        headers: buildN8nWebhookHeaders(webhook.secret),
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(180_000),
      });
      const responseText = await response.text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(responseText);
      } catch {
        parsed = null;
      }

      const secrets = [generationSettings.openrouterKey, webhook.secret];
      if (!response.ok) {
        if (response.status === 403) {
          return { ok: false, error: "workflow_error", message: n8nWebhookErrorMessage(response.status) };
        }
        return failureFromResponse(
          parsed,
          n8nWebhookErrorMessage(response.status),
          secrets,
        );
      }
      return parseWorkflowResponse(parsed, generationSettings.settings.model, secrets);
    } catch (error) {
      if (error instanceof Error && error.name === "TimeoutError") {
        return { ok: false, error: "workflow_timeout", message: "The research is taking longer than expected. Please try again in a moment." };
      }
      return { ok: false, error: "workflow_unavailable", message: "The workflow could not be reached. Please try again in a moment." };
    }
  });