import { useEffect, useState, type FormEvent } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { KeyRound, LoaderCircle, Save } from "lucide-react";

import { AppFrame } from "@/components/app-frame";
import { BackupKeysSection } from "@/components/backup-keys";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAppAuth } from "@/lib/auth-context";
import { DEFAULT_MAX_CHARS, DEFAULT_MODEL, type BusinessSettings } from "@/lib/dm-contract";
import { getDmSettings, saveDmSettings } from "@/lib/dm.functions";

export const Route = createFileRoute("/settings")({
  head: () => ({
    meta: [
      { title: "Business settings — ConvoConnect" },
      { name: "description", content: "Manage the business context and OpenRouter key used for your personalized LinkedIn DMs." },
      { property: "og:title", content: "Business settings — ConvoConnect" },
      { property: "og:description", content: "Update your saved business context and model preferences." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SettingsPage,
});

type SettingsForm = {
  senderName: string;
  senderCompany: string;
  offerSummary: string;
  targetAudience: string;
  painPoints: string;
  desiredCTA: string;
  tone: string;
  maxChars: string;
  model: string;
  openrouterKey: string;
};

function blankForm(settings: BusinessSettings | null): SettingsForm {
  return {
    senderName: settings?.senderName ?? "",
    senderCompany: settings?.senderCompany ?? "",
    offerSummary: settings?.offerSummary ?? "",
    targetAudience: settings?.targetAudience ?? "",
    painPoints: settings?.painPoints ?? "",
    desiredCTA: settings?.desiredCTA ?? "",
    tone: settings?.tone ?? "",
    maxChars: String(settings?.maxChars ?? DEFAULT_MAX_CHARS),
    model: settings?.model ?? DEFAULT_MODEL,
    openrouterKey: "",
  };
}

function SettingsPage() {
  const { user, loading: authLoading } = useAppAuth();
  const navigate = useNavigate();
  const loadSettings = useServerFn(getDmSettings);
  const saveSettings = useServerFn(saveDmSettings);
  const [form, setForm] = useState<SettingsForm>(blankForm(null));
  const [hasSavedKey, setHasSavedKey] = useState(false);
  const [loadingSettings, setLoadingSettings] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [successMessage, setSuccessMessage] = useState("");

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      void navigate({ to: "/auth", replace: true });
      return;
    }
    let active = true;
    setLoadingSettings(true);
    void loadSettings()
      .then(({ settings }) => {
        if (!active) return;
        setForm(blankForm(settings));
        setHasSavedKey(settings?.hasOpenrouterKey ?? false);
        setLoadingSettings(false);
      })
      .catch(() => {
        if (!active) return;
        setErrorMessage("Your saved settings could not be loaded. Refresh and try again.");
        setLoadingSettings(false);
      });
    return () => {
      active = false;
    };
  }, [authLoading, loadSettings, navigate, user]);

  function updateField<K extends keyof SettingsForm>(field: K, value: SettingsForm[K]) {
    setForm((current) => ({ ...current, [field]: value }));
    setSuccessMessage("");
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage("");
    setSuccessMessage("");
    if (!hasSavedKey && !form.openrouterKey.trim()) {
      setErrorMessage("Enter your OpenRouter key before saving these settings.");
      return;
    }
    setSaving(true);
    try {
      const saved = await saveSettings({
        data: {
          senderName: form.senderName,
          senderCompany: form.senderCompany,
          offerSummary: form.offerSummary,
          targetAudience: form.targetAudience,
          painPoints: form.painPoints,
          desiredCTA: form.desiredCTA,
          tone: form.tone,
          maxChars: Number(form.maxChars),
          model: form.model,
          openrouterKey: form.openrouterKey,
        },
      });
      setHasSavedKey(saved.hasOpenrouterKey);
      setForm((current) => ({ ...current, openrouterKey: "" }));
      setSuccessMessage("Your settings are saved.");
    } catch {
      setErrorMessage("Your settings could not be saved. Check the fields and try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <AppFrame>
      <main className="mx-auto max-w-5xl px-4 pb-16 pt-10 sm:px-6 lg:px-8">
        <div className="mb-9 border-b border-border pb-7">
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-primary">Workspace</p>
          <h1 className="mt-3 text-3xl font-semibold">Business settings</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
            These details travel with each profile request. Your OpenRouter key stays private to your account.
          </p>
        </div>

        {loadingSettings ? (
          <div className="flex items-center gap-3 py-12 text-sm text-muted-foreground" aria-live="polite">
            <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
            Loading your settings…
          </div>
        ) : (
          <form onSubmit={handleSave} className="space-y-10">
            <section aria-labelledby="business-heading">
              <div className="grid gap-2 border-b border-border pb-4 sm:grid-cols-[minmax(0,0.65fr)_minmax(0,1.35fr)] sm:gap-8">
                <div>
                  <h2 id="business-heading" className="font-semibold">Your business</h2>
                  <p className="mt-1 text-sm leading-6 text-muted-foreground">The information used to personalize each draft.</p>
                </div>
                <div className="grid gap-5 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="sender-name">Your name <span aria-hidden="true" className="text-destructive">*</span></Label>
                    <Input id="sender-name" value={form.senderName} onChange={(event) => updateField("senderName", event.target.value)} required maxLength={160} autoComplete="name" />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="sender-company">Company <span aria-hidden="true" className="text-destructive">*</span></Label>
                    <Input id="sender-company" value={form.senderCompany} onChange={(event) => updateField("senderCompany", event.target.value)} required maxLength={200} autoComplete="organization" />
                  </div>
                  <div className="space-y-2 sm:col-span-2">
                    <Label htmlFor="offer-summary">What you offer <span aria-hidden="true" className="text-destructive">*</span></Label>
                    <Textarea id="offer-summary" value={form.offerSummary} onChange={(event) => updateField("offerSummary", event.target.value)} required maxLength={4000} rows={4} />
                  </div>
                  <div className="space-y-2 sm:col-span-2">
                    <Label htmlFor="target-audience">Who you help</Label>
                    <Textarea id="target-audience" value={form.targetAudience} onChange={(event) => updateField("targetAudience", event.target.value)} maxLength={3000} rows={2} placeholder="The people or teams your offer is best for" />
                  </div>
                  <div className="space-y-2 sm:col-span-2">
                    <Label htmlFor="pain-points">Problems you solve</Label>
                    <Textarea id="pain-points" value={form.painPoints} onChange={(event) => updateField("painPoints", event.target.value)} maxLength={3000} rows={2} />
                  </div>
                  <div className="space-y-2 sm:col-span-2">
                    <Label htmlFor="desired-cta">Preferred next step</Label>
                    <Input id="desired-cta" value={form.desiredCTA} onChange={(event) => updateField("desiredCTA", event.target.value)} maxLength={1500} placeholder="Optional invitation or call to action" />
                  </div>
                  <div className="space-y-2 sm:col-span-2">
                    <Label htmlFor="tone">Preferred tone</Label>
                    <Input id="tone" value={form.tone} onChange={(event) => updateField("tone", event.target.value)} maxLength={300} placeholder="Optional, for example: warm and concise" />
                  </div>
                </div>
              </div>
            </section>

            <section aria-labelledby="generation-heading">
              <div className="grid gap-2 border-b border-border pb-4 sm:grid-cols-[minmax(0,0.65fr)_minmax(0,1.35fr)] sm:gap-8">
                <div>
                  <h2 id="generation-heading" className="font-semibold">Draft preferences</h2>
                  <p className="mt-1 text-sm leading-6 text-muted-foreground">A few defaults for the generated message.</p>
                </div>
                <div className="grid gap-5 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="max-chars">Maximum characters</Label>
                    <Input id="max-chars" type="number" min={1} max={10000} value={form.maxChars} onChange={(event) => updateField("maxChars", event.target.value)} required />
                    <p className="text-xs text-muted-foreground">Default: {DEFAULT_MAX_CHARS}</p>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="model">OpenRouter model</Label>
                    <Input id="model" value={form.model} onChange={(event) => updateField("model", event.target.value)} required maxLength={150} />
                    <p className="text-xs text-muted-foreground">Default: {DEFAULT_MODEL}</p>
                  </div>
                </div>
              </div>
            </section>

            <section aria-labelledby="key-heading">
              <div className="grid gap-2 border-b border-border pb-4 sm:grid-cols-[minmax(0,0.65fr)_minmax(0,1.35fr)] sm:gap-8">
                <div>
                  <h2 id="key-heading" className="flex items-center gap-2 font-semibold">
                    <KeyRound aria-hidden="true" className="size-4 text-primary" />
                    OpenRouter key
                  </h2>
                  <p className="mt-1 text-sm leading-6 text-muted-foreground">Required by the writing workflow.</p>
                </div>
                <div className="space-y-3">
                  {hasSavedKey ? (
                    <p className="flex items-center gap-2 text-sm text-primary">
                      <span className="size-2 rounded-full bg-primary" aria-hidden="true" />
                      Key saved. Enter a replacement only to change it.
                    </p>
                  ) : null}
                  <div className="space-y-2">
                    <Label htmlFor="openrouter-key">{hasSavedKey ? "Replace key" : "API key"}</Label>
                    <Input
                      id="openrouter-key"
                      type="password"
                      autoComplete="new-password"
                      value={form.openrouterKey}
                      onChange={(event) => updateField("openrouterKey", event.target.value)}
                      required={!hasSavedKey}
                      placeholder={hasSavedKey ? "Leave blank to keep the saved key" : "Paste your OpenRouter key"}
                      maxLength={1200}
                    />
                    <p className="text-xs leading-5 text-muted-foreground">
                      The key is encrypted before it is saved and is never shown again.
                    </p>
                  </div>
                </div>
              </div>
            </section>

            {errorMessage ? <p role="alert" className="text-sm text-destructive">{errorMessage}</p> : null}
            {successMessage ? <p role="status" className="text-sm text-primary">{successMessage}</p> : null}
            <div className="flex flex-wrap items-center justify-between gap-4">
              <p className="text-xs text-muted-foreground">Signed in as {user?.email}</p>
              <Button type="submit" size="lg" disabled={saving}>
                {saving ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> : <Save aria-hidden="true" />}
                {saving ? "Saving…" : "Save settings"}
              </Button>
            </div>
          </form>
        )}
        {!loadingSettings && hasSavedKey ? <BackupKeysSection /> : null}
      </main>
    </AppFrame>
  );
}