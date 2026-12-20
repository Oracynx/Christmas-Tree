import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { MeResponse, SelfUser, TreeSummary } from '@gift-tree/core';
import { getMe, isAbortError } from './api';

export type AuthStatus = 'loading' | 'ready';

export interface AuthState {
  status: AuthStatus;
  user: SelfUser | null;
  tree: TreeSummary | null;
  /** True right after the user chose "退出登录" (so guards can land on `/` instead of `/login`). */
  loggedOut: boolean;
}

export interface AuthContextValue extends AuthState {
  /** Re-reads `/api/auth/me`. Keeps the current session if the network hiccups. */
  refresh: () => Promise<MeResponse | null>;
  setSession: (session: { user: SelfUser; tree: TreeSummary | null }) => void;
  setTree: (tree: TreeSummary | null) => void;
  setUser: (user: SelfUser | null) => void;
  clearSession: (reason?: 'logout' | 'expired') => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({
    status: 'loading',
    user: null,
    tree: null,
    loggedOut: false,
  });

  const refresh = useCallback(async (): Promise<MeResponse | null> => {
    try {
      const me = await getMe();
      setState((prev) => ({
        status: 'ready',
        user: me.user,
        tree: me.tree,
        loggedOut: me.user ? false : prev.loggedOut,
      }));
      return me;
    } catch (error) {
      if (isAbortError(error)) return null;
      // Never turn a transient network failure into a scary error on first paint:
      // fall back to the guest view (or keep the existing session if we already had one).
      setState((prev) =>
        prev.status === 'loading'
          ? { status: 'ready', user: null, tree: null, loggedOut: false }
          : prev,
      );
      return null;
    }
  }, []);

  const setSession = useCallback((session: { user: SelfUser; tree: TreeSummary | null }) => {
    setState({ status: 'ready', user: session.user, tree: session.tree, loggedOut: false });
  }, []);

  const setTree = useCallback((tree: TreeSummary | null) => {
    setState((prev) => ({ ...prev, tree }));
  }, []);

  const setUser = useCallback((user: SelfUser | null) => {
    setState((prev) => ({ ...prev, user }));
  }, []);

  const clearSession = useCallback((reason: 'logout' | 'expired' = 'expired') => {
    setState({ status: 'ready', user: null, tree: null, loggedOut: reason === 'logout' });
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const value = useMemo<AuthContextValue>(
    () => ({ ...state, refresh, setSession, setTree, setUser, clearSession }),
    [state, refresh, setSession, setTree, setUser, clearSession],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside <AuthProvider>');
  return context;
}
