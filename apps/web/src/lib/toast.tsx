import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export type ToastTone = 'success' | 'error' | 'info';

interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

interface ToastContextValue {
  toast: (message: string, tone?: ToastTone) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const TONE_DURATION: Record<ToastTone, number> = {
  success: 3200,
  info: 3400,
  error: 4800,
};

const TONE_ICON: Record<ToastTone, ReactNode> = {
  success: <CheckCircle2 size={18} aria-hidden="true" />,
  error: <AlertCircle size={18} aria-hidden="true" />,
  info: <Info size={18} aria-hidden="true" />,
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [item, setItem] = useState<ToastItem | null>(null);
  const timerRef = useRef<number | null>(null);
  const seqRef = useRef(0);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const dismiss = useCallback(() => {
    clearTimer();
    setItem(null);
  }, [clearTimer]);

  const toast = useCallback(
    (message: string, tone: ToastTone = 'info') => {
      const trimmed = message.trim();
      if (!trimmed) return;
      clearTimer();
      seqRef.current += 1;
      const next: ToastItem = { id: seqRef.current, message: trimmed, tone };
      setItem(next);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        setItem((current) => (current && current.id === next.id ? null : current));
      }, TONE_DURATION[tone]);
    },
    [clearTimer],
  );

  useEffect(() => clearTimer, [clearTimer]);

  const value = useMemo<ToastContextValue>(() => ({ toast }), [toast]);

  const viewport =
    typeof document !== 'undefined'
      ? createPortal(
          <div className="toast-viewport" aria-live="polite" aria-atomic="true">
            {item ? (
              <div
                key={item.id}
                className={`toast toast--${item.tone}`}
                data-testid="toast"
                data-tone={item.tone}
                role={item.tone === 'error' ? 'alert' : 'status'}
              >
                <span className="toast__icon" aria-hidden="true">
                  {TONE_ICON[item.tone]}
                </span>
                <span className="toast__message">{item.message}</span>
                <button
                  type="button"
                  className="toast__close"
                  aria-label="关闭提示"
                  onClick={dismiss}
                >
                  <X size={15} aria-hidden="true" />
                </button>
              </div>
            ) : null}
          </div>,
          document.body,
        )
      : null;

  return (
    <ToastContext.Provider value={value}>
      {children}
      {viewport}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast must be used inside <ToastProvider>');
  return context;
}
