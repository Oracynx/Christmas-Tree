import { useEffect, useRef } from 'react';
import { splitCountdown } from '../../lib/format';
import { useNow } from '../../lib/hooks';

interface CountdownTimerProps {
  unlockAt: string;
  offsetMs: number;
  /** Called once the countdown reaches zero so the page can refetch from the server. */
  onDue: () => void;
}

const pad2 = (value: number) => String(value).padStart(2, '0');

/**
 * Server-clock-corrected countdown. Kept in its own component so the 500 ms tick
 * only re-renders this small subtree, never the 48 ornaments or open modals.
 */
export function CountdownTimer({ unlockAt, offsetMs, onDue }: CountdownTimerProps) {
  const now = useNow(offsetMs, 500);
  const unlockMs = Date.parse(unlockAt);
  const remaining = Number.isFinite(unlockMs) ? Math.max(0, unlockMs - now) : 0;
  const due = remaining <= 0;
  const parts = splitCountdown(remaining);

  const onDueRef = useRef(onDue);
  onDueRef.current = onDue;

  useEffect(() => {
    if (due) onDueRef.current();
  }, [due]);

  return (
    <>
      <span className="countdown__label">距揭晓还有</span>
      <span
        className="countdown__value"
        data-due={due ? 'true' : 'false'}
        aria-label={`距揭晓还有 ${parts.days} 天 ${parts.hours} 小时 ${parts.minutes} 分 ${parts.seconds} 秒`}
      >
        {parts.days > 0 ? (
          <>
            <span className="countdown__num">{parts.days}</span>
            <span className="countdown__unit">天</span>
          </>
        ) : null}
        <span className="countdown__num">{pad2(parts.hours)}</span>
        <span className="countdown__colon" aria-hidden="true">
          :
        </span>
        <span className="countdown__num">{pad2(parts.minutes)}</span>
        <span className="countdown__colon" aria-hidden="true">
          :
        </span>
        <span className="countdown__num">{pad2(parts.seconds)}</span>
      </span>
    </>
  );
}
