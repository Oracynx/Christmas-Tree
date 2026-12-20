import type { RefObject } from 'react';
import { Clock3, Flag, Lock, Trash2 } from 'lucide-react';
import type { OpenedMessageView } from '@gift-tree/core';
import { Modal } from '../../components/Modal';
import { OrnamentArt } from '../../components/OrnamentArt';
import { OrnamentRule, StarGlyph } from '../../components/OrnamentRule';
import { formatDateTimeShort } from '../../lib/format';

interface RevealModalProps {
  message: OpenedMessageView | null;
  onClose: () => void;
  onReport: () => void;
  onDelete: () => void;
  returnFocusRef?: RefObject<HTMLElement | null>;
}

/** The opened wish, presented as a warm paper letter. Only ever rendered after a successful `open`/collection read. */
export function RevealModal({ message, onClose, onReport, onDelete, returnFocusRef }: RevealModalProps) {
  const reportPending = Boolean(message?.reportPending);

  return (
    <Modal
      open={Boolean(message)}
      onClose={onClose}
      size="md"
      variant="paper"
      testId="reveal-modal"
      closeTestId="reveal-x"
      closeLabel="关闭祝福"
      labelledBy="reveal-title"
      returnFocusRef={returnFocusRef}
    >
      {message ? (
        <div className="sheet-body reveal-body" data-clarity-mask="true">
          <header className="reveal-head">
            <span className="reveal-ornament" aria-hidden="true">
              <OrnamentArt shape={message.ornament.shape} color={message.ornament.color} size={64} eager />
            </span>
            <p className="modal-eyebrow">
              <StarGlyph size={10} />
              <span>A WISH FOR YOU</span>
            </p>
            <h2 id="reveal-title" className="modal-title">
              拆开一颗祝福
            </h2>
          </header>

          <article className="letter">
            <div className="letter__from-row">
              <span className="letter__label">来自</span>
              <strong className="letter__from" data-testid="reveal-from">
                {message.displayName}
              </strong>
              {message.anonymous ? (
                <span className="letter__tag">
                  <Lock size={11} aria-hidden="true" />
                  <span>匿名</span>
                </span>
              ) : null}
            </div>
            <OrnamentRule tone="pine" className="letter__rule" />
            <p className="letter__content" data-testid="reveal-content">
              {message.content}
            </p>
            <div className="letter__foot">
              <span className="letter__time" data-testid="reveal-time">
                <Clock3 size={13} aria-hidden="true" />
                <span>写于 {formatDateTimeShort(message.createdAt)}</span>
              </span>
              <span className="letter__seal" aria-hidden="true">
                <StarGlyph size={14} />
              </span>
            </div>
          </article>

          {reportPending ? (
            <p className="reveal-pending" data-testid="reveal-report-pending" role="status">
              <Flag size={14} aria-hidden="true" />
              <span>已举报，管理员正在处理中。处理结果不会影响你继续翻看其他祝福。</span>
            </p>
          ) : null}

          <div className="reveal-actions">
            <div className="reveal-actions__minor">
              <button
                type="button"
                className={`btn btn--quiet reveal-minor ${reportPending ? 'is-muted' : ''}`.trim()}
                aria-disabled={reportPending || undefined}
                onClick={onReport}
                data-testid="reveal-report"
              >
                <Flag size={14} aria-hidden="true" />
                <span>{reportPending ? '已举报' : '举报'}</span>
              </button>
              <button
                type="button"
                className="btn btn--quiet reveal-minor reveal-minor--danger"
                onClick={onDelete}
                data-testid="reveal-delete"
              >
                <Trash2 size={14} aria-hidden="true" />
                <span>删除留言</span>
              </button>
            </div>
            <button type="button" className="btn btn--primary" onClick={onClose} data-testid="reveal-close">
              收好，继续拆
            </button>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
