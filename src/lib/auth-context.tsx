import { createContext, useContext } from "react";
import type { User } from "@supabase/supabase-js";

export type AppAuthState = {
  user: User | null;
  loading: boolean;
};

export const AuthContext = createContext<AppAuthState>({ user: null, loading: true });

export function useAppAuth(): AppAuthState {
  return useContext(AuthContext);
}