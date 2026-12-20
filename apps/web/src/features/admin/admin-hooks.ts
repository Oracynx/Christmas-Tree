import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DependencyList,
  type Dispatch,
  type SetStateAction,
} from 'react';
import { getErrorMessage, isAbortError } from '../../lib/api';

export interface AdminListOptions {
  handleAuthFailure: (error: unknown) => boolean;
  /** Incremented by the global refresh button; re-fetches while keeping the current rows visible. */
  refreshKey: number;
  fallback?: string;
}

export interface AdminListResult<T> {
  data: T | null;
  setData: Dispatch<SetStateAction<T | null>>;
  loading: boolean;
  error: string | null;
  /** `keepData: true` refreshes in place (used after mutations and the global refresh button). */
  load: (options?: { keepData?: boolean }) => Promise<void>;
}

/**
 * Small data-loading primitive shared by the three admin lists.
 *
 * - Changing `deps` (filters, search, page) clears stale rows and shows a skeleton.
 * - Calling `load({ keepData: true })` keeps rows visible while refreshing.
 * - Stale responses are discarded; auth failures are delegated to AdminPage.
 */
export function useAdminList<T>(
  loader: (signal: AbortSignal) => Promise<T>,
  deps: DependencyList,
  options: AdminListOptions,
): AdminListResult<T> {
  const { refreshKey } = options;
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loaderRef = useRef(loader);
  loaderRef.current = loader;
  const authRef = useRef(options.handleAuthFailure);
  authRef.current = options.handleAuthFailure;
  const fallbackRef = useRef(options.fallback ?? '列表加载失败，请稍后重试');
  fallbackRef.current = options.fallback ?? '列表加载失败，请稍后重试';

  const requestRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);

  const load = useCallback(async (loadOptions: { keepData?: boolean } = {}): Promise<void> => {
    const { keepData = false } = loadOptions;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const requestId = ++requestRef.current;

    setLoading(true);
    setError(null);
    if (!keepData) setData(null);

    try {
      const result = await loaderRef.current(controller.signal);
      if (requestId !== requestRef.current) return;
      setData(result);
      setLoading(false);
    } catch (caught) {
      if (requestId !== requestRef.current || isAbortError(caught)) return;
      if (authRef.current(caught)) {
        setLoading(false);
        return;
      }
      setError(getErrorMessage(caught, fallbackRef.current));
      setLoading(false);
    }
  }, []);

  // Fetch whenever filters / search / page change.
  useEffect(() => {
    void load({ keepData: false });
    // `deps` is provided by the caller and controls the request; `load` is stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, load]);

  // Global refresh: re-fetch in place without dropping the current rows.
  const lastRefreshRef = useRef(refreshKey);
  useEffect(() => {
    if (lastRefreshRef.current === refreshKey) return;
    lastRefreshRef.current = refreshKey;
    void load({ keepData: true });
  }, [refreshKey, load]);

  // Abort any in-flight request on unmount.
  useEffect(
    () => () => {
      controllerRef.current?.abort();
    },
    [],
  );

  return { data, setData, loading, error, load };
}
