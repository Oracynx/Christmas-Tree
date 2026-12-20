import type { RefObject } from 'react';
import { AlertCircle, BookOpen, ChevronRight, Flag, RotateCcw } from 'lucide-react';
import type { OpenedMessageView } from '@gift-tree/core';
import { Modal } from '../../components/Modal';
import { OrnamentArt } from '../../components/OrnamentArt';
import { OrnamentRule, StarGlyph } from '../../components/OrnamentRule';
import { formatDateTimeShort } from '../../lib/format';

export interface CollectionState {
  status: 'loading' | 'ready' | 'error';
  messages: OpenedMessageView[];
  openedCount: number;
  messageCount: number;
  allOpened: boolean;
  error: string | null;
}

interface CollectionModalProps {
  open: boolean;
  state: CollectionState;
  onRetry: () => void;
  onClose: () => void;
  onRead: (message: OpenedMessageView) => void;
  returnFocusRef?: RefObject<HTMLElement | null>;
}

function previewOf(content: string): string {
  const flat = content.replace(/\s+/g, ' ').trim();
  const chars = Array.from(flat);
  return chars.length > 48 ? `${chars.slice(0, 48).join('')}…` : flat;
}

/** The "book of wishes": every opened, non-deleted wish, ready to be re-read. */
export function CollectionModal({
  open,
  state,
  onRetry,
  onClose,
  onRead,
  returnFocusRef,
}: CollectionModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="md"
      variant="paper"
      testId="collection-modal"
      closeTestId="collection-x"
      closeLabel="关闭祝福册"
      labelledBy="collection-title"
      returnFocusRef={returnFocusRef}
    >
      <div className="sheet-body collection-body" data-clarity-mask="true">
        <header className="sheet-head">
          <p className="modal-eyebrow">
            <StarGlyph size={10} />
            <span>THE BOOK OF WISHES</span>
          </p>
          <h2 id="collection-title" className="modal-title">
            祝福册
          </h2>
          <p className="modal-sub">
            {state.status === 'ready' ? (
              <>
                已拆开 <strong className="ink-pine">{state.openedCount}</strong> / {state.messageCount}{' '}
                颗祝福。想再读一遍哪一句，就点开它。
              </>
            ) : (
              '已拆开的祝福都会收在这里，随时可以再读一遍。'
            )}
          </p>
        </header>

        <OrnamentRule tone="pine" className="sheet-rule" />

        {state.status === 'loading' ? (
          <div className="collection-loading" role="status" data-testid="collection-loading">
            <span className="sr-only">正在翻开祝福册…</span>
            {[0, 1, 2].map((item) => (
              <div key={item} className="collection-skeleton" aria-hidden="true">
                <span className="collection-skeleton__orn" />
                <span className="collection-skeleton__lines">
                  <i />
                  <i />
                </span>
              </div>
            ))}
          </div>
        ) : null}

        {state.status === 'error' ? (
          <div className="collection-error" role="alert" data-testid="collection-error">
            <AlertCircle size={22} aria-hidden="true" />
            <p>{state.error ?? '祝福册暂时没有翻开，请稍后再试。'}</p>
            <button type="button" className="btn btn--ghost btn--sm" onClick={onRetry} data-testid="collection-retry">
              <RotateCcw size={14} aria-hidden="true" />
              <span>再翻一次</span>
            </button>
          </div>
        ) : null}

        {state.status === 'ready' && state.messages.length === 0 ? (
          <div className="collection-empty" data-testid="collection-empty">
            <span className="collection-empty__art" aria-hidden="true">
              <BookOpen size={26} />
            </span>
            <p className="collection-empty__title">祝福册还是空白的</p>
            <p className="collection-empty__text">
              还没有拆开的祝福。揭晓之后，轻点树上的装饰，把第一颗祝福亲手拆开吧。
            </p>
            <button type="button" className="btn btn--primary" onClick={onClose} data-testid="collection-empty-close">
              去拆第一颗
            </button>
          </div>
        ) : null}

        {state.status === 'ready' && state.messages.length > 0 ? (
          <>
            <ul className="collection-list" aria-label="已拆开的祝福">
              {state.messages.map((message, index) => (
                <li key={message.id}>
                  <button
                    type="button"
                    className="collection-item"
                    onClick={() => onRead(message)}
                    data-testid="collection-item"
                    data-message-id={message.id}
                    aria-label={`重读第 ${index + 1} 颗祝福，来自 ${message.displayName}`}
                  >
                    <span className="collection-item__orn" aria-hidden="true">
                      <OrnamentArt
                        shape={message.ornament.shape}
                        color={message.ornament.color}
                        size={38}
                        eager
                      />
                    </span>
                    <span className="collection-item__body">
                      <span className="collection-item__top">
                        <span className="collection-item__from">{message.displayName}</span>
                        {message.reportPending ? (
                          <span className="collection-item__flag">
                            <Flag size={11} aria-hidden="true" />
                            <span>处理中</span>
                          </span>
                        ) : null}
                        <span className="collection-item__time">
                          {formatDateTimeShort(message.openedAt)}
                        </span>
                      </span>
                      <span className="collection-item__preview">{previewOf(message.content)}</span>
                    </span>
                    <ChevronRight size={17} aria-hidden="true" className="collection-item__arrow" />
                  </button>
                </li>
              ))}
            </ul>
            {state.allOpened ? (
              <p className="collection-all" data-testid="collection-all-opened">
                <StarGlyph size={11} />
                <span>所有祝福都已拆开，愿它们都被好好收下。</span>
              </p>
            ) : (
              <p className="collection-more">
                还有 {Math.max(0, state.messageCount - state.openedCount)} 颗祝福挂在树上，等你去拆开。
              </p>
            )}
          </>
        ) : null}

        <div className="modal-actions">
          <button type="button" className="btn btn--ghost" onClick={onClose} data-testid="collection-close">
            合上祝福册
          </button>
        </div>
      </div>
    </Modal>
  );
}
