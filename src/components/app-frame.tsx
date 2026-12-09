import { useState, type ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { NotebookPen } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";

import { Button } from "@/components/ui/button";
import { useAppAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";

export function AppFrame({ children }: { children: ReactNode }) {
  const { user } = useAppAuth();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [signOutError, setSignOutError] = useState("");
  const [signingOut, setSigningOut] = useState(false);

  async function handleSignOut() {
    setSigningOut(true);
    setSignOutError("");
    try {
      await queryClient.cancelQueries();
      queryClient.clear();
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      await navigate({ to: "/auth", replace: true });
    } catch {
      setSignOutError("Could not sign out. Please try again.");
      setSigningOut(false);
    }
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-border bg-background">
        <div className="mx-auto flex min-h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <Link to="/" className="flex min-w-0 items-center gap-3 text-foreground no-underline">
            <span className="grid size-9 shrink-0 place-items-center rounded-sm bg-primary text-primary-foreground">
              <NotebookPen aria-hidden="true" className="size-4" />
            </span>
            <span className="min-w-0">
              <span className="block font-semibold leading-tight">Fieldnote</span>
              <span className="hidden text-[10px] font-medium uppercase tracking-[0.12em] text-muted-foreground sm:block">
                LinkedIn research writer
              </span>
            </span>
          </Link>
          <nav aria-label="Account" className="flex shrink-0 items-center gap-2 sm:gap-4">
            <span className="hidden max-w-48 truncate text-sm text-muted-foreground md:block">
              {user?.email}
            </span>
            <Link
              to="/settings"
              className="rounded-sm px-2 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
            >
              Settings
            </Link>
            <Button type="button" variant="outline" size="sm" onClick={handleSignOut} disabled={signingOut}>
              {signingOut ? "Signing out…" : "Sign out"}
            </Button>
          </nav>
        </div>
      </header>
      {signOutError ? (
        <p role="alert" className="mx-auto max-w-7xl px-4 pt-3 text-sm text-destructive sm:px-6 lg:px-8">
          {signOutError}
        </p>
      ) : null}
      {children}
    </div>
  );
}