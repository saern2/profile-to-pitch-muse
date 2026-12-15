// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/integrations/supabase/types";
import { getDmSettingsForGeneration } from "@/lib/dm-settings.server";
import type { PersistedDmSettings } from "@/lib/dm-contract";

async function encryptWithSecret(secret: string, value: string): Promise<string> {
  const material = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  const key = await crypto.subtle.importKey("raw", material, { name: "AES-GCM" }, false, [
    "encrypt",
  ]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(value),
  );
  const combined = new Uint8Array(iv.length + ciphertext.byteLength);
  combined.set(iv);
  combined.set(new Uint8Array(ciphertext), iv.length);
  const binary = Array.from(combined, (byte) => String.fromCharCode(byte)).join("");
  return `v1.${btoa(binary)}`;
}

describe("DM settings encryption recovery", () => {
  it("returns a replace-key state instead of throwing when the saved key uses another encryption secret", async () => {
    vi.stubEnv("OPENROUTER_KEY_ENCRYPTION_SECRET", "current-hostinger-secret");
    const row: PersistedDmSettings = {
      user_id: "user-123",
      sender_name: "Mina",
      sender_company: "Northstar Studio",
      offer_summary: "We help small teams build a dependable sales pipeline.",
      target_audience: null,
      pain_points: null,
      desired_cta: null,
      tone: null,
      max_chars: 280,
      model: "openrouter/free",
      openrouter_key_ciphertext: await encryptWithSecret("previous-host-secret", "old-key-value"),
    };
    const client = {
      from: () => ({
        select: () => ({
          eq: () => ({ maybeSingle: async () => ({ data: row, error: null }) }),
        }),
      }),
    } as unknown as SupabaseClient<Database>;

    try {
      const result = await getDmSettingsForGeneration(client, row.user_id);
      expect(result).toEqual({
        settings: expect.objectContaining({ senderName: "Mina", hasOpenrouterKey: true }),
        keyNeedsReplacement: true,
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
