import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { Link } from 'react-router-dom';

export interface MenuAction {
  key: string;
  label: string;
  icon?: ReactNode;
  meta?: string;
  testId?: string;
  tone?: 'default' | 'danger';
  /** When set, the item is rendered as a router link. */
  to?: string;
  onSelect?: () => void;
  disabled?: boolean;
}

export interface MenuProps {
  trigger: ReactNode;
  triggerLabel: string;
  triggerTestId: string;
  triggerClassName?: string;
  items: MenuAction[];
  header?: ReactNode;
  footer?: ReactNode;
  align?: 'start' | 'end';
  menuTestId?: string;
}

/**
 * Accessible dropdown menu: click / Arrow keys to open, roving focus, Home/End,
 * Escape closes and returns focus to the trigger, outside click closes.
 */
export function Menu({
  trigger,
  triggerLabel,
  triggerTestId,
  triggerClassName = '',
  items,
  header,
  footer,
  align = 'end',
  menuTestId,
}: MenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<Array<HTMLElement | null>>([]);
  const menuId = useId();

  const close = useCallback((restoreFocus: boolean) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus({ preventScroll: true });
  }, []);

  const enabledItems = useCallback((): HTMLElement[] => {
    return itemRefs.current.filter(
      (el): el is HTMLElement => Boolean(el) && !el!.hasAttribute('disabled'),
    );
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return;
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => {
      const first = enabledItems()[0];
      first?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, enabledItems]);

  const focusAt = (index: number) => {
    const nodes = enabledItems();
    if (nodes.length === 0) return;
    const safe = ((index % nodes.length) + nodes.length) % nodes.length;
    nodes[safe]?.focus({ preventScroll: true });
  };

  const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const nodes = enabledItems();
    const current = nodes.indexOf(document.activeElement as HTMLElement);
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        focusAt(current + 1);
        break;
      case 'ArrowUp':
        event.preventDefault();
        focusAt(current - 1);
        break;
      case 'Home':
        event.preventDefault();
        focusAt(0);
        break;
      case 'End':
        event.preventDefault();
        focusAt(nodes.length - 1);
        break;
      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        close(true);
        break;
      case 'Tab':
        setOpen(false);
        break;
      default:
        break;
    }
  };

  const onTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
    }
  };

  const handleSelect = (action: MenuAction) => {
    if (action.disabled) return;
    setOpen(false);
    // Move focus back to the trigger before the action opens a modal, so the modal
    // can restore focus to the trigger when it closes.
    triggerRef.current?.focus({ preventScroll: true });
    action.onSelect?.();
  };

  return (
    <div className={`menu-root ${open ? 'is-open' : ''}`.trim()} ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`menu-trigger ${triggerClassName}`.trim()}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={triggerLabel}
        data-testid={triggerTestId}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={onTriggerKeyDown}
      >
        {trigger}
      </button>
      {open ? (
        <div
          id={menuId}
          className={`menu menu--${align}`}
          role="menu"
          aria-label={triggerLabel}
          data-testid={menuTestId}
          onKeyDown={onMenuKeyDown}
        >
          {header ? <div className="menu__header">{header}</div> : null}
          <div className="menu__items">
            {items.map((action, index) => {
              const itemClass = [
                'menu__item',
                action.tone === 'danger' ? 'menu__item--danger' : '',
                action.disabled ? 'is-disabled' : '',
              ]
                .filter(Boolean)
                .join(' ');
              const content = (
                <>
                  {action.icon ? (
                    <span className="menu__icon" aria-hidden="true">
                      {action.icon}
                    </span>
                  ) : null}
                  <span className="menu__label">{action.label}</span>
                  {action.meta ? <span className="menu__meta">{action.meta}</span> : null}
                </>
              );
              if (action.to) {
                return (
                  <Link
                    key={action.key}
                    ref={(el) => {
                      itemRefs.current[index] = el;
                    }}
                    to={action.to}
                    role="menuitem"
                    tabIndex={-1}
                    className={itemClass}
                    data-testid={action.testId}
                    onClick={() => setOpen(false)}
                  >
                    {content}
                  </Link>
                );
              }
              return (
                <button
                  key={action.key}
                  ref={(el) => {
                    itemRefs.current[index] = el;
                  }}
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  className={itemClass}
                  data-testid={action.testId}
                  disabled={action.disabled}
                  onClick={() => handleSelect(action)}
                >
                  {content}
                </button>
              );
            })}
          </div>
          {footer ? <div className="menu__footer">{footer}</div> : null}
        </div>
      ) : null}
    </div>
  );
}
