import { useEffect, useState, type FormEvent } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { NotebookPen } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/reset-password")({
  head: () => ({
    meta: [
      { title: "Choose a new password — Fieldnote" },
      { name: "description", content: "Set a new password for your Fieldnote account." },
      { property: "og:title", content: "Choose a new password — Fieldnote" },
      { property: "og:description", content: "Restore access to your Fieldnote workspace." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ResetPasswordPage,
});

function ResetPasswordPage() {
  const navigate = useNavigate();
  const [checkingLink, setCheckingLink] = useState(true);
  const [isRecovery, setIsRecovery] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const hash = new URLSearchParams(window.location.hash.slice(1));
    setIsRecovery(hash.get("type") === "recovery");
    setCheckingLink(false);
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");
    setErrorMessage("");
    if (password !== confirmPassword) {
      setErrorMessage("The passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      setMessage("Your password has been updated.");
      await navigate({ to: "/" });
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "The password could not be updated.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen flex-col bg-background">
      <header className="mx-auto flex w-full max-w-7xl items-center px-4 py-6 sm:px-6 lg:px-8">
        <Link to="/auth" className="flex items-center gap-3 text-foreground">
          <span className="grid size-9 place-items-center rounded-sm bg-primary text-primary-foreground">
            <NotebookPen aria-hidden="true" className="size-4" />
          </span>
          <span className="font-semibold">Fieldnote</span>
        </Link>
      </header>
      <div className="flex flex-1 items-center justify-center px-4 pb-14 pt-6">
        <section className="w-full max-w-md rounded-sm border border-border bg-card p-6 shadow-sm sm:p-8">
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-primary">Account recovery</p>
          <h1 className="mt-3 text-2xl font-semibold">Choose a new password</h1>
          {checkingLink ? (
            <p className="mt-4 text-sm text-muted-foreground">Checking your reset link…</p>
          ) : !isRecovery ? (
            <div className="mt-4 space-y-4">
              <p role="alert" className="text-sm leading-6 text-muted-foreground">
                This reset link is invalid or has expired. Request a new one to continue.
              </p>
              <Button asChild variant="outline">
                <Link to="/auth">Return to sign in</Link>
              </Button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="mt-6 space-y-5">
              <div className="space-y-2">
                <Label htmlFor="new-password">New password</Label>
                <Input id="new-password" type="password" autoComplete="new-password" minLength={8} value={password} onChange={(event) => setPassword(event.target.value)} required />
              </div>
              <div className="space-y-2">
                <Label htmlFor="confirm-password">Confirm new password</Label>
                <Input id="confirm-password" type="password" autoComplete="new-password" minLength={8} value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} required />
              </div>
              {message ? <p role="status" className="text-sm text-primary">{message}</p> : null}
              {errorMessage ? <p role="alert" className="text-sm text-destructive">{errorMessage}</p> : null}
              <Button type="submit" className="w-full" disabled={busy}>
                {busy ? "Updating…" : "Update password"}
              </Button>
            </form>
          )}
        </section>
      </div>
    </main>
  );
}