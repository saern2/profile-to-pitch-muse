import { useEffect, useState, type FormEvent } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, NotebookPen } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAppAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";

type AuthMode = "signin" | "signup" | "forgot";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "Sign in to Fieldnote — LinkedIn DM writer" },
      { name: "description", content: "Sign in or create an account to save your business details and write research-based LinkedIn messages." },
      { property: "og:title", content: "Sign in to Fieldnote" },
      { property: "og:description", content: "Access your saved business settings and personalized LinkedIn DM workspace." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AuthPage,
});

function AuthPage() {
  const { user, loading } = useAppAuth();
  const navigate = useNavigate();
  const [mode, setMode] = useState<AuthMode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!loading && user) void navigate({ to: "/", replace: true });
  }, [loading, navigate, user]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    setErrorMessage("");
    try {
      if (mode === "signup") {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: { emailRedirectTo: window.location.origin },
        });
        if (error) throw error;
        if (data.session) {
          await navigate({ to: "/" });
        } else {
          setMessage("Check your email to confirm your account, then sign in.");
          setMode("signin");
        }
      } else if (mode === "signin") {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw error;
        await navigate({ to: "/" });
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: `${window.location.origin}/reset-password`,
        });
        if (error) throw error;
        setMessage("If an account exists for that address, a reset link is on its way.");
      }
      setPassword("");
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "That request could not be completed.");
    } finally {
      setBusy(false);
    }
  }

  const isForgot = mode === "forgot";
  const title = isForgot ? "Reset your password" : mode === "signup" ? "Create your account" : "Welcome back";
  const submitLabel = isForgot ? "Send reset link" : mode === "signup" ? "Create account" : "Sign in";

  return (
    <main className="flex min-h-screen flex-col bg-background">
      <header className="mx-auto flex w-full max-w-7xl items-center px-4 py-6 sm:px-6 lg:px-8">
        <Link to="/" className="flex items-center gap-3 text-foreground">
          <span className="grid size-9 place-items-center rounded-sm bg-primary text-primary-foreground">
            <NotebookPen aria-hidden="true" className="size-4" />
          </span>
          <span className="font-semibold">Fieldnote</span>
        </Link>
      </header>
      <div className="flex flex-1 items-center justify-center px-4 pb-14 pt-6">
        <section className="w-full max-w-md rounded-sm border border-border bg-card p-6 shadow-sm sm:p-8">
          {isForgot ? (
            <Button type="button" variant="ghost" size="sm" className="mb-5 -ml-2" onClick={() => setMode("signin")}>
              <ArrowLeft aria-hidden="true" />
              Back to sign in
            </Button>
          ) : null}
          <p className="text-xs font-semibold uppercase tracking-[0.12em] text-primary">Fieldnote workspace</p>
          <h1 className="mt-3 text-2xl font-semibold">{title}</h1>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            {isForgot
              ? "Enter the email address linked to your account."
              : mode === "signup"
                ? "Your business settings will be ready whenever you sign in."
                : "Sign in to continue to your LinkedIn DM workspace."}
          </p>

          <form onSubmit={handleSubmit} className="mt-7 space-y-5">
            <div className="space-y-2">
              <Label htmlFor="auth-email">Email</Label>
              <Input
                id="auth-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
              />
            </div>
            {!isForgot ? (
              <div className="space-y-2">
                <Label htmlFor="auth-password">Password</Label>
                <Input
                  id="auth-password"
                  type="password"
                  autoComplete={mode === "signup" ? "new-password" : "current-password"}
                  minLength={mode === "signup" ? 8 : undefined}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                />
              </div>
            ) : null}
            {message ? <p role="status" className="text-sm leading-6 text-primary">{message}</p> : null}
            {errorMessage ? <p role="alert" className="text-sm leading-6 text-destructive">{errorMessage}</p> : null}
            <Button type="submit" className="w-full" size="lg" disabled={busy || loading}>
              {busy ? "Please wait…" : submitLabel}
            </Button>
          </form>

          {!isForgot ? (
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 text-sm">
              <Button
                type="button"
                variant="link"
                className="h-auto p-0"
                onClick={() => {
                  setMode("forgot");
                  setMessage("");
                  setErrorMessage("");
                }}
              >
                Forgot password?
              </Button>
              <span className="text-muted-foreground">
                {mode === "signup" ? "Already have an account?" : "New here?"}{" "}
                <Button
                  type="button"
                  variant="link"
                  className="h-auto p-0"
                  onClick={() => {
                    setMode(mode === "signup" ? "signin" : "signup");
                    setMessage("");
                    setErrorMessage("");
                  }}
                >
                  {mode === "signup" ? "Sign in" : "Create account"}
                </Button>
              </span>
            </div>
          ) : null}
        </section>
      </div>
    </main>
  );
}