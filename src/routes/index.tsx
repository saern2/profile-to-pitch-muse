import { useEffect, useState, type FormEvent } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Check, Clipboard, LoaderCircle, MessageCircle, Sparkles } from "lucide-react";

import { AppFrame } from "@/components/app-frame";
import { BulkPanel } from "@/components/bulk-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAppAuth } from "@/lib/auth-context";
import { getDmSettings, generateLinkedInDm } from "@/lib/dm.functions";
import type { BusinessSettings, WorkflowResult } from "@/lib/dm-contract";

const BATCH_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const Route = createFileRoute("/")({
  validateSearch: (search: Record<string, unknown>): { batch?: string; mode?: "bulk" } => {
    const batch = typeof search["batch"] === "string" ? search["batch"] : "";
    return {
      ...(BATCH_ID_PATTERN.test(batch) && { batch }),
      ...(search["mode"] === "bulk" && { mode: "bulk" as const }),
    };
  },
  head: () => ({
    meta: [
      { title: "ConvoConnect — Researched LinkedIn messages" },
      { name: "description", content: "Turn a LinkedIn profile into a thoughtful, research-based direct message tailored to your business." },
      { property: "og:title", content: "ConvoConnect — Researched LinkedIn messages" },
      { property: "og:description", content: "Create a personalized LinkedIn message from profile research and your business context." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: DmWriterPage,
});

function describeValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value) ?? "";
  } catch {
    return "";
  }
}

function DmWriterPage() {
  const { user, loading: authLoading } = useAppAuth();
  const navigate = useNavigate();
  const search = Route.useSearch();
  const bulkMode = Boolean(search.batch) || search.mode === "bulk";
  const loadSettings = useServerFn(getDmSettings);
  const generate = useServerFn(generateLinkedInDm);
  const [settings, setSettings] = useState<BusinessSettings | null>(null);
  const [loadingSettings, setLoadingSettings] = useState(true);
  const [settingsError, setSettingsError] = useState("");
  const [linkedinUrl, setLinkedinUrl] = useState("");
  const [context, setContext] = useState("");
  const [result, setResult] = useState<WorkflowResult | null>(null);
  const [generating, setGenerating] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      void navigate({ to: "/auth", replace: true });
      return;
    }
    let active = true;
    setLoadingSettings(true);
    void loadSettings()
      .then(({ settings: saved }) => {
        if (!active) return;
        if (!saved) {
          void navigate({ to: "/settings", replace: true });
          return;
        }
        setSettings(saved);
        setLoadingSettings(false);
      })
      .catch(() => {
        if (!active) return;
        setSettingsError("Your settings could not be loaded. Refresh to try again.");
        setLoadingSettings(false);
      });
    return () => {
      active = false;
    };
  }, [authLoading, loadSettings, navigate, user]);

  useEffect(() => {
    if (!generating) {
      setElapsedSeconds(0);
      return;
    }
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [generating]);

  async function handleGenerate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setGenerating(true);
    setCopied(false);
    setResult(null);
    try {
      const response = await generate({ data: { linkedinUrl, context } });
      setResult(response);
    } catch {
      setResult({ ok: false, error: "request_failed", message: "The request could not be completed. Please try again." });
    } finally {
      setGenerating(false);
    }
  }

  async function handleCopy() {
    if (!result?.ok) return;
    try {
      await navigator.clipboard.writeText(result.dm);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  if (authLoading || loadingSettings || !user || !settings) {
    return (
      <AppFrame>
        <main className="mx-auto flex min-h-[50vh] max-w-6xl items-center justify-center px-4">
          <div className="flex items-center gap-3 text-sm text-muted-foreground" aria-live="polite">
            <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
            {settingsError || "Opening your workspace…"}
          </div>
        </main>
      </AppFrame>
    );
  }

  return (
    <AppFrame>
      <main className="mx-auto max-w-7xl px-4 pb-14 pt-10 sm:px-6 lg:px-8">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-border pb-7">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-primary">Profile research · personalized outreach</p>
            <h1 className="mt-3 text-3xl font-semibold sm:text-4xl">Know them before you write.</h1>
          </div>
          <p className="max-w-sm text-sm leading-6 text-muted-foreground">
            Drafting for <span className="font-medium text-foreground">{settings.senderCompany}</span>
          </p>
        </div>

        <div
          role="group"
          aria-label="How many profiles"
          className="mb-8 inline-flex rounded-sm border border-border p-1"
        >
          <Button
            type="button"
            size="sm"
            variant={bulkMode ? "ghost" : "secondary"}
            aria-pressed={!bulkMode}
            onClick={() => void navigate({ to: "/", search: {} })}
          >
            Single profile
          </Button>
          <Button
            type="button"
            size="sm"
            variant={bulkMode ? "secondary" : "ghost"}
            aria-pressed={bulkMode}
            onClick={() => void navigate({ to: "/", search: { mode: "bulk" } })}
          >
            Bulk, up to 25
          </Button>
        </div>

        {bulkMode ? (
          <BulkPanel
            batchId={search.batch}
            onBatchChange={(batch) =>
              void navigate({ to: "/", search: batch ? { batch } : { mode: "bulk" } })
            }
          />
        ) : null}

        <div
          hidden={bulkMode}
          className={
            bulkMode
              ? undefined
              : "grid gap-10 lg:grid-cols-[minmax(0,0.88fr)_minmax(0,1.12fr)] lg:gap-12"
          }
        >
          <section aria-labelledby="profile-heading">
            <h2 id="profile-heading" className="text-lg font-semibold">Prospect profile</h2>
            <form onSubmit={handleGenerate} className="mt-6 space-y-6">
              <div className="space-y-2">
                <Label htmlFor="linkedin-url">LinkedIn profile URL</Label>
                <Input
                  id="linkedin-url"
                  type="url"
                  inputMode="url"
                  placeholder="https://www.linkedin.com/in/..."
                  value={linkedinUrl}
                  onChange={(event) => setLinkedinUrl(event.target.value)}
                  required
                  maxLength={500}
                  autoComplete="url"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="personal-context">A little extra context <span className="font-normal text-muted-foreground">· optional</span></Label>
                <Textarea
                  id="personal-context"
                  rows={4}
                  maxLength={3000}
                  placeholder="For example, they commented on your post about follow-ups."
                  value={context}
                  onChange={(event) => setContext(event.target.value)}
                />
              </div>
              <div className="flex flex-wrap items-center gap-4">
                <Button type="submit" size="lg" disabled={generating || !linkedinUrl.trim()}>
                  {generating ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> : <Sparkles aria-hidden="true" />}
                  {generating ? "Researching profile…" : "Research & write DM"}
                </Button>
                <span className="text-xs text-muted-foreground">Your business details are included automatically.</span>
              </div>
            </form>
            <div className="mt-10 border-t border-border pt-5">
              <p className="text-sm leading-6 text-muted-foreground">
                I cover the scraping cost. If anything goes wrong,{" "}
                <a className="font-medium text-primary underline underline-offset-4" href="https://wa.me/+923103011955" target="_blank" rel="noreferrer">
                  message me on WhatsApp
                </a>.
              </p>
            </div>
          </section>

          <section aria-labelledby="draft-heading" className="min-h-[28rem] border-t border-border pt-6 lg:min-h-[34rem] lg:border-l lg:border-t-0 lg:pl-10 lg:pt-0">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.12em] text-primary">Personalized draft</p>
                <h2 id="draft-heading" className="mt-2 text-lg font-semibold">Your message</h2>
              </div>
              {result?.ok ? (
                <Button type="button" variant="outline" size="sm" onClick={handleCopy} aria-label="Copy draft to clipboard">
                  {copied ? <Check aria-hidden="true" /> : <Clipboard aria-hidden="true" />}
                  {copied ? "Copied" : "Copy draft"}
                </Button>
              ) : null}
            </div>

            {generating ? (
              <div className="mt-7 rounded-sm border border-border bg-card px-5 py-6 sm:px-7">
                <div className="flex items-start gap-4">
                  <span className="grid size-10 shrink-0 place-items-center rounded-sm bg-secondary text-primary">
                    <LoaderCircle aria-hidden="true" className="size-5 animate-spin" />
                  </span>
                  <div>
                    <p className="font-medium">Researching the profile and writing your DM</p>
                    <p className="mt-2 text-sm leading-6 text-muted-foreground">
                      This usually takes 30–120 seconds. You can keep this page open while it runs.
                    </p>
                    <p className="mt-3 text-xs tabular-nums text-muted-foreground">Elapsed {elapsedSeconds}s</p>
                  </div>
                </div>
              </div>
            ) : result?.ok ? (
              <div aria-live="polite" className="mt-7 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
                  <p className="font-medium text-foreground">{result.prospect.fullName || result.prospect.firstName || "Prospect"}</p>
                  <p>{result.words ?? "—"} words · {result.model}</p>
                </div>
                <blockquote className="whitespace-pre-wrap rounded-sm border border-border bg-card px-5 py-6 text-base leading-7 sm:px-7 sm:text-lg">
                  {result.dm}
                </blockquote>
                <div className="grid gap-4 border-y border-border py-5 sm:grid-cols-2">
                  {result.passedChecks !== undefined ? (
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">Checks</p>
                      <p className="mt-1 text-sm">{typeof result.passedChecks === "boolean" ? (result.passedChecks ? "Passed" : "Review suggested") : describeValue(result.passedChecks)}</p>
                    </div>
                  ) : null}
                  {result.fit !== undefined ? (
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">Fit</p>
                      <p className="mt-1 text-sm">{describeValue(result.fit)}</p>
                    </div>
                  ) : null}
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">Flags</p>
                    <p className="mt-1 text-sm">{result.flags.length ? result.flags.join(" · ") : "None"}</p>
                  </div>
                  {result.principlesUsed.length ? (
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">Principles used</p>
                      <p className="mt-1 text-sm">{result.principlesUsed.join(" · ")}</p>
                    </div>
                  ) : null}
                </div>
              </div>
            ) : result ? (
              <div role="alert" className="mt-7 rounded-sm border border-destructive/30 bg-destructive/5 px-5 py-5">
                <div className="flex items-start gap-3">
                  <MessageCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
                  <div>
                    <p className="font-medium">The message wasn’t ready</p>
                    <p className="mt-1 text-sm leading-6 text-muted-foreground">{result.message}</p>
                  </div>
                </div>
              </div>
            ) : (
              <div className="mt-7 flex min-h-64 flex-col items-center justify-center border border-dashed border-border px-6 text-center">
                <span className="grid size-11 place-items-center rounded-sm bg-secondary text-primary">
                  <Sparkles aria-hidden="true" className="size-5" />
                </span>
                <p className="mt-4 font-medium">Your personalized draft will appear here.</p>
                <p className="mt-2 max-w-sm text-sm leading-6 text-muted-foreground">
                  Add or update your business details in{" "}
                  <Link to="/settings" className="font-medium text-primary underline underline-offset-4">Settings</Link>.
                </p>
              </div>
            )}
          </section>
        </div>
      </main>
    </AppFrame>
  );
}