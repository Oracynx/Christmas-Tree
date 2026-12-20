import { useCallback, useEffect, useRef, useState } from 'react';
import type { TreeDetailResponse } from '@gift-tree/core';
import { getTree, isAbortError } from '../../lib/api';
import { classifyTreeError, type TreeErrorState } from '../../lib/errors';

export interface UseTreeDataResult {
  data: TreeDetailResponse | null;
  error: TreeErrorState | null;
  loading: boolean;
  /** server clock minus local clock, in milliseconds */
  offsetMs: number;
  /**
   * Fetches the tree again. `silent` keeps the current tree on screen and
   * ignores transient network failures. Resolves with the fresh response, or null.
   */
  refresh: (options?: { silent?: boolean }) => Promise<TreeDetailResponse | null>;
  /** Local optimistic update (open / delete / report / title) — the server response stays authoritative. */
  updateData: (updater: (prev: TreeDetailResponse) => TreeDetailResponse) => void;
}

/**
 * Loads `GET /api/trees/:shareCode`, tracks the server-clock offset and exposes
 * silent refreshes used by the unlock timer, polling and modal actions.
 */
export function useTreeData(shareCode: string): UseTreeDataResult {
  const [data, setData] = useState<TreeDetailResponse | null>(null);
  const [error, setError] = useState<TreeErrorState | null>(null);
  const [loading, setLoading] = useState(true);
  const [offsetMs, setOffsetMs] = useState(0);

  const dataRef = useRef<TreeDetailResponse | null>(null);
  const requestRef = useRef(0);
  const shareCodeRef = useRef(shareCode);
  shareCodeRef.current = shareCode;

  const updateData = useCallback((updater: (prev: TreeDetailResponse) => TreeDetailResponse) => {
    setData((prev) => {
      if (!prev) return prev;
      const next = updater(prev);
      dataRef.current = next;
      return next;
    });
  }, []);

  const refresh = useCallback(
    async (options: { silent?: boolean } = {}): Promise<TreeDetailResponse | null> => {
      const code = shareCodeRef.current;
      const silent = options.silent === true;
      if (!code) {
        setLoading(false);
        setError({ kind: 'not-found', message: '没有找到这棵圣诞树' });
        return null;
      }

      const requestId = ++requestRef.current;
      if (!silent) setLoading(true);

      try {
        const response = await getTree(code);
        if (requestId !== requestRef.current) return null;
        dataRef.current = response;
        setData(response);
        setError(null);
        setOffsetMs(Date.parse(response.serverTime) - Date.now());
        setLoading(false);
        return response;
      } catch (caught) {
        if (requestId !== requestRef.current || isAbortError(caught)) return null;

        const nextError = classifyTreeError(caught);
        if (nextError.kind === 'not-found' || nextError.kind === 'blocked') {
          dataRef.current = null;
          setData(null);
          setError(nextError);
          setLoading(false);
          return null;
        }

        // A silent refresh (poll, visibility, unlock timer) should never blank out
        // a tree that is already on screen because of a transient network hiccup.
        if (silent && dataRef.current) return null;

        dataRef.current = null;
        setData(null);
        setError(nextError);
        setLoading(false);
        return null;
      }
    },
    [],
  );

  useEffect(() => {
    dataRef.current = null;
    setData(null);
    setError(null);
    setOffsetMs(0);
    setLoading(true);
    void refresh();
    return () => {
      // Invalidate any in-flight response for the previous share code.
      requestRef.current += 1;
    };
  }, [shareCode, refresh]);

  return { data, error, loading, offsetMs, refresh, updateData };
}
