import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import {
  AlertCircle,
  BookOpen,
  Download,
  FileDown,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type {
  CollectionResponse,
  DeleteMessageResponse,
  OpenedMessageView,
  OrnamentBase,
} from '@gift-tree/core';
import { ApiError, deleteMessage, getCollection } from '../../lib/api';
import { useToast } from '../../lib/toast';
import { formatDateTimeShort } from '../../lib/format';
import type { ApiErrorCode } from '../../lib/errors';
import { Modal } from '../../components/Modal';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { OrnamentRule, StarGlyph } from '../../components/OrnamentRule';
import { renderWishesPdf, wishesPdfFileName } from './wishesPdf';

interface ExportModalProps {
  open: boolean;
  shareCode: string;
  title: string;
  ownerUsername: string;
  unlockAt: string;
  ornaments: OrnamentBase[];
  onClose: () => void;
  /** Called with the freshly fetched collection so the tree page can reconcile counts/ornaments. */
  onSnapshot: (result: CollectionResponse) => void;
  /** Called after a wish is deleted from this list so the tree page drops its ornament. */
  onTreeSync: (result: DeleteMessageResponse, deletedId: string) => void;
  /** The server says the tree/ownership changed in a way the page should handle (close + refresh/redirect). */
  onInterrupt: (code: ApiErrorCode, message: string) => void;
  /** Best-effort silent refresh when a deleted wish was already gone / unopened. */
  onRefresh: () => void;
  returnFocusRef?: RefObject<HTMLElement | null>;
}

type LoadStatus = 'loading' | 'ready' | 'error';
type PdfStatus = 'idle' | 'generating' | 'ready' | 'error';

function triggerDownload(url: string, fileName: string): void {
  try {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    anchor.rel = 'noopener';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } catch {
    // Auto-download blocked (e.g. in-app webview): the "保存 PDF" link remains.
  }
}

/**
 * "Export wish book" sheet. Lists every opened & active wish, lets the owner
 * delete anything they do not want in the keepsake, and builds a PDF on the
 * client (one cover + one page per wish). Deleting here reuses `deleteMessage`
 * and immediately syncs the tree page underneath.
 */
export function ExportModal({
  open,
  shareCode,
  title,
  ownerUsername,
  unlockAt,
  ornaments,
  onClose,
  onSnapshot,
  onTreeSync,
  onInterrupt,
  onRefresh,
  returnFocusRef,
}: ExportModalProps) {
  const { toast } = useToast();

  const [status, setStatus] = useState<LoadStatus>('loading');
  const [messages, setMessages] = useState<OpenedMessageView[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<OpenedMessageView | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [pdfStatus, setPdfStatus] = useState<PdfStatus>('idle');
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfPageCount, setPdfPageCount] = useState<number | null>(null);
  const [pdfProgress, setPdfProgress] = useState<{ done: number; total: number } | null>(null);

  const requestRef = useRef(0);
  const pdfRunRef = useRef(0);
  const objectUrlRef = useRef<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  // Keep latest callbacks in refs so fetching only depends on shareCode.
  const onCloseRef = useRef(onClose);
  const onSnapshotRef = useRef(onSnapshot);
  const onTreeSyncRef = useRef(onTreeSync);
  const onInterruptRef = useRef(onInterrupt);
  const onRefreshRef = useRef(onRefresh);
  onCloseRef.current = onClose;
  onSnapshotRef.current = onSnapshot;
  onTreeSyncRef.current = onTreeSync;
  onInterruptRef.current = onInterrupt;
  onRefreshRef.current = onRefresh;

  const revokePdfUrl = useCallback(() => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
  }, []);

  const resetPdf = useCallback(() => {
    pdfRunRef.current += 1;
    revokePdfUrl();
    setPdfUrl(null);
    setPdfPageCount(null);
    setPdfStatus('idle');
    setPdfError(null);
    setPdfProgress(null);
  }, [revokePdfUrl]);

  const loadMessages = useCallback(async () => {
    const requestId = ++requestRef.current;
    setStatus('loading');
    setLoadError(null);
    try {
      const result = await getCollection(shareCode);
      if (requestId !== requestRef.current) return;
      setMessages(result.messages);
      setStatus('ready');
      onSnapshotRef.current(result);
    } catch (caught) {
      if (requestId !== requestRef.current) return;
      if (caught instanceof ApiError) {
        if (
          caught.code === 'AUTH_REQUIRED' ||
          caught.code === 'TREE_BLOCKED' ||
          caught.code === 'TREE_NOT_FOUND' ||
          caught.code === 'NOT_TREE_OWNER' ||
          caught.code === 'TREE_LOCKED'
        ) {
          onInterruptRef.current(caught.code, caught.message || '');
          return;
        }
        setStatus('error');
        setLoadError(caught.message || '祝福册暂时没有翻开，请稍后再试。');
        return;
      }
      setStatus('error');
      setLoadError('祝福册暂时没有翻开，请稍后再试。');
    }
  }, [shareCode]);

  // Reset everything whenever the sheet opens/closes. Closing revokes the PDF blob URL.
  useEffect(() => {
    requestRef.current += 1;
    pdfRunRef.current += 1;
    revokePdfUrl();
    setMessages([]);
    setLoadError(null);
    setDeleteTarget(null);
    setDeleteBusy(false);
    setDeleteError(null);
    setPdfStatus('idle');
    setPdfError(null);
    setPdfUrl(null);
    setPdfPageCount(null);
    setPdfProgress(null);
    if (!open) {
      setStatus('loading');
      return;
    }
    void loadMessages();
    return () => {
      requestRef.current += 1;
    };
  }, [open, loadMessages, revokePdfUrl]);

  // Final cleanup on unmount.
  useEffect(() => {
    return () => {
      requestRef.current += 1;
      pdfRunRef.current += 1;
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
    };
  }, []);

  const pdfGenerating = pdfStatus === 'generating';

  const handleClose = () => {
    if (pdfGenerating || deleteBusy) return;
    onCloseRef.current();
  };

  /* ------------------------------ delete ------------------------------ */

  const requestDelete = (message: OpenedMessageView) => {
    if (pdfGenerating || deleteBusy) return;
    setDeleteError(null);
    setDeleteBusy(false);
    setDeleteTarget(message);
  };

  const closeDeleteConfirm = () => {
    if (deleteBusy) return;
    setDeleteTarget(null);
    setDeleteError(null);
  };

  const confirmDelete = async () => {
    if (!deleteTarget || deleteBusy) return;
    const target = deleteTarget;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      const result = await deleteMessage(shareCode, target.id);
      setMessages((prev) => prev.filter((item) => item.id !== target.id));
      setDeleteTarget(null);
      resetPdf();
      onTreeSyncRef.current(result, target.id);
      toast('已取下这条祝福', 'success');
    } catch (caught) {
      if (caught instanceof ApiError) {
        if (caught.code === 'MESSAGE_NOT_FOUND') {
          setMessages((prev) => prev.filter((item) => item.id !== target.id));
          setDeleteTarget(null);
          resetPdf();
          toast('这条祝福已经不在了', 'info');
          onRefreshRef.current();
          return;
        }
        if (caught.code === 'MESSAGE_NOT_OPENED') {
          setDeleteTarget(null);
          toast('这条祝福还没有拆开，不能删除', 'info');
          onRefreshRef.current();
          return;
        }
        if (
          caught.code === 'TREE_BLOCKED' ||
          caught.code === 'TREE_NOT_FOUND' ||
          caught.code === 'AUTH_REQUIRED' ||
          caught.code === 'NOT_TREE_OWNER' ||
          caught.code === 'TREE_LOCKED'
        ) {
          setDeleteTarget(null);
          onInterruptRef.current(caught.code, caught.message || '');
          return;
        }
        setDeleteError(caught.message || '删除没有成功，请稍后再试');
        return;
      }
      setDeleteError('删除没有成功，请稍后再试');
    } finally {
      setDeleteBusy(false);
    }
  };

  /* ------------------------------ PDF --------------------------------- */

  const handleExport = async () => {
    if (status !== 'ready' || messages.length === 0 || pdfGenerating || deleteBusy || deleteTarget) return;
    const runId = ++pdfRunRef.current;
    setPdfStatus('generating');
    setPdfError(null);
    setPdfProgress({ done: 0, total: messages.length + 1 });
    try {
      const result = await renderWishesPdf({
        title,
        ownerUsername,
        unlockAt,
        shareCode,
        messages,
        ornaments,
        onProgress: (done, total) => {
          if (runId === pdfRunRef.current) setPdfProgress({ done, total });
        },
      });
      if (runId !== pdfRunRef.current) return;
      const objectUrl = URL.createObjectURL(result.blob);
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = objectUrl;
      setPdfUrl(objectUrl);
      setPdfPageCount(result.pageCount);
      setPdfStatus('ready');
      setPdfProgress(null);
      triggerDownload(objectUrl, result.fileName);
    } catch (caught) {
      if (runId !== pdfRunRef.current) return;
      console.error('[wishes-pdf]', caught);
      setPdfStatus('error');
      setPdfError('PDF 没有生成出来，请再试一次。如果反复失败，可以稍后重试或换一台设备导出。');
      setPdfProgress(null);
    }
  };

  const fileName = wishesPdfFileName(shareCode);
  const empty = status === 'ready' && messages.length === 0;
  const submitDisabled =
    status !== 'ready' || messages.length === 0 || pdfGenerating || deleteBusy || Boolean(deleteTarget);
  const totalPages = messages.length + 1;

  return (
    <>
      <Modal
        open={open}
        onClose={handleClose}
        size="md"
        variant="paper"
        testId="export-modal"
        closeTestId="export-x"
        closeLabel="关闭导出祝福册弹层"
        labelledBy="export-title"
        closeDisabled={pdfGenerating || deleteBusy}
        returnFocusRef={returnFocusRef}
      >
        <div className="sheet-body export-body" data-clarity-mask="true">
          <header className="sheet-head">
            <p className="modal-eyebrow">
              <StarGlyph size={10} />
              <span>A BOOK TO KEEP</span>
            </p>
            <h2 id="export-title" className="modal-title">
              导出祝福册
            </h2>
            <p className="modal-sub">
              把这棵树上的祝福装订成一本 PDF：一页封面，每一颗祝福各占一页。导出前可以再读一遍，
              也可以把不想留下的那一句取下——删除后，它不会再出现在 PDF 里。
            </p>
          </header>

          <OrnamentRule tone="pine" className="sheet-rule" />

          {status === 'loading' ? (
            <div className="export-loading" role="status" data-testid="export-loading">
              <span className="spinner" aria-hidden="true" />
              <p>正在把祝福册一页页摊开…</p>
            </div>
          ) : null}

          {status === 'error' ? (
            <div className="export-error" role="alert" data-testid="export-error">
              <span className="export-error__icon" aria-hidden="true">
                <AlertCircle size={24} />
              </span>
              <p className="export-error__title">祝福册暂时没有翻开</p>
              <p className="export-error__text">{loadError ?? '可能是网络开小差了，稍后再试一次。'}</p>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => void loadMessages()}
                data-testid="export-retry"
              >
                <RefreshCw size={14} aria-hidden="true" />
                <span>再翻开一次</span>
              </button>
            </div>
          ) : null}

          {empty ? (
            <div className="export-empty" data-testid="export-empty">
              <span className="export-empty__art" aria-hidden="true">
                <BookOpen size={26} />
              </span>
              <p className="export-empty__title">没有可以导出的祝福了</p>
              <p className="export-empty__text">
                你把祝福都取下来了。空白的祝福册不必导出，关掉这一页，树上的灯还亮着。
              </p>
            </div>
          ) : null}

          {status === 'ready' && messages.length > 0 ? (
            <ul className="export-list" data-testid="export-wish-list" aria-label="将导出的祝福">
              {messages.map((message, index) => (
                <li
                  key={message.id}
                  className="export-item"
                  data-testid="export-wish-item"
                  data-message-id={message.id}
                >
                  <div className="export-item__head">
                    <span className="export-item__num">第 {index + 1} 颗</span>
                    <span className="export-item__from">
                      {message.anonymous ? '匿名访客' : message.displayName}
                      {message.anonymous ? <span className="export-item__tag">匿名</span> : null}
                    </span>
                    <span className="export-item__time">{formatDateTimeShort(message.createdAt)}</span>
                    <button
                      type="button"
                      className="export-item__delete"
                      onClick={() => requestDelete(message)}
                      disabled={pdfGenerating || deleteBusy}
                      aria-label={`删除第 ${index + 1} 颗祝福，来自 ${message.anonymous ? '匿名访客' : message.displayName}`}
                      data-testid="export-wish-delete"
                    >
                      <Trash2 size={14} aria-hidden="true" />
                      <span>删除</span>
                    </button>
                  </div>
                  <p className="export-item__content">{message.content}</p>
                </li>
              ))}
            </ul>
          ) : null}

          {pdfError ? (
            <div className="form-error" role="alert" data-testid="export-error">
              <AlertCircle size={16} aria-hidden="true" />
              <span>{pdfError}</span>
            </div>
          ) : null}

          {status === 'ready' && messages.length > 0 ? (
            <div className="export-summary">
              <p
                className={`export-status ${pdfStatus === 'error' ? 'is-error' : ''}`.trim()}
                role="status"
                data-testid="export-status"
              >
                {pdfStatus === 'generating' ? (
                  <>
                    <span className="spinner" aria-hidden="true" />
                    <span>
                      正在排版祝福册
                      {pdfProgress ? `（${pdfProgress.done} / ${pdfProgress.total} 页）` : ''}…
                    </span>
                  </>
                ) : pdfStatus === 'ready' ? (
                  <>
                    <FileDown size={15} aria-hidden="true" />
                    <span>
                      PDF 已生成并开始下载（共 {pdfPageCount ?? totalPages} 页）。如果没有自动下载，可以点「保存 PDF」。
                    </span>
                  </>
                ) : pdfStatus === 'error' ? (
                  <>
                    <AlertCircle size={15} aria-hidden="true" />
                    <span>这次没有生成成功，可以再试一次。</span>
                  </>
                ) : (
                  <>
                    <span>
                      将生成 1 页封面 + {messages.length} 页祝福，共 {totalPages} 页。
                    </span>
                  </>
                )}
              </p>
              {pdfStatus === 'ready' && pdfUrl ? (
                <a
                  href={pdfUrl}
                  download={fileName}
                  className="btn btn--ghost btn--sm export-download"
                  data-testid="export-download"
                >
                  <Download size={15} aria-hidden="true" />
                  <span>保存 PDF</span>
                </a>
              ) : null}
            </div>
          ) : null}

          <div className="modal-actions">
            <button
              ref={closeRef}
              type="button"
              className="btn btn--ghost"
              onClick={handleClose}
              disabled={pdfGenerating || deleteBusy}
              data-testid="export-close"
            >
              {pdfGenerating ? '正在导出…' : '关闭'}
            </button>
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => void handleExport()}
              disabled={submitDisabled}
              aria-busy={pdfGenerating}
              data-testid="export-submit"
            >
              {pdfGenerating ? (
                '正在生成 PDF…'
              ) : pdfStatus === 'error' ? (
                '重新导出 PDF'
              ) : pdfStatus === 'ready' ? (
                '再次导出 PDF'
              ) : (
                <>
                  <FileDown size={16} aria-hidden="true" />
                  <span>导出祝福册 PDF</span>
                </>
              )}
            </button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="删除这条祝福？"
        description={
          <>
            这条祝福来自「{deleteTarget?.anonymous ? '匿名访客' : deleteTarget?.displayName ?? '匿名访客'}」。
            删除后无法恢复，树上的这颗装饰也会一并取下，导出的祝福册里也不会再有它。
          </>
        }
        confirmLabel="删除留言"
        busyLabel="正在删除…"
        cancelLabel="再想想"
        tone="danger"
        busy={deleteBusy}
        error={deleteError}
        onConfirm={() => void confirmDelete()}
        onClose={closeDeleteConfirm}
        returnFocusRef={closeRef}
      />
    </>
  );
}
