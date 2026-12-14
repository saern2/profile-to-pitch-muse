import type { Tables } from "@/integrations/supabase/types";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import {
  toClientSettings,
  type BusinessSettings,
  type BusinessSettingsInput,
  type PersistedDmSettings,
} from "./dm-contract";

type DmSettingsRow = Tables<"dm_user_settings">;
type UserScopedClient = SupabaseClient<Database>;

export class EncryptionSecretUnavailableError extends Error {
  constructor() {
    super("Secure key storage is not available.");
    this.name = "EncryptionSecretUnavailableError";
  }
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function getEncryptionKey(): Promise<CryptoKey> {
  const secret = process.env["OPENROUTER_KEY_ENCRYPTION_SECRET"];
  if (!secret) throw new EncryptionSecretUnavailableError();
  const material = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return crypto.subtle.importKey("raw", material, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export async function encryptProviderKey(value: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    await getEncryptionKey(),
    new TextEncoder().encode(value),
  );
  const combined = new Uint8Array(iv.length + encrypted.byteLength);
  combined.set(iv);
  combined.set(new Uint8Array(encrypted), iv.length);
  return `v1.${encodeBase64(combined)}`;
}

export async function decryptProviderKey(value: string): Promise<string> {
  if (!value.startsWith("v1.")) throw new Error("Saved key format is not supported.");
  const bytes = decodeBase64(value.slice(3));
  const iv = bytes.slice(0, 12);
  const encrypted = bytes.slice(12);
  const decrypted = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv },
    await getEncryptionKey(),
    encrypted,
  );
  return new TextDecoder().decode(decrypted);
}

async function loadRow(supabase: UserScopedClient, userId: string): Promise<DmSettingsRow | null> {
  const { data, error } = await supabase
    .from("dm_user_settings")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error("Your business settings could not be loaded.");
  return data;
}

export async function getUserDmSettings(
  supabase: UserScopedClient,
  userId: string,
): Promise<BusinessSettings | null> {
  const row = await loadRow(supabase, userId);
  return row ? toClientSettings(row as PersistedDmSettings) : null;
}

export async function saveUserDmSettings(
  supabase: UserScopedClient,
  userId: string,
  input: BusinessSettingsInput,
): Promise<BusinessSettings> {
  const { data: existing, error: existingError } = await supabase
    .from("dm_user_settings")
    .select("openrouter_key_ciphertext")
    .eq("user_id", userId)
    .maybeSingle();
  if (existingError) throw new Error("Your settings could not be saved. Please try again.");

  const suppliedKey = input.openrouterKey?.trim();
  const encryptedKey = suppliedKey
    ? await encryptProviderKey(suppliedKey)
    : existing?.openrouter_key_ciphertext;
  if (!encryptedKey) throw new Error("An OpenRouter key is required before saving.");

  const optionalText = (value: string | undefined) => value?.trim() || null;
  const { data, error } = await supabase
    .from("dm_user_settings")
    .upsert(
      {
        user_id: userId,
        sender_name: input.senderName,
        sender_company: input.senderCompany,
        offer_summary: input.offerSummary,
        target_audience: optionalText(input.targetAudience),
        pain_points: optionalText(input.painPoints),
        desired_cta: optionalText(input.desiredCTA),
        tone: optionalText(input.tone),
        max_chars: input.maxChars,
        model: input.model,
        openrouter_key_ciphertext: encryptedKey,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" },
    )
    .select("*")
    .single();
  if (error || !data) throw new Error("Your settings could not be saved. Please try again.");
  return toClientSettings(data as PersistedDmSettings);
}

export async function getDmSettingsForGeneration(
  supabase: UserScopedClient,
  userId: string,
): Promise<
  | { settings: BusinessSettings; openrouterKey: string }
  | { settings: BusinessSettings; keyNeedsReplacement: true }
  | null
> {
  const row = await loadRow(supabase, userId);
  if (!row) return null;

  const settings = toClientSettings(row as PersistedDmSettings);
  try {
    return {
      settings,
      openrouterKey: await decryptProviderKey(row.openrouter_key_ciphertext),
    };
  } catch (error) {
    if (error instanceof EncryptionSecretUnavailableError) throw error;
    return { settings, keyNeedsReplacement: true };
  }
}