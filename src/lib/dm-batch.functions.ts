import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  addBackupKeyInputSchema,
  batchIdInputSchema,
  removeBackupKeyInputSchema,
  retryBatchInputSchema,
  submitBatchInputSchema,
} from "./dm-contract";
import {
  addBackupKey,
  getBatch,
  listBackupKeys,
  removeBackupKey,
  retryBatchItems,
  submitBatch,
} from "./dm-batch.server";

export const submitDmBatch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => submitBatchInputSchema.parse(input))
  .handler(async ({ data, context }) => submitBatch(context.supabase, context.userId, data));

export const getDmBatch = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => batchIdInputSchema.parse(input))
  .handler(async ({ data, context }) => getBatch(context.supabase, context.userId, data.batchId));

export const retryDmBatchItems = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => retryBatchInputSchema.parse(input))
  .handler(async ({ data, context }) => retryBatchItems(context.supabase, context.userId, data));

export const listOpenrouterKeys = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => listBackupKeys(context.supabase, context.userId));

export const addOpenrouterKey = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => addBackupKeyInputSchema.parse(input))
  .handler(async ({ data, context }) => addBackupKey(context.supabase, context.userId, data));

export const removeOpenrouterKey = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => removeBackupKeyInputSchema.parse(input))
  .handler(async ({ data, context }) => removeBackupKey(context.supabase, context.userId, data.id));
