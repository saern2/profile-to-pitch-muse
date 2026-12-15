// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/integrations/supabase/types";
import {
  addBackupKey,
  getBatch,
  listBackupKeys,
  retryBatchItems,
  sha256Hex,
  submitBatch,
  type BatchDeps,
} from "@/lib/dm-batch.server";
import { encryptProviderKey } from "@/lib/dm-settings.server";

type Row = Record<string, unknown>;

/** A tiny in-memory stand-in for the user-scoped Supabase client. */
function fakeSupabase(tables: Record<string, Row[]>, missing: string[] = []) {
  let nextId = 1;
  const uuid = () => `00000000-0000-4000-8000-${String(nextId++).padStart(12, "0")}`;

  function from(name: string) {
    const filters: ((row: Row) => boolean)[] = [];
    let action: "select" | "insert" | "update" | "delete" = "select";
    let values: Row | Row[] = {};
    let orderBy: string | null = null;

    function run(): { data: Row[] | null; error: { code: string; message: string } | null } {
      if (missing.includes(name)) {
        return { data: null, error: { code: "PGRST205", message: "Could not find the table" } };
      }
      const rows = (tables[name] ??= []);
      const match = (row: Row) => filters.every((f) => f(row));
      if (action === "insert") {
        const now = new Date().toISOString();
        const inserted = (Array.isArray(values) ? values : [values]).map((v) => ({
          id: uuid(),
          status: name === "dm_batches" ? "running" : "queued",
          dispatch_error: null,
          result: null,
          error: null,
          message: null,
          label: "",
          last_outcome: null,
          last_checked_at: null,
          cooldown_until: null,
          created_at: now,
          updated_at: now,
          ...v,
        }));
        rows.push(...inserted);
        return { data: inserted, error: null };
      }
      if (action === "update") {
        const hit = rows.filter(match);
        hit.forEach((row) => Object.assign(row, values));
        return { data: hit, error: null };
      }
      if (action === "delete") {
        const hit = rows.filter(match);
        tables[name] = rows.filter((row) => !match(row));
        return { data: hit, error: null };
      }
      const hit = rows.filter(match);
      if (orderBy) {
        const column = orderBy;
        hit.sort((a, b) => Number(a[column]) - Number(b[column]));
      }
      return { data: hit, error: null };
    }

    const builder = {
      select: () => builder,
      insert: (v: Row | Row[]) => ((action = "insert"), (values = v), builder),
      update: (v: Row) => ((action = "update"), (values = v), builder),
      delete: () => ((action = "delete"), builder),
      eq: (column: string, value: unknown) => (filters.push((r) => r[column] === value), builder),
      in: (column: string, list: unknown[]) => (
        filters.push((r) => list.includes(r[column])),
        builder
      ),
      order: (column: string) => ((orderBy = column), builder),
      maybeSingle: async () => {
        const { data, error } = run();
        return { data: data?.[0] ?? null, error };
      },
      single: async () => {
        const { data, error } = run();
        return { data: data?.[0] ?? null, error };
      },
      then: (resolve: (value: ReturnType<typeof run>) => unknown) => resolve(run()),
    };
    return builder;
  }
  return { client: { from } as unknown as SupabaseClient<Database>, tables };
}

const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PRIMARY = "sk-or-v1-PRIMARYSECRETKEY";
const BACKUP = "sk-or-v1-BACKUPSECRETKEY9";
const WEBHOOK_SECRET = "n8n-shared-SECRET";
const env = {
  N8N_BATCH_WEBHOOK_URL: "https://n8n.test/webhook/linkedin-dm-batch",
  N8N_WEBHOOK_SECRET: WEBHOOK_SECRET,
  SUPABASE_URL: "https://project.test",
  SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
};
const NOW = new Date("2026-06-01T12:00:00Z");

async function seed(extra: Record<string, Row[]> = {}) {
  return fakeSupabase({
    dm_user_settings: [
      {
        user_id: USER,
        sender_name: "Mina",
        sender_company: "Northstar",
        offer_summary: "Pipeline help",
        target_audience: null,
        pain_points: null,
        desired_cta: null,
        tone: null,
        max_chars: 280,
        model: "openrouter/free",
        openrouter_key_ciphertext: await encryptProviderKey(PRIMARY),
      },
    ],
    ...extra,
  });
}

function deps(response: () => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchMock = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return response();
  }) as unknown as typeof fetch;
  const value: BatchDeps = { env, fetch: fetchMock, now: () => NOW };
  return { deps: value, calls };
}

const accepted = () => new Response(JSON.stringify({ ok: true }), { status: 202 });
const urls = ["https://www.linkedin.com/in/a", "linkedin.com/in/b?utm=1"];

beforeEach(() => vi.stubEnv("OPENROUTER_KEY_ENCRYPTION_SECRET", "test-encryption-secret"));
afterEach(() => vi.unstubAllEnvs());

describe("submitBatch", () => {
  it("rejects the whole request when any link is invalid, names it, and saves nothing", async () => {
    const db = await seed();
    const { deps: d, calls } = deps(accepted);
    const result = await submitBatch(
      db.client,
      USER,
      { urls: [...urls, "https://www.linkedin.com/company/acme"] },
      d,
    );
    expect(result).toMatchObject({
      ok: false,
      error: "invalid_links",
      invalid: ["https://www.linkedin.com/company/acme"],
    });
    expect(calls).toHaveLength(0);
    expect(db.tables["dm_batches"]).toBeUndefined();
  });

  it("creates rows, stores only the token hash, and posts the contract payload to n8n", async () => {
    const db = await seed({
      dm_user_api_keys: [
        {
          id: "bbbbbbbb-0000-4000-8000-000000000001",
          user_id: USER,
          label: "Spare",
          key_hint: "KEY9",
          key_ciphertext: await encryptProviderKey(BACKUP),
          position: 0,
          cooldown_until: null,
        },
        {
          id: "bbbbbbbb-0000-4000-8000-000000000002",
          user_id: USER,
          label: "Broken",
          key_hint: "zzzz",
          key_ciphertext: "v1.not-real-ciphertext",
          position: 1,
          cooldown_until: null,
        },
      ],
    });
    const { deps: d, calls } = deps(accepted);
    const result = await submitBatch(db.client, USER, { urls, context: " shared " }, d);

    expect(result).toMatchObject({ ok: true, skippedKeyLabels: ["Broken"] });
    // Two links -> two lanes -> two calls, so n8n works on both at the same time.
    expect(calls).toHaveLength(2);
    expect(calls.every((c) => c.url === env.N8N_BATCH_WEBHOOK_URL)).toBe(true);
    expect(calls[0]?.init.headers).toMatchObject({ "x-dm-secret": WEBHOOK_SECRET });

    const bodies = calls.map((c) => JSON.parse(String(c.init.body)));
    const sent = bodies[0];
    const batch = db.tables["dm_batches"]?.[0] as Row;
    expect(bodies.every((b) => b.batchId === batch["id"])).toBe(true);
    expect(new Set(bodies.map((b) => b.callback.token)).size).toBe(1);
    expect(sent.callback.url).toBe("https://project.test/rest/v1/rpc/record_dm_batch_result");
    expect(sent.callback.apikey).toBe("sb_publishable_test");
    expect(sent.callback.token).toMatch(/^[A-Za-z0-9_-]{43}$/); // 32 bytes, base64url
    expect(batch["callback_token_hash"]).toBe(await sha256Hex(sent.callback.token));
    expect(JSON.stringify(db.tables)).not.toContain(sent.callback.token);
    for (const body of bodies) {
      expect(body.openrouterKeys).toEqual([
        { id: "primary", key: PRIMARY },
        { id: "bbbbbbbb-0000-4000-8000-000000000001", key: BACKUP },
      ]);
      expect(body.items).toHaveLength(1);
    }
    const sentItems = bodies.flatMap((b) => b.items);
    expect(sentItems.map((i: Row) => i["linkedinUrl"])).toEqual([
      "https://www.linkedin.com/in/a",
      "https://linkedin.com/in/b",
    ]);
    expect(sentItems[0].context).toBe("shared");
    expect(sentItems.map((i: Row) => i["id"])).toEqual(
      db.tables["dm_batch_items"]?.map((r) => r["id"]),
    );
    expect(db.tables["dm_batch_items"]?.every((r) => r["status"] === "queued")).toBe(true);

    // Nothing returned to the browser carries key material, the token or the webhook secret.
    const view = await getBatch(db.client, USER, (result as { batchId: string }).batchId);
    const toBrowser = JSON.stringify([result, view]);
    for (const secret of [PRIMARY, BACKUP, WEBHOOK_SECRET, sent.callback.token, "token_hash"]) {
      expect(toBrowser).not.toContain(secret);
    }
    expect(view.batch?.items).toHaveLength(2);
  });

  it("marks every row failed/workflow_unavailable when n8n does not answer 202, with secrets redacted", async () => {
    const db = await seed();
    const { deps: d } = deps(
      () =>
        new Response(
          JSON.stringify({ ok: false, message: `bad key ${PRIMARY} ${WEBHOOK_SECRET}` }),
          {
            status: 400,
          },
        ),
    );
    const result = await submitBatch(db.client, USER, { urls }, d);
    expect(result.ok).toBe(true);

    const items = db.tables["dm_batch_items"] ?? [];
    expect(items.map((r) => [r["status"], r["error"]])).toEqual([
      ["failed", "workflow_unavailable"],
      ["failed", "workflow_unavailable"],
    ]);
    const batch = db.tables["dm_batches"]?.[0] as Row;
    expect(batch["status"]).toBe("done");
    expect(String(batch["dispatch_error"])).toContain("[redacted]");
    expect(JSON.stringify([batch, items])).not.toContain(PRIMARY);
    expect(JSON.stringify([batch, items])).not.toContain(WEBHOOK_SECRET);
  });

  it("marks rows failed when n8n cannot be reached at all", async () => {
    const db = await seed();
    const { deps: d } = deps(() => Promise.reject(new TypeError("fetch failed")));
    await submitBatch(db.client, USER, { urls }, d);
    expect(db.tables["dm_batch_items"]?.every((r) => r["status"] === "failed")).toBe(true);
  });

  it("says so plainly when the webhook is not configured or the tables are not there yet", async () => {
    const db = await seed();
    const { deps: d } = deps(accepted);
    const unconfigured = await submitBatch(db.client, USER, { urls }, { ...d, env: {} });
    expect(unconfigured).toMatchObject({ ok: false, error: "workflow_not_configured" });

    const missing = fakeSupabase({ dm_user_settings: db.tables["dm_user_settings"] ?? [] }, [
      "dm_batches",
      "dm_user_api_keys",
    ]);
    const notReady = await submitBatch(missing.client, USER, { urls }, d);
    expect(notReady).toMatchObject({ ok: false, error: "bulk_not_ready" });
    expect(await listBackupKeys(missing.client, USER)).toEqual({ ready: false, keys: [] });
  });
});

describe("parallel lanes", () => {
  const twelve = Array.from({ length: 12 }, (_, i) => `https://www.linkedin.com/in/p${i + 1}`);

  it("sends 12 links as 5 calls at once, each lane in order", async () => {
    const db = await seed();
    const { deps: d, calls } = deps(accepted);
    await submitBatch(db.client, USER, { urls: twelve }, d);
    const lanes = calls.map((c) =>
      JSON.parse(String(c.init.body)).items.map(
        (i: Row) => String(i["linkedinUrl"]).split("/in/p")[1],
      ),
    );
    expect(lanes).toEqual([
      ["1", "6", "11"],
      ["2", "7", "12"],
      ["3", "8"],
      ["4", "9"],
      ["5", "10"],
    ]);
  });

  it("when n8n refuses one lane, only that lane's rows fail and the rest keep running", async () => {
    const db = await seed();
    const calls: string[] = [];
    const fetchMock = (async (_url: string, init: RequestInit) => {
      const body = String(init.body);
      calls.push(body);
      return body.includes("/in/p2") ? new Response("", { status: 500 }) : accepted();
    }) as unknown as typeof fetch;
    await submitBatch(db.client, USER, { urls: twelve }, { env, fetch: fetchMock, now: () => NOW });

    const byPosition = Object.fromEntries(
      (db.tables["dm_batch_items"] ?? []).map((r) => [r["position"], r["status"]]),
    );
    const failed = Object.keys(byPosition).filter((p) => byPosition[p] === "failed");
    expect(failed).toEqual(["2", "7", "12"]);
    expect(Object.values(byPosition).filter((v) => v === "queued")).toHaveLength(9);
    expect((db.tables["dm_batches"]?.[0] as Row)["status"]).toBe("running");
  });

  it("a retried row goes back to its own lane", async () => {
    const db = await seed();
    const { deps: down } = deps(() => new Response("", { status: 500 }));
    const result = await submitBatch(db.client, USER, { urls: twelve }, down);
    const batchId = (result as { batchId: string }).batchId;
    const rows = db.tables["dm_batch_items"] ?? [];
    const pick = (position: number) => String(rows.find((r) => r["position"] === position)?.["id"]);
    const { deps: d, calls } = deps(accepted);
    await retryBatchItems(db.client, USER, { batchId, itemIds: [pick(6), pick(11), pick(3)] }, d);
    const lanes = calls.map((c) =>
      JSON.parse(String(c.init.body)).items.map(
        (i: Row) => String(i["linkedinUrl"]).split("/in/p")[1],
      ),
    );
    expect(lanes).toEqual([["6", "11"], ["3"]]);
  });
});

describe("retryBatchItems", () => {
  async function failedBatch() {
    const db = await seed();
    const { deps: down } = deps(() => new Response("", { status: 500 }));
    const result = await submitBatch(db.client, USER, { urls }, down);
    const batchId = (result as { batchId: string }).batchId;
    const ids = (db.tables["dm_batch_items"] ?? []).map((r) => String(r["id"]));
    return { db, batchId, ids };
  }

  it("re-queues only the chosen failed rows, rotates the token and dispatches just those", async () => {
    const { db, batchId, ids } = await failedBatch();
    const oldHash = (db.tables["dm_batches"]?.[0] as Row)["callback_token_hash"];
    const { deps: d, calls } = deps(accepted);

    const result = await retryBatchItems(
      db.client,
      USER,
      { batchId, itemIds: [ids[1] as string] },
      d,
    );
    expect(result).toMatchObject({ ok: true, retried: 1 });

    const sent = JSON.parse(String(calls[0]?.init.body));
    expect(sent.batchId).toBe(batchId);
    expect(sent.items.map((i: Row) => i["id"])).toEqual([ids[1]]);
    const batch = db.tables["dm_batches"]?.[0] as Row;
    expect(batch["callback_token_hash"]).not.toBe(oldHash);
    expect(batch["callback_token_hash"]).toBe(await sha256Hex(sent.callback.token));
    expect(batch["status"]).toBe("running");
    expect(db.tables["dm_batch_items"]?.map((r) => r["status"])).toEqual(["failed", "queued"]);
  });

  it("refuses while the batch is still running, so in-flight rows keep their token", async () => {
    const { db, batchId, ids } = await failedBatch();
    (db.tables["dm_batch_items"]?.[0] as Row)["status"] = "queued";
    (db.tables["dm_batches"]?.[0] as Row)["updated_at"] = NOW.toISOString();
    const { deps: d, calls } = deps(accepted);
    const result = await retryBatchItems(
      db.client,
      USER,
      { batchId, itemIds: [ids[1] as string] },
      d,
    );
    expect(result).toMatchObject({ ok: false, error: "batch_running" });
    expect(calls).toHaveLength(0);
  });

  it("re-sends queued rows too once the batch has been silent for 20 minutes", async () => {
    const { db, batchId, ids } = await failedBatch();
    (db.tables["dm_batch_items"]?.[0] as Row)["status"] = "queued";
    (db.tables["dm_batches"]?.[0] as Row)["updated_at"] = new Date(
      NOW.getTime() - 21 * 60_000,
    ).toISOString();
    const { deps: d, calls } = deps(accepted);
    const result = await retryBatchItems(
      db.client,
      USER,
      { batchId, itemIds: [ids[1] as string] },
      d,
    );
    expect(result).toMatchObject({ ok: true, retried: 2 });
    expect(calls.flatMap((c) => JSON.parse(String(c.init.body)).items)).toHaveLength(2);
  });

  it("does nothing for rows that are not failed", async () => {
    const { db, batchId, ids } = await failedBatch();
    (db.tables["dm_batch_items"]?.[0] as Row)["status"] = "done";
    const { deps: d, calls } = deps(accepted);
    const result = await retryBatchItems(
      db.client,
      USER,
      { batchId, itemIds: [ids[0] as string] },
      d,
    );
    expect(result).toMatchObject({ ok: false, error: "nothing_to_retry" });
    expect(calls).toHaveLength(0);
  });
});

describe("backup keys", () => {
  it("stores ciphertext plus the last 4 characters, and never returns the key", async () => {
    const db = await seed();
    const result = await addBackupKey(db.client, USER, { label: "Spare", key: BACKUP });
    expect(result).toMatchObject({ ok: true, key: { label: "Spare", hint: "KEY9" } });
    const stored = db.tables["dm_user_api_keys"]?.[0] as Row;
    expect(String(stored["key_ciphertext"])).toMatch(/^v1\./);
    expect(JSON.stringify(stored)).not.toContain(BACKUP);

    const listed = await listBackupKeys(db.client, USER);
    expect(JSON.stringify([result, listed])).not.toContain(BACKUP);
    expect(JSON.stringify([result, listed])).not.toContain("v1.");
  });

  it("refuses a 51st backup key", async () => {
    const db = await seed({
      dm_user_api_keys: Array.from({ length: 50 }, (_, i) => ({
        id: `k${i}`,
        user_id: USER,
        position: i,
      })),
    });
    const result = await addBackupKey(db.client, USER, { label: "", key: BACKUP });
    expect(result).toMatchObject({ ok: false, error: "too_many_keys" });
    expect(db.tables["dm_user_api_keys"]).toHaveLength(50);
  });
});

describe("hosting runtime", () => {
  it("calls the global fetch unbound, as Cloudflare Workers require", async () => {
    // Workers throw "Illegal invocation" when fetch is called as a method of another object.
    vi.stubGlobal("fetch", function (this: unknown) {
      if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
      return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 202 }));
    });
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    try {
      const db = await seed();
      const result = await submitBatch(db.client, USER, { urls });
      expect(result.ok).toBe(true);
      expect(db.tables["dm_batch_items"]?.map((r) => r["status"])).toEqual(["queued", "queued"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
