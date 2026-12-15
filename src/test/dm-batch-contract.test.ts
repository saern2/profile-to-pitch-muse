import { describe, expect, it } from "vitest";

import {
  BATCH_LANES,
  MAX_BATCH_LINKS,
  buildBatchPayload,
  isBatchStalled,
  laneOf,
  orderOpenrouterKeys,
  parseLinkedInUrls,
  splitIntoLanes,
  readN8nBatchWebhookSettings,
  submitBatchInputSchema,
  toBatchItemView,
  type BusinessSettings,
} from "@/lib/dm-contract";

describe("parseLinkedInUrls", () => {
  it("splits on newlines, commas and spaces", () => {
    const { valid, invalid } = parseLinkedInUrls(
      "https://www.linkedin.com/in/a\nhttps://www.linkedin.com/in/b, https://www.linkedin.com/in/c  https://www.linkedin.com/in/d",
    );
    expect(valid).toHaveLength(4);
    expect(invalid).toEqual([]);
  });

  it("adds https:// when the scheme is missing and drops query and fragment", () => {
    const { valid } = parseLinkedInUrls(
      "linkedin.com/in/jane?utm_source=x#top\nwww.linkedin.com/in/bob/",
    );
    expect(valid).toEqual(["https://linkedin.com/in/jane", "https://www.linkedin.com/in/bob/"]);
  });

  it("removes duplicates ignoring case, trailing slash and tracking params", () => {
    const { valid } = parseLinkedInUrls(
      "https://www.linkedin.com/in/Jane\nHTTPS://WWW.LINKEDIN.COM/in/jane/\nlinkedin.com/in/jane?x=1",
    );
    expect(valid).toHaveLength(2); // www vs bare host are different strings; case/slash/query are not
  });

  it("reports company URLs and junk as invalid, as typed", () => {
    const { valid, invalid } = parseLinkedInUrls(
      "https://www.linkedin.com/company/acme, hello, https://example.com/in/x",
    );
    expect(valid).toEqual([]);
    expect(invalid).toEqual([
      "https://www.linkedin.com/company/acme",
      "hello",
      "https://example.com/in/x",
    ]);
  });

  it("returns nothing for empty input", () => {
    expect(parseLinkedInUrls("  \n , ")).toEqual({ valid: [], invalid: [] });
  });

  it("parses 26 links, and the submit schema rejects them", () => {
    const text = Array.from({ length: 26 }, (_, i) => `https://www.linkedin.com/in/p${i}`).join(
      "\n",
    );
    const { valid } = parseLinkedInUrls(text);
    expect(valid).toHaveLength(26);
    expect(submitBatchInputSchema.safeParse({ urls: valid }).success).toBe(false);
    expect(
      submitBatchInputSchema.safeParse({ urls: valid.slice(0, MAX_BATCH_LINKS) }).success,
    ).toBe(true);
  });
});

const settings: BusinessSettings = {
  senderName: "Mina",
  senderCompany: "Northstar",
  offerSummary: "Pipeline help",
  targetAudience: null,
  painPoints: "  slow  ",
  desiredCTA: null,
  tone: null,
  maxChars: 280,
  model: "openrouter/free",
  hasOpenrouterKey: true,
};

const now = new Date("2026-01-01T12:00:00Z");
const future = "2026-01-01T18:00:00Z";
const past = "2026-01-01T06:00:00Z";

describe("orderOpenrouterKeys", () => {
  it("puts primary first, then healthy backups by position", () => {
    const keys = orderOpenrouterKeys(
      "sk-or-primary",
      [
        { id: "b2", key: "sk-or-2", position: 2, cooldownUntil: null },
        { id: "b1", key: "sk-or-1", position: 1, cooldownUntil: past },
      ],
      now,
    );
    expect(keys.map((k) => k.id)).toEqual(["primary", "b1", "b2"]);
  });

  it("skips resting backups while a healthy one exists", () => {
    const keys = orderOpenrouterKeys(
      "sk-or-primary",
      [
        { id: "rest", key: "sk-or-r", position: 0, cooldownUntil: future },
        { id: "ok", key: "sk-or-o", position: 1, cooldownUntil: null },
      ],
      now,
    );
    expect(keys.map((k) => k.id)).toEqual(["primary", "ok"]);
  });

  it("falls back to resting backups, soonest first, when none is healthy", () => {
    const keys = orderOpenrouterKeys(
      "sk-or-primary",
      [
        { id: "late", key: "sk-or-l", position: 0, cooldownUntil: "2026-01-02T00:00:00Z" },
        { id: "soon", key: "sk-or-s", position: 1, cooldownUntil: future },
      ],
      now,
    );
    expect(keys.map((k) => k.id)).toEqual(["primary", "soon", "late"]);
  });

  it("never sends more than 50 keys in total", () => {
    const many = Array.from({ length: 50 }, (_, i) => ({
      id: `k${i}`,
      key: `sk-or-${i}`,
      position: i,
      cooldownUntil: null,
    }));
    expect(orderOpenrouterKeys("sk-or-p", many, now)).toHaveLength(50);
  });
});

describe("buildBatchPayload", () => {
  const openrouterKeys = [
    { id: "primary", key: "sk-or-SECRET-PRIMARY" },
    { id: "b1", key: "sk-or-SECRET-BACKUP" },
  ];
  const payload = buildBatchPayload({
    batchId: "11111111-1111-4111-8111-111111111111",
    callbackUrl: "https://x.supabase.co/rest/v1/rpc/record_dm_batch_result",
    apikey: "sb_publishable_abc",
    token: "tok",
    settings,
    openrouterKeys,
    items: [{ id: "i1", linkedinUrl: "https://www.linkedin.com/in/a", context: undefined }],
  });

  it("has exactly the contract shape", () => {
    expect(Object.keys(payload).sort()).toEqual([
      "batchId",
      "callback",
      "items",
      "openrouterKeys",
      "settings",
    ]);
    expect(Object.keys(payload.callback).sort()).toEqual(["apikey", "token", "url"]);
    expect(Object.keys(payload.settings).sort()).toEqual(
      [
        "desiredCTA",
        "fallbackModels",
        "maxChars",
        "model",
        "offerSummary",
        "painPoints",
        "senderCompany",
        "senderName",
        "targetAudience",
        "tone",
      ].sort(),
    );
    expect(payload.settings.fallbackModels).toEqual([]);
    expect(payload.settings.painPoints).toBe("slow");
    expect(payload.settings.tone).toBe("");
    expect(payload.items[0]).toEqual({
      id: "i1",
      linkedinUrl: "https://www.linkedin.com/in/a",
      context: "",
    });
  });

  it("keeps key material only inside openrouterKeys", () => {
    const { openrouterKeys: _keys, ...rest } = payload;
    expect(JSON.stringify(rest)).not.toContain("SECRET");
    expect(JSON.stringify(payload.openrouterKeys)).toContain("SECRET-BACKUP");
  });
});

describe("readN8nBatchWebhookSettings", () => {
  it("returns null when the URL or secret is missing", () => {
    expect(readN8nBatchWebhookSettings({})).toBeNull();
    expect(readN8nBatchWebhookSettings({ N8N_BATCH_WEBHOOK_URL: "https://n8n.test/w" })).toBeNull();
    expect(readN8nBatchWebhookSettings({ N8N_WEBHOOK_SECRET: "s" })).toBeNull();
  });

  it("rejects http and non-URLs", () => {
    expect(
      readN8nBatchWebhookSettings({
        N8N_BATCH_WEBHOOK_URL: "http://n8n.test/w",
        N8N_WEBHOOK_SECRET: "s",
      }),
    ).toBeNull();
    expect(
      readN8nBatchWebhookSettings({ N8N_BATCH_WEBHOOK_URL: "nope", N8N_WEBHOOK_SECRET: "s" }),
    ).toBeNull();
  });

  it("accepts https and reuses N8N_WEBHOOK_SECRET", () => {
    expect(
      readN8nBatchWebhookSettings({
        N8N_BATCH_WEBHOOK_URL: "https://n8n.test/webhook/x",
        N8N_WEBHOOK_SECRET: " s ",
      }),
    ).toEqual({ url: "https://n8n.test/webhook/x", secret: "s" });
  });
});

describe("client views", () => {
  it("toBatchItemView exposes the DM and name but not keyReports", () => {
    const view = toBatchItemView({
      id: "i",
      position: 1,
      linkedin_url: "u",
      status: "done",
      error: null,
      message: null,
      updated_at: "2026-01-01T00:00:00Z",
      result: {
        dm: "Hi",
        fit: "HIGH",
        flags: ["x", 3],
        prospect: { fullName: "Jane Roe" },
        keyReports: [{ id: "primary" }],
      },
    });
    expect(view).toMatchObject({ dm: "Hi", fit: "HIGH", flags: ["x"], fullName: "Jane Roe" });
    expect(JSON.stringify(view)).not.toContain("keyReports");
  });

  it("isBatchStalled needs queued rows AND 20 minutes of silence", () => {
    const item = (status: "queued" | "done") => ({ status }) as never;
    const t0 = new Date("2026-01-01T00:00:00Z").getTime();
    const minutes = (m: number) => t0 + m * 60_000;
    const batch = { updatedAt: "2026-01-01T00:00:00Z", items: [item("queued")] };
    expect(isBatchStalled(batch, minutes(19))).toBe(false);
    expect(isBatchStalled(batch, minutes(21))).toBe(true);
    expect(isBatchStalled({ ...batch, items: [item("done")] }, minutes(60))).toBe(false);
  });
});

describe("lanes", () => {
  it("never uses more lanes than rows or than BATCH_LANES", () => {
    expect(laneOf(1, 1)).toBe(0);
    expect([1, 2, 3].map((p) => laneOf(p, 3))).toEqual([0, 1, 2]);
    expect(new Set(Array.from({ length: 25 }, (_, i) => laneOf(i + 1, 25))).size).toBe(BATCH_LANES);
  });

  it("splits 25 rows into 5 lanes of 5, each in position order, losing none", () => {
    const rows = Array.from({ length: 25 }, (_, i) => ({ position: 25 - i }));
    const lanes = splitIntoLanes(rows, 25);
    expect(lanes.map((lane) => lane.map((r) => r.position))).toEqual([
      [1, 6, 11, 16, 21],
      [2, 7, 12, 17, 22],
      [3, 8, 13, 18, 23],
      [4, 9, 14, 19, 24],
      [5, 10, 15, 20, 25],
    ]);
  });
});
