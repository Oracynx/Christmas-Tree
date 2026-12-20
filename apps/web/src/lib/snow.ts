import { useSyncExternalStore } from 'react';

const STORAGE_KEY = 'ct.snow.enabled';

function readInitial(): boolean {
  try {
    if (typeof window === 'undefined') return true;
    return window.localStorage.getItem(STORAGE_KEY) !== '0';
  } catch {
    return true;
  }
}

let enabled = readInitial();
const listeners = new Set<() => void>();

export function getSnowEnabled(): boolean {
  return enabled;
}

export function setSnowEnabled(next: boolean): void {
  enabled = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, next ? '1' : '0');
  } catch {
    // Private mode / storage disabled: keep the in-memory preference.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSnowEnabled(): boolean {
  return useSyncExternalStore(subscribe, getSnowEnabled, () => true);
}
