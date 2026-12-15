import { describe, expect, it } from "vitest";

import {
  businessSettingsInputSchema,
  buildN8nWebhookHeaders,
  buildWorkflowPayload,
  isLinkedInProfileUrl,
  n8nWebhookErrorMessage,
  N8N_WEBHOOK_SECRET_ENV,
  N8N_WEBHOOK_URL_ENV,
  readN8nWebhookSettings,
  toClientSettings,
  type BusinessSettings,
} from "@/lib/dm-contract";

const settings: BusinessSettings = {
  senderName: "Mina",
  senderCompany: "Northstar Studio",
  offerSummary: "We help small teams build a dependable sales pipeline.",
  targetAudience: null,
  painPoints: null,
  desiredCTA: null,
  tone: null,
  maxChars: 280,
  model: "openrouter/free",
  hasOpenrouterKey: true,
};

describe("DM workflow contract", () => {
  it("uses the exact webhook secret names expected by the app settings", () => {
    expect(N8N_WEBHOOK_URL_ENV).toBe("N8N_WEBHOOK_URL");
    expect(N8N_WEBHOOK_SECRET_ENV).toBe("N8N_WEBHOOK_SECRET");
  });

  it("requires both webhook values and accepts only secure production URLs", () => {
    expect(
      readN8nWebhookSettings({
        N8N_WEBHOOK_URL: "https://n8n.example/webhook/dm",
        N8N_WEBHOOK_SECRET: "test-webhook-secret",
      }),
    ).toEqual({ url: "https://n8n.example/webhook/dm", secret: "test-webhook-secret" });
    expect(
      readN8nWebhookSettings({ N8N_WEBHOOK_URL: "https://n8n.example/webhook/dm" }),
    ).toBeNull();
    expect(
      readN8nWebhookSettings({
        N8N_WEBHOOK_URL: "http://n8n.example/webhook/dm",
        N8N_WEBHOOK_SECRET: "test-webhook-secret",
      }),
    ).toBeNull();
  });

  it("sends the shared secret through the x-dm-secret header", () => {
    expect(buildN8nWebhookHeaders(" \n test-webhook-secret \r\n ")).toEqual({
      "content-type": "application/json",
      "x-dm-secret": "test-webhook-secret",
    });
  });

  it("trims the configured secret and rejects whitespace-only values", () => {
    expect(
      readN8nWebhookSettings({
        N8N_WEBHOOK_URL: "https://n8n.example/webhook/dm",
        N8N_WEBHOOK_SECRET: "  test-webhook-secret\n",
      }),
    ).toEqual({ url: "https://n8n.example/webhook/dm", secret: "test-webhook-secret" });
    expect(
      readN8nWebhookSettings({
        N8N_WEBHOOK_URL: "https://n8n.example/webhook/dm",
        N8N_WEBHOOK_SECRET: " \r\n ",
      }),
    ).toBeNull();
  });

  it("shows a clear owner-facing message when n8n rejects the shared secret", () => {
    expect(n8nWebhookErrorMessage(403)).toBe(
      "The app's connection secret doesn't match n8n. Contact the owner.",
    );
    expect(n8nWebhookErrorMessage(500)).toBe(
      "The workflow returned an error (500). Please try again.",
    );
  });

  it("keeps the workflow defaults at 280 characters and openrouter/free", () => {
    const payload = buildWorkflowPayload(
      settings,
      "https://www.linkedin.com/in/example",
      undefined,
      "test-key",
    );

    expect(payload.maxChars).toBe(280);
    expect(payload.model).toBe("openrouter/free");
  });

  it("includes the required business, key, and profile fields in the webhook payload", () => {
    const payload = buildWorkflowPayload(
      settings,
      "https://www.linkedin.com/in/example",
      undefined,
      "test-key",
    );

    expect(payload).toEqual({
      senderName: "Mina",
      senderCompany: "Northstar Studio",
      offerSummary: "We help small teams build a dependable sales pipeline.",
      maxChars: 280,
      openrouterKey: "test-key",
      model: "openrouter/free",
      linkedinUrl: "https://www.linkedin.com/in/example",
    });
  });

  it.each(["senderName", "senderCompany", "offerSummary"])(
    "requires %s business information",
    (requiredField) => {
      const values = {
        senderName: "Mina",
        senderCompany: "Northstar Studio",
        offerSummary: "We help small teams build a dependable sales pipeline.",
      };
      const input = { ...values, [requiredField]: "" };

      expect(businessSettingsInputSchema.safeParse(input).success).toBe(false);
    },
  );

  it("accepts LinkedIn profile links and rejects other addresses", () => {
    expect(isLinkedInProfileUrl("https://www.linkedin.com/in/example")).toBe(true);
    expect(isLinkedInProfileUrl("https://example.com/in/example")).toBe(false);
  });

  it("never returns encrypted key data in settings sent to the browser", () => {
    const publicSettings = toClientSettings({
      user_id: "user-id",
      sender_name: settings.senderName,
      sender_company: settings.senderCompany,
      offer_summary: settings.offerSummary,
      target_audience: null,
      pain_points: null,
      desired_cta: null,
      tone: null,
      max_chars: 280,
      model: "openrouter/free",
      openrouter_key_ciphertext: "encrypted-value-not-for-client",
    });

    expect(publicSettings.hasOpenrouterKey).toBe(true);
    expect(JSON.stringify(publicSettings)).not.toContain("encrypted-value-not-for-client");
    expect(Object.keys(publicSettings)).not.toContain("openrouter_key_ciphertext");
  });
});
