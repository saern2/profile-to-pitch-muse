import { describe, expect, it } from "vitest";

import {
  businessSettingsInputSchema,
  buildWorkflowPayload,
  isLinkedInProfileUrl,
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
  it("keeps the workflow defaults at 280 characters and openrouter/free", () => {
    const payload = buildWorkflowPayload(settings, "https://www.linkedin.com/in/example", undefined, "test-key");

    expect(payload.maxChars).toBe(280);
    expect(payload.model).toBe("openrouter/free");
  });

  it("includes the required business, key, and profile fields in the webhook payload", () => {
    const payload = buildWorkflowPayload(settings, "https://www.linkedin.com/in/example", undefined, "test-key");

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

  it.each(["senderName", "senderCompany", "offerSummary"])("requires %s business information", (requiredField) => {
    const values = {
      senderName: "Mina",
      senderCompany: "Northstar Studio",
      offerSummary: "We help small teams build a dependable sales pipeline.",
    };
    const input = { ...values, [requiredField]: "" };

    expect(businessSettingsInputSchema.safeParse(input).success).toBe(false);
  });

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