import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  BookOpen,
  CalendarDays,
  FileDown,
  Heart,
  Home,
  Lock,
  LogIn,
  PartyPopper,
  PenLine,
  RefreshCw,
  RotateCcw,
  Share2,
  ShieldAlert,
  Sparkles,
  TreePine,
  UserRound,
  X,
} from 'lucide-react';
import type {
  CollectionResponse,
  CreateMessageResponse,
  DeleteMessageResponse,
  OpenedMessageView,
  OrnamentView,
  TreeDetailResponse,
  TreeSummary,
} from '@gift-tree/core';
import { ApiError, deleteMessage, getCollection, openMessage } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { useToast } from '../../lib/toast';
import { usePrefersReducedMotion } from '../../lib/hooks';
import { loginHrefFor } from '../../lib/navigation';
import { TREE_ERROR_COPY, type ApiErrorCode, type TreeErrorState } from '../../lib/errors';
import { formatDateTime } from '../../lib/format';
import { SiteHeader } from '../../components/Header';
import { SiteFooter } from '../../components/Footer';
import { PageLoader } from '../../components/PageLoader';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { OrnamentRule, StarGlyph } from '../../components/OrnamentRule';
import { useTreeData } from './useTreeData';
import { TreeStage } from './TreeStage';
import { CountdownTimer } from './CountdownTimer';
import { MessageModal } from './MessageModal';
import { RevealModal } from './RevealModal';
import { CollectionModal, type CollectionState } from './CollectionModal';
import { ExportModal } from './ExportModal';
import { ShareModal } from './ShareModal';
import { ReportModal } from './ReportModal';
import { EditTitleModal } from './EditTitleModal';
import { DeleteTreeModal } from './DeleteTreeModal';
import './tree.css';

const EMPTY_COLLECTION: CollectionState = {
  status: 'loading',
  messages: [],
  openedCount: 0,
  messageCount: 0,
  allOpened: false,
  error: null,
};

interface TreeErrorViewProps {
  error: TreeErrorState;
  shareCode: string;
  loginHref: string;
  loggedIn: boolean;
  ownTree: TreeSummary | null;
  onRetry: () => void;
}

function TreeErrorView({ error, shareCode, loginHref, loggedIn, ownTree, onRetry }: TreeErrorViewProps) {
  const copy = TREE_ERROR_COPY[error.kind];
  const Icon = error.kind === 'blocked' ? ShieldAlert : error.kind === 'not-found' ? TreePine : AlertCircle;
  const canShowOwnTree = Boolean(ownTree && ownTree.shareCode !== shareCode);

  return (
    <div className="tree-page tree-page--error">
      <SiteHeader />
      <main id="main" tabIndex={-1} className="tree-error-main">
        <div className="container tree-error">
          <div className="tree-error__card" data-testid="tree-error" data-error-kind={error.kind}>
            <span className="tree-error__glow" aria-hidden="true" />
            <span className={`tree-error__icon tree-error__icon--${error.kind}`} aria-hidden="true">
              <Icon size={28} />
            </span>
            <p className="modal-eyebrow">
              <StarGlyph size={10} />
              <span>{copy.eyebrow}</span>
            </p>
            <h1 className="tree-error__title">{copy.title}</h1>
            <p className="tree-error__body">
              {error.kind === 'unavailable' && error.message ? error.message : copy.body}
            </p>
            {error.kind === 'not-found' ? (
              <p className="tree-error__code">
                分享码 <code>{shareCode}</code>
              </p>
            ) : null}
            {error.kind === 'blocked' ? (
              <p className="tree-error__note">
                如果你认为这是一次误判，可以通过页脚的「管理入口」联系管理员复核。
              </p>
            ) : null}

            <div className="tree-error__actions">
              {error.kind === 'unavailable' ? (
                <button type="button" className="btn btn--primary btn--lg" onClick={onRetry} data-testid="tree-error-retry">
                  <RefreshCw size={16} aria-hidden="true" />
                  <span>再试一次</span>
                </button>
              ) : null}
              <Link
                to="/"
                className={`btn btn--lg ${error.kind === 'unavailable' ? 'btn--ghost' : 'btn--primary'}`}
                data-testid="tree-error-home"
              >
                <Home size={16} aria-hidden="true" />
                <span>回到首页</span>
              </Link>
              {!loggedIn ? (
                <Link to={loginHref} className="btn btn--ghost btn--lg" data-testid="tree-error-login">
                  <LogIn size={16} aria-hidden="true" />
                  <span>登录</span>
                </Link>
              ) : canShowOwnTree && ownTree ? (
                <Link to={`/t/${ownTree.shareCode}`} className="btn btn--ghost btn--lg" data-testid="tree-error-own-tree">
                  <TreePine size={16} aria-hidden="true" />
                  <span>我的圣诞树</span>
                </Link>
              ) : !ownTree ? (
                <Link to="/create" className="btn btn--ghost btn--lg" data-testid="tree-error-create">
                  <TreePine size={16} aria-hidden="true" />
                  <span>种一棵我的圣诞树</span>
                </Link>
              ) : null}
            </div>
            {error.kind !== 'unavailable' ? (
              <button type="button" className="link-btn tree-error__retry" onClick={onRetry} data-testid="tree-error-retry">
                <RotateCcw size={13} aria-hidden="true" />
                <span>再试一次</span>
              </button>
            ) : null}
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}

export function TreePage() {
  const { shareCode = '' } = useParams<{ shareCode: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const { user, tree: ownTree, status: authStatus, setTree: setAuthTree, clearSession, refresh: refreshAuth } = useAuth();
  const { toast } = useToast();
  const reducedMotion = usePrefersReducedMotion();

  const { data, error, loading, offsetMs, refresh, updateData } = useTreeData(shareCode);

  const tree = data?.tree ?? null;
  const viewer = data?.viewer ?? null;
  const isOwner = Boolean(viewer?.isOwner);
  const unlocked = Boolean(tree?.unlocked);
  const canSend = Boolean(viewer?.canSend);
  const ownerView = tree?.ownerView ?? null;
  const ornaments = tree?.ornaments ?? [];
  const messageCount = tree?.messageCount ?? 0;
  const openedCount = ownerView?.openedCount ?? 0;
  const allOpened = Boolean(ownerView?.allOpened);

  // `?share=1` (or legacy router state) opens the "tree planted" share sheet on the
  // very first render, so it can never be lost to an effect-ordering race with data
  // loading or navigation cleanup. The query is removed once the sheet closes.
  const initialShareRequested =
    new URLSearchParams(location.search).get('share') === '1' ||
    Boolean((location.state as { justCreated?: boolean } | null)?.justCreated);
  const [messageOpen, setMessageOpen] = useState(false);
  // Shown right after a visitor successfully hangs a wish on someone else's tree:
  // a gentle invitation to plant their own tree. Persistent CTA below always covers
  // the logged-in / guest paths even if this card is dismissed.
  const [wishFollowup, setWishFollowup] = useState(false);
  const [shareOpen, setShareOpen] = useState(initialShareRequested);
  const [justCreated, setJustCreated] = useState(initialShareRequested);
  const [revealMessage, setRevealMessage] = useState<OpenedMessageView | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [revealingId, setRevealingId] = useState<string | null>(null);
  const [freshId, setFreshId] = useState<string | null>(null);
  const [collectionOpen, setCollectionOpen] = useState(false);
  const [collection, setCollection] = useState<CollectionState>(EMPTY_COLLECTION);
  const [exportOpen, setExportOpen] = useState(false);
  const [reportTarget, setReportTarget] = useState<OpenedMessageView | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteTreeOpen, setDeleteTreeOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<OpenedMessageView | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const openingRef = useRef(false);
  const revealTimerRef = useRef<number | null>(null);
  const freshTimerRef = useRef<number | null>(null);
  const collectionReqRef = useRef(0);
  const collectionCtaRef = useRef<HTMLButtonElement | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const refreshingDueRef = useRef(false);
  const requestUnlockRefreshRef = useRef<() => Promise<void>>(async () => {});
  const treeRef = useRef<TreeDetailResponse['tree'] | null>(tree);
  treeRef.current = tree;
  const handledJustCreatedRef = useRef(initialShareRequested);
  const shareToastShownRef = useRef(false);
  const didMountRef = useRef(false);
  const handledWishRef = useRef(false);
  const treeDeletedRef = useRef(false);
  const shareWasOpenRef = useRef(false);

  const loginHref = loginHrefFor(`${location.pathname}${location.search}`);

  /* ---------------------------------------------------------------- */
  /* Auto unlock: when the countdown hits zero, ask the server again.  */
  /* ---------------------------------------------------------------- */
  const requestUnlockRefresh = useCallback(async () => {
    if (refreshingDueRef.current) return;
    refreshingDueRef.current = true;
    try {
      const result = await refresh({ silent: true });
      if (result && !result.tree.unlocked) {
        // The server still considers the tree locked (clock skew): try again shortly.
        if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = window.setTimeout(() => {
          retryTimerRef.current = null;
          refreshingDueRef.current = false;
          void requestUnlockRefreshRef.current();
        }, 3000);
        return;
      }
    } finally {
      if (retryTimerRef.current === null) refreshingDueRef.current = false;
    }
  }, [refresh]);

  requestUnlockRefreshRef.current = requestUnlockRefresh;

  const handleUnlockDue = useCallback(() => {
    void requestUnlockRefreshRef.current();
  }, []);

  /* ---------------------------------------------------------------- */
  /* Light polling + refresh when the tab becomes visible again.       */
  /* ---------------------------------------------------------------- */
  useEffect(() => {
    if (!tree || tree.unlocked) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh({ silent: true });
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [tree, refresh]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void refresh({ silent: true });
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [refresh]);

  useEffect(() => {
    return () => {
      if (retryTimerRef.current !== null) window.clearTimeout(retryTimerRef.current);
      if (revealTimerRef.current !== null) window.clearTimeout(revealTimerRef.current);
      if (freshTimerRef.current !== null) window.clearTimeout(freshTimerRef.current);
      retryTimerRef.current = null;
      revealTimerRef.current = null;
      freshTimerRef.current = null;
      refreshingDueRef.current = false;
    };
  }, []);

  // Reset all transient UI when switching to another tree. The first run is skipped
  // so an initially-open `?share=1` sheet is not immediately closed on mount.
  useEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true;
      return;
    }
    setMessageOpen(false);
    setWishFollowup(false);
    setShareOpen(false);
    setJustCreated(false);
    setRevealMessage(null);
    setOpeningId(null);
    setRevealingId(null);
    setFreshId(null);
    setCollectionOpen(false);
    setExportOpen(false);
    setReportTarget(null);
    setEditOpen(false);
    setDeleteTreeOpen(false);
    setDeleteTarget(null);
    setDeleteBusy(false);
    setDeleteError(null);
    openingRef.current = false;
    handledJustCreatedRef.current = false;
    shareToastShownRef.current = false;
    handledWishRef.current = false;
    treeDeletedRef.current = false;
    shareWasOpenRef.current = false;
    collectionReqRef.current += 1;
  }, [shareCode]);

  // If we somehow know we are the owner but the session context is empty, re-read it
  // (so the header can show the account menu).
  useEffect(() => {
    if (data?.viewer.isOwner && !user && authStatus === 'ready') {
      void refreshAuth();
    }
  }, [data?.viewer.isOwner, user, authStatus, refreshAuth]);

  // Keep the account menu's tree reference in sync (e.g. right after creating a tree).
  // Skipped once the tree has been deleted, otherwise this would immediately
  // resurrect the old tree summary while we are navigating away.
  useEffect(() => {
    if (treeDeletedRef.current || !data?.viewer.isOwner) return;
    const summary: TreeSummary = {
      shareCode: data.tree.shareCode,
      title: data.tree.title,
      unlockAt: data.tree.unlockAt,
      status: 'active',
    };
    if (!ownTree || ownTree.shareCode !== summary.shareCode || ownTree.title !== summary.title) {
      setAuthTree(summary);
    }
  }, [data, ownTree, setAuthTree]);

  // After creating a tree, the share sheet is already open from initial state.
  // This effect shows the success hint once, and makes sure a non-owner or a
  // stale `?share=1` link never keeps the owner-only sheet open.
  useEffect(() => {
    if (!data) return;
    const params = new URLSearchParams(location.search);
    const fromQuery = params.get('share') === '1';
    const state = location.state as { justCreated?: boolean } | null;
    if (!fromQuery && !state?.justCreated) return;
    if (!data.viewer.isOwner) {
      setShareOpen(false);
      setJustCreated(false);
      if (fromQuery) {
        params.delete('share');
        const query = params.toString();
        navigate(`${location.pathname}${query ? `?${query}` : ''}`, { replace: true, state: null });
      }
      return;
    }
    setJustCreated(true);
    if (!handledJustCreatedRef.current) {
      handledJustCreatedRef.current = true;
      setShareOpen(true);
    }
    if (!shareToastShownRef.current) {
      shareToastShownRef.current = true;
      toast('圣诞树已种好，把邀请送给朋友吧', 'success');
    }
  }, [data, location.pathname, location.search, location.state, navigate, toast]);

  // Once the share sheet closes, drop `?share=1` (and any router state) so a
  // refresh does not reopen it. `shareWasOpenRef` makes sure we only clean up
  // after the sheet has actually been open: on the very first commit the
  // justCreated effect sets `shareOpen` for the *next* render, so without this
  // guard the cleanup effect would see `shareOpen=false` + handled=true and
  // strip `?share=1` before the sheet even appeared.
  useEffect(() => {
    if (shareOpen) {
      shareWasOpenRef.current = true;
      return;
    }
    if (!shareWasOpenRef.current || !handledJustCreatedRef.current) return;
    shareWasOpenRef.current = false;
    const params = new URLSearchParams(location.search);
    if (params.get('share') !== '1' && !location.state) return;
    params.delete('share');
    const query = params.toString();
    navigate(`${location.pathname}${query ? `?${query}` : ''}`, { replace: true, state: null });
  }, [shareOpen, location.pathname, location.search, location.state, navigate]);

  // Shared links carry `?wish=1`: a guest who can still leave a wish gets the
  // "hang a wish" sheet automatically, exactly once. While the sheet is open the
  // query stays (so a transient re-render cannot lose it); it is removed when
  // the sheet closes or when the tree cannot accept a wish. Owners, sealed trees
  // and full trees are never prompted.
  useEffect(() => {
    if (!data || handledWishRef.current) return;
    const params = new URLSearchParams(location.search);
    if (params.get('wish') !== '1') return;
    handledWishRef.current = true;
    if (data.viewer.canSend) {
      setMessageOpen(true);
      return;
    }
    params.delete('wish');
    const query = params.toString();
    navigate(`${location.pathname}${query ? `?${query}` : ''}`, { replace: true });
  }, [data, location.pathname, location.search, navigate]);

  // When the wish sheet closes (close, ESC, submit or interrupt), clean `?wish=1`.
  useEffect(() => {
    if (messageOpen || !handledWishRef.current) return;
    const params = new URLSearchParams(location.search);
    if (params.get('wish') !== '1') return;
    params.delete('wish');
    const query = params.toString();
    navigate(`${location.pathname}${query ? `?${query}` : ''}`, { replace: true });
  }, [messageOpen, location.pathname, location.search, navigate]);

  // Close everything and return to the error view if the tree disappears / is blocked.
  useEffect(() => {
    if (!error) return;
    setMessageOpen(false);
    setWishFollowup(false);
    setShareOpen(false);
    setJustCreated(false);
    setRevealMessage(null);
    setCollectionOpen(false);
    setExportOpen(false);
    setReportTarget(null);
    setEditOpen(false);
    setDeleteTreeOpen(false);
    setDeleteTarget(null);
    setDeleteError(null);
    setOpeningId(null);
    setRevealingId(null);
    setFreshId(null);
    if (revealTimerRef.current !== null) {
      window.clearTimeout(revealTimerRef.current);
      revealTimerRef.current = null;
    }
    if (freshTimerRef.current !== null) {
      window.clearTimeout(freshTimerRef.current);
      freshTimerRef.current = null;
    }
    openingRef.current = false;
  }, [error]);

  const redirectToLogin = useCallback(() => {
    clearSession();
    const current = `${location.pathname}${location.search}`;
    navigate(`/login?next=${encodeURIComponent(current)}`);
  }, [clearSession, location.pathname, location.search, navigate]);

  /* ---------------------------------------------------------------- */
  /* Owner actions: open an ornament, report, delete                   */
  /* ---------------------------------------------------------------- */
  const handleOwnerError = useCallback(
    (caught: unknown, fallback: string) => {
      if (caught instanceof ApiError) {
        if (caught.code === 'TREE_LOCKED') {
          toast('还没到揭晓时间，再等等吧', 'info');
          void refresh({ silent: true });
          return;
        }
        if (caught.code === 'TREE_BLOCKED' || caught.code === 'TREE_NOT_FOUND') {
          void refresh();
          return;
        }
        if (caught.code === 'MESSAGE_NOT_FOUND') {
          toast('这条祝福已经不在了', 'info');
          void refresh({ silent: true });
          return;
        }
        if (caught.code === 'MESSAGE_NOT_OPENED') {
          toast('这颗祝福还没有拆开，请再试一次', 'info');
          void refresh({ silent: true });
          return;
        }
        if (caught.code === 'NOT_TREE_OWNER') {
          toast('只有树主人可以拆开祝福', 'error');
          void refresh({ silent: true });
          return;
        }
        if (caught.code === 'AUTH_REQUIRED') {
          toast('登录状态已过期，请重新登录', 'info');
          redirectToLogin();
          return;
        }
        toast(caught.message || fallback, 'error');
        return;
      }
      toast(fallback, 'error');
    },
    [redirectToLogin, refresh, toast],
  );

  const handleOrnamentClick = useCallback(
    async (ornament: OrnamentView, _index: number) => {
      if (!tree || !viewer) return;
      if (!viewer.isOwner) {
        toast(
          tree.unlocked
            ? '祝福已封存，等树主人亲手拆开吧'
            : '还没到揭晓时间，等树主人亲手拆开吧',
          'info',
        );
        return;
      }
      if (!tree.unlocked) {
        toast('还没到揭晓时间，再等等吧', 'info');
        return;
      }
      if (openingRef.current || revealingId) return;

      const wasOpened = Boolean(ornament.opened);
      openingRef.current = true;
      setOpeningId(ornament.id);
      try {
        const result = await openMessage(shareCode, ornament.id);
        updateData((prev) => {
          const nextOrnaments = prev.tree.ornaments.map((item) =>
            item.id === ornament.id
              ? {
                  ...item,
                  opened: true,
                  openedAt: result.openedAt,
                  reportPending: result.message.reportPending,
                }
              : item,
          );
          return {
            ...prev,
            tree: {
              ...prev.tree,
              ornaments: nextOrnaments,
              messageCount: result.messageCount,
              ownerView: { openedCount: result.openedCount, allOpened: result.allOpened },
            },
          };
        });
        setOpeningId(null);

        if (wasOpened) {
          setRevealMessage(result.message);
        } else if (reducedMotion) {
          setRevealMessage(result.message);
        } else {
          // Warm glow + ornament twirl on the stage, then the letter surfaces.
          setRevealingId(ornament.id);
          if (revealTimerRef.current !== null) window.clearTimeout(revealTimerRef.current);
          revealTimerRef.current = window.setTimeout(() => {
            revealTimerRef.current = null;
            setRevealingId(null);
            setRevealMessage(result.message);
          }, 640);
        }
      } catch (caught) {
        setOpeningId(null);
        handleOwnerError(caught, '这颗祝福没有拆开，请稍后再试');
      } finally {
        openingRef.current = false;
        setOpeningId(null);
      }
    },
    [handleOwnerError, reducedMotion, revealingId, shareCode, toast, tree, updateData, viewer],
  );

  const requestDeleteMessage = useCallback(() => {
    if (!revealMessage) return;
    setDeleteError(null);
    setDeleteBusy(false);
    setDeleteTarget(revealMessage);
  }, [revealMessage]);

  const closeDeleteConfirm = useCallback(() => {
    if (deleteBusy) return;
    setDeleteTarget(null);
    setDeleteError(null);
  }, [deleteBusy]);

  const confirmDeleteMessage = useCallback(async () => {
    if (!deleteTarget || deleteBusy) return;
    const target = deleteTarget;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      const result = await deleteMessage(shareCode, target.id);
      updateData((prev) => ({
        ...prev,
        tree: {
          ...prev.tree,
          ornaments: prev.tree.ornaments.filter((item) => item.id !== target.id),
          messageCount: result.messageCount,
          ownerView: { openedCount: result.openedCount, allOpened: result.allOpened },
        },
      }));
      setDeleteTarget(null);
      setRevealMessage((prev) => (prev && prev.id === target.id ? null : prev));
      toast('已取下这条祝福', 'success');
    } catch (caught) {
      if (caught instanceof ApiError) {
        if (caught.code === 'MESSAGE_NOT_FOUND') {
          setDeleteTarget(null);
          setRevealMessage((prev) => (prev && prev.id === target.id ? null : prev));
          toast('这条祝福已经不在了', 'info');
          void refresh({ silent: true });
          return;
        }
        if (caught.code === 'MESSAGE_NOT_OPENED') {
          setDeleteTarget(null);
          toast('这条祝福还没有拆开，不能删除', 'info');
          void refresh({ silent: true });
          return;
        }
        if (caught.code === 'TREE_BLOCKED' || caught.code === 'TREE_NOT_FOUND') {
          setDeleteTarget(null);
          setRevealMessage(null);
          void refresh();
          return;
        }
        if (caught.code === 'AUTH_REQUIRED') {
          setDeleteTarget(null);
          setRevealMessage(null);
          redirectToLogin();
          return;
        }
        if (caught.code === 'NOT_TREE_OWNER') {
          setDeleteTarget(null);
          setRevealMessage(null);
          toast('只有树主人可以删除祝福', 'error');
          void refresh({ silent: true });
          return;
        }
        setDeleteError(caught.message || '删除没有成功，请稍后再试');
        return;
      }
      setDeleteError('删除没有成功，请稍后再试');
    } finally {
      setDeleteBusy(false);
    }
  }, [deleteBusy, deleteTarget, redirectToLogin, refresh, shareCode, toast, updateData]);

  const openReport = useCallback(() => {
    if (!revealMessage) return;
    if (revealMessage.reportPending) {
      toast('这条祝福已经举报过了，管理员正在处理中', 'info');
      return;
    }
    setReportTarget(revealMessage);
  }, [revealMessage, toast]);

  const handleReported = useCallback(
    (updated: OpenedMessageView, alreadyReported: boolean) => {
      setReportTarget(null);
      setRevealMessage((prev) => (prev && prev.id === updated.id ? { ...prev, reportPending: true } : prev));
      updateData((prev) => ({
        ...prev,
        tree: {
          ...prev.tree,
          ornaments: prev.tree.ornaments.map((item) =>
            item.id === updated.id ? { ...item, reportPending: true } : item,
          ),
        },
      }));
      toast(
        alreadyReported ? '已提交过举报，管理员正在处理' : '已提交举报，管理员会尽快处理',
        alreadyReported ? 'info' : 'success',
      );
    },
    [toast, updateData],
  );

  const handleReportInterrupt = useCallback(
    (code: ApiErrorCode, message: string) => {
      setReportTarget(null);
      setRevealMessage(null);
      if (code === 'TREE_BLOCKED' || code === 'TREE_NOT_FOUND') {
        toast(message || '这棵圣诞树暂时无法访问', 'error');
        void refresh();
        return;
      }
      if (code === 'AUTH_REQUIRED') {
        redirectToLogin();
        return;
      }
      if (code === 'MESSAGE_NOT_FOUND' || code === 'MESSAGE_NOT_OPENED' || code === 'NOT_TREE_OWNER' || code === 'TREE_LOCKED') {
        toast(message || '这条祝福的状态已经变了，请再试一次', 'info');
        void refresh({ silent: true });
        return;
      }
      toast(message || '举报没有提交成功，请稍后再试', 'error');
    },
    [redirectToLogin, refresh, toast],
  );

  /* ---------------------------------------------------------------- */
  /* Collection (book of wishes)                                       */
  /* ---------------------------------------------------------------- */
  const loadCollection = useCallback(async () => {
    const requestId = ++collectionReqRef.current;
    setCollection((prev) => ({ ...prev, status: 'loading', error: null }));
    try {
      const result = await getCollection(shareCode);
      if (requestId !== collectionReqRef.current) return;
      setCollection({
        status: 'ready',
        messages: result.messages,
        openedCount: result.openedCount,
        messageCount: result.messageCount,
        allOpened: result.allOpened,
        error: null,
      });
      const before = treeRef.current;
      updateData((prev) => ({
        ...prev,
        tree: {
          ...prev.tree,
          messageCount: result.messageCount,
          ownerView: { openedCount: result.openedCount, allOpened: result.allOpened },
          ornaments: prev.tree.ornaments.filter(
            (item) => item.opened !== true || result.messages.some((message) => message.id === item.id),
          ),
        },
      }));
      if (
        before &&
        (before.messageCount !== result.messageCount ||
          (before.ownerView?.openedCount ?? 0) !== result.openedCount)
      ) {
        void refresh({ silent: true });
      }
    } catch (caught) {
      if (requestId !== collectionReqRef.current) return;
      if (caught instanceof ApiError) {
        if (caught.code === 'TREE_LOCKED') {
          setCollection((prev) => ({
            ...prev,
            status: 'error',
            error: '还没到揭晓时间，祝福册暂时打不开。',
          }));
          void refresh({ silent: true });
          return;
        }
        if (caught.code === 'AUTH_REQUIRED') {
          setCollectionOpen(false);
          redirectToLogin();
          return;
        }
        if (caught.code === 'TREE_BLOCKED' || caught.code === 'TREE_NOT_FOUND') {
          setCollectionOpen(false);
          void refresh();
          return;
        }
        if (caught.code === 'NOT_TREE_OWNER') {
          setCollection((prev) => ({
            ...prev,
            status: 'error',
            error: '只有树主人可以翻看祝福册。',
          }));
          void refresh({ silent: true });
          return;
        }
        setCollection((prev) => ({
          ...prev,
          status: 'error',
          error: caught.message || '祝福册暂时没有翻开，请稍后再试。',
        }));
        return;
      }
      setCollection((prev) => ({
        ...prev,
        status: 'error',
        error: '祝福册暂时没有翻开，请稍后再试。',
      }));
    }
  }, [redirectToLogin, refresh, shareCode, updateData]);

  const openCollection = useCallback(() => {
    setCollectionOpen(true);
    setCollection({
      status: 'loading',
      messages: [],
      openedCount,
      messageCount,
      allOpened,
      error: null,
    });
    void loadCollection();
  }, [allOpened, loadCollection, messageCount, openedCount]);

  const closeCollection = useCallback(() => {
    collectionReqRef.current += 1;
    setCollectionOpen(false);
  }, []);

  const handleCollectionRead = useCallback((message: OpenedMessageView) => {
    collectionReqRef.current += 1;
    setCollectionOpen(false);
    setRevealMessage(message);
  }, []);

  /* ---------------------------------------------------------------- */
  /* Export wish book (PDF)                                            */
  /* ---------------------------------------------------------------- */
  const openExport = useCallback(() => {
    setExportOpen(true);
  }, []);

  const closeExport = useCallback(() => {
    setExportOpen(false);
  }, []);

  // The export sheet fetches a fresh collection (only opened & active wishes) and
  // hands it back so the tree page can reconcile counts / drop ornaments that an
  // admin may have removed in the meantime.
  const handleExportSnapshot = useCallback(
    (result: CollectionResponse) => {
      const before = treeRef.current;
      updateData((prev) => ({
        ...prev,
        tree: {
          ...prev.tree,
          messageCount: result.messageCount,
          ownerView: { openedCount: result.openedCount, allOpened: result.allOpened },
          ornaments: prev.tree.ornaments.filter(
            (item) => item.opened !== true || result.messages.some((message) => message.id === item.id),
          ),
        },
      }));
      if (
        before &&
        (before.messageCount !== result.messageCount ||
          (before.ownerView?.openedCount ?? 0) !== result.openedCount)
      ) {
        void refresh({ silent: true });
      }
    },
    [refresh, updateData],
  );

  // Deleting from the export sheet immediately removes the ornament from the stage
  // and updates messageCount / openedCount / allOpened from the server response.
  const handleExportTreeSync = useCallback(
    (result: DeleteMessageResponse, deletedId: string) => {
      updateData((prev) => ({
        ...prev,
        tree: {
          ...prev.tree,
          ornaments: prev.tree.ornaments.filter((item) => item.id !== deletedId),
          messageCount: result.messageCount,
          ownerView: { openedCount: result.openedCount, allOpened: result.allOpened },
        },
      }));
      // Drop any cached copy of the book of wishes so the next open refetches the
      // reduced list (the export sheet itself already removed the item locally).
      collectionReqRef.current += 1;
      setCollection(EMPTY_COLLECTION);
    },
    [updateData],
  );

  const handleExportInterrupt = useCallback(
    (code: ApiErrorCode, message: string) => {
      setExportOpen(false);
      if (code === 'TREE_BLOCKED' || code === 'TREE_NOT_FOUND') {
        toast(message || '这棵圣诞树暂时无法访问', 'error');
        void refresh();
        return;
      }
      if (code === 'AUTH_REQUIRED') {
        redirectToLogin();
        return;
      }
      if (code === 'TREE_LOCKED') {
        toast('还没到揭晓时间，祝福册暂时打不开', 'info');
        void refresh({ silent: true });
        return;
      }
      if (code === 'NOT_TREE_OWNER') {
        toast('只有树主人可以导出祝福册', 'error');
        void refresh({ silent: true });
        return;
      }
      toast(message || '操作没有成功，请稍后再试', 'error');
    },
    [redirectToLogin, refresh, toast],
  );

  const handleExportRefresh = useCallback(() => {
    void refresh({ silent: true });
  }, [refresh]);

  /* ---------------------------------------------------------------- */
  /* Message creation                                                  */
  /* ---------------------------------------------------------------- */
  const handleMessageCreated = useCallback(
    (result: CreateMessageResponse) => {
      setMessageOpen(false);
      const newOrnament = result.ornament;
      updateData((prev) => {
        const exists = prev.tree.ornaments.some((item) => item.id === newOrnament.id);
        return {
          ...prev,
          tree: {
            ...prev.tree,
            ornaments: exists
              ? prev.tree.ornaments
              : [...prev.tree.ornaments, { ...newOrnament }],
            messageCount: result.messageCount,
          },
        };
      });
      setFreshId(newOrnament.id);
      if (freshTimerRef.current !== null) window.clearTimeout(freshTimerRef.current);
      freshTimerRef.current = window.setTimeout(() => {
        freshTimerRef.current = null;
        setFreshId(null);
      }, 1600);
      toast('祝福已挂上枝头', 'success');
      // Conversion nudge: after hanging a wish on someone else's tree, invite the
      // visitor to plant their own (this is a visitor-only handler; owners cannot send).
      setWishFollowup(true);
    },
    [toast, updateData],
  );

  const handleMessageInterrupt = useCallback(
    (code: ApiErrorCode, message: string) => {
      if (code === 'TREE_SEALED' || code === 'OWNER_CANNOT_SEND') {
        void refresh({ silent: true });
        return;
      }
      if (code === 'TREE_BLOCKED' || code === 'TREE_NOT_FOUND') {
        setMessageOpen(false);
        void refresh();
        return;
      }
      if (code === 'AUTH_REQUIRED') {
        setMessageOpen(false);
        redirectToLogin();
        return;
      }
      if (message) toast(message, 'info');
    },
    [redirectToLogin, refresh, toast],
  );

  /* ---------------------------------------------------------------- */
  /* Share / owner menu                                                */
  /* ---------------------------------------------------------------- */
  const openShare = useCallback(() => {
    setJustCreated(false);
    setShareOpen(true);
  }, []);

  const closeShare = useCallback(() => {
    setShareOpen(false);
    setJustCreated(false);
  }, []);

  const openMessageModal = useCallback(() => {
    if (!canSend) return;
    setMessageOpen(true);
  }, [canSend]);

  const handleEditSaved = useCallback(
    (updated: TreeSummary) => {
      setEditOpen(false);
      updateData((prev) => ({ ...prev, tree: { ...prev.tree, title: updated.title } }));
      setAuthTree(updated);
      toast('树名已更新', 'success');
    },
    [setAuthTree, toast, updateData],
  );

  const handleEditInterrupt = useCallback(
    (code: ApiErrorCode, message: string) => {
      setEditOpen(false);
      if (code === 'TREE_BLOCKED' || code === 'TREE_NOT_FOUND') {
        toast(message || '这棵圣诞树暂时无法访问', 'error');
        void refresh();
        return;
      }
      if (code === 'AUTH_REQUIRED') {
        redirectToLogin();
        return;
      }
      if (code === 'NOT_TREE_OWNER') {
        toast('只有树主人可以修改树名', 'error');
        void refresh({ silent: true });
        return;
      }
      toast(message || '操作没有成功，请稍后再试', 'error');
    },
    [redirectToLogin, refresh, toast],
  );

  const handleTreeDeleted = useCallback(() => {
    treeDeletedRef.current = true;
    setDeleteTreeOpen(false);
    setRevealMessage(null);
    setShareOpen(false);
    setJustCreated(false);
    setAuthTree(null);
    toast('圣诞树已删除，账号还在这里', 'success');
    navigate('/', { replace: true });
  }, [navigate, setAuthTree, toast]);

  const handleDeleteTreeInterrupt = useCallback(
    (code: ApiErrorCode, message: string) => {
      setDeleteTreeOpen(false);
      if (code === 'TREE_NOT_FOUND') {
        treeDeletedRef.current = true;
        toast('这棵圣诞树已经被删除了', 'info');
        setAuthTree(null);
        navigate('/', { replace: true });
        return;
      }
      if (code === 'TREE_BLOCKED') {
        toast(message || '这棵圣诞树暂时被屏蔽了', 'error');
        void refresh();
        return;
      }
      if (code === 'AUTH_REQUIRED') {
        setAuthTree(null);
        redirectToLogin();
        return;
      }
      if (code === 'NOT_TREE_OWNER') {
        toast('只有树主人可以删除这棵树', 'error');
        void refresh({ silent: true });
        return;
      }
      toast(message || '操作没有成功，请稍后再试', 'error');
    },
    [navigate, redirectToLogin, refresh, setAuthTree, toast],
  );

  /* ---------------------------------------------------------------- */
  /* Render: loading / error / tree                                    */
  /* ---------------------------------------------------------------- */
  if (error) {
    return (
      <TreeErrorView
        error={error}
        shareCode={shareCode}
        loginHref={loginHref}
        loggedIn={Boolean(user)}
        ownTree={ownTree}
        onRetry={() => void refresh()}
      />
    );
  }

  if (!data) {
    return (
      <div className="tree-page tree-page--loading">
        <PageLoader label={loading ? '正在推开院门，点亮树上的灯…' : '正在点亮圣诞树…'} />
      </div>
    );
  }

  const t = data.tree;
  const v = data.viewer;
  const ownerUnlocked = v.isOwner && t.unlocked;
  const ownerLocked = v.isOwner && !t.unlocked;
  // Public owner name (new API field). Falls back to the logged-in owner's username
  // if an older backend does not send it yet.
  const ownerUsername =
    (t.ownerUsername ?? '').trim() || (v.isOwner ? (user?.username ?? '').trim() : '') || '树主人';
  const revealDateLong = formatDateTime(t.unlockAt);
  const revealDateShort = formatDateTime(t.unlockAt, { year: false, weekday: false });
  const progressPercent =
    t.messageCount > 0 ? Math.min(100, Math.round((t.ownerView?.openedCount ?? 0) / t.messageCount * 100)) : 0;

  return (
    <div className="tree-page" data-testid="tree-page">
      <SiteHeader
        onShare={openShare}
        accountTestId="tree-account"
        ownerActions={
          v.isOwner
            ? {
                onEditTitle: () => setEditOpen(true),
                onDeleteTree: () => setDeleteTreeOpen(true),
              }
            : undefined
        }
      />

      <main id="main" tabIndex={-1} className="tree-main">
        <div className="container tree-layout">
          <header className="tree-intro">
            <p className="eyebrow">
              <StarGlyph size={10} />
              <span>{v.isOwner ? 'MY CHRISTMAS TREE' : 'A TREE OF WISHES'}</span>
              <span className="eyebrow__dot" aria-hidden="true">
                ·
              </span>
              <span>圣诞树</span>
            </p>
            <h1 className="tree-title" data-testid="tree-title">
              {t.title}
            </h1>
            <p className="tree-owner-name" data-testid="tree-owner-name">
              <UserRound size={14} aria-hidden="true" />
              <span>树主人</span>
              <span className="tree-owner-name__dot" aria-hidden="true">
                {' '}
                ·{' '}
              </span>
              <span className="tree-owner-name__value">{ownerUsername}</span>
            </p>
            <p className="tree-meta">
              <span className="tree-meta__item">
                <CalendarDays size={14} aria-hidden="true" />
                <span>揭晓时间 · {revealDateLong}</span>
              </span>
              {t.unlocked ? (
                <span className="tree-meta__badge tree-meta__badge--open">
                  <Sparkles size={12} aria-hidden="true" />
                  <span>已揭晓</span>
                </span>
              ) : (
                <span className="tree-meta__badge">
                  <Lock size={12} aria-hidden="true" />
                  <span>揭晓前封存中</span>
                </span>
              )}
            </p>
          </header>

          <div className="tree-stage-col">
            <TreeStage
              ornaments={t.ornaments}
              isOwner={v.isOwner}
              unlocked={t.unlocked}
              openingId={openingId}
              revealingId={revealingId}
              freshId={freshId}
              onOrnamentClick={handleOrnamentClick}
            />
            {t.messageCount === 0 ? (
              <p className="tree-empty" data-testid="tree-empty">
                <StarGlyph size={11} />
                <span>树已种好，等朋友把祝福挂上来</span>
              </p>
            ) : !t.unlocked ? (
              <p className="tree-stage-note">
                <Lock size={13} aria-hidden="true" />
                <span>祝福已被好好封存，揭晓前谁也读不到</span>
              </p>
            ) : v.isOwner ? (
              <p className="tree-stage-note tree-stage-note--soft">
                <Heart size={13} aria-hidden="true" />
                <span>{t.ownerView?.allOpened ? '每一颗都拆开了，真好' : '点一点树上的装饰，把祝福一颗颗拆开'}</span>
              </p>
            ) : (
              <p className="tree-stage-note tree-stage-note--soft">
                <Heart size={13} aria-hidden="true" />
                <span>祝福已封存，等树主人亲手拆开</span>
              </p>
            )}
          </div>

          <aside className="tree-panel paper paper-scope" aria-label="祝福状态与操作">
            <div className="tree-panel__top">
              <div className="tree-stats">
                <p className="tree-stats__label">枝头的祝福</p>
                <p className="tree-stats__value">
                  <span className="tree-stats__count" data-testid="tree-message-count">
                    {t.messageCount}
                  </span>
                  <span className="tree-stats__unit">颗祝福</span>
                </p>
              </div>

              <div
                className={`countdown ${t.unlocked ? 'countdown--open' : ''}`.trim()}
                data-testid="tree-countdown"
                data-state={t.unlocked ? 'unlocked' : 'locked'}
              >
                {t.unlocked ? (
                  <>
                    <Sparkles size={16} aria-hidden="true" />
                    <span className="countdown__open-label">祝福已揭晓</span>
                  </>
                ) : (
                  <CountdownTimer unlockAt={t.unlockAt} offsetMs={offsetMs} onDue={handleUnlockDue} />
                )}
              </div>
            </div>

            {ownerUnlocked ? (
              <>
                <div className="tree-panel__hint">
                  <p className="tree-panel__hint-title" data-testid="tree-unlocked-hint">
                    {t.ownerView?.allOpened
                      ? '所有祝福都已拆开'
                      : t.messageCount === 0
                        ? '树已种好，还没有人挂上祝福'
                        : '轻点枝头的装饰，拆开属于你的祝福'}
                  </p>
                  <p className="tree-panel__hint-text">
                    {t.ownerView?.allOpened
                      ? '愿这一年的心意，都被你好好收下。想再读哪一句，就去祝福册里翻一翻；也可以把整本祝福导出成 PDF，慢慢收藏。'
                      : t.messageCount === 0
                        ? '把链接分享给朋友，等他们把第一颗祝福挂上来。'
                        : '每一颗装饰里，都藏着一句写给你的话。拆开之后，还可以在祝福册里反复重读。'}
                  </p>
                </div>

                {t.messageCount > 0 ? (
                  <div className="tree-opened" data-testid="tree-opened-count" aria-live="polite">
                    <div className="tree-opened__row">
                      <span>
                        已拆开 <strong>{(t.ownerView?.openedCount ?? 0).toString()}</strong> / {t.messageCount}{' '}
                      </span>
                      <span className="tree-opened__percent">{progressPercent}%</span>
                    </div>
                    <div className="tree-progress tree-progress--opened" aria-hidden="true">
                      <span className="tree-progress__bar" style={{ width: `${progressPercent}%` }} />
                    </div>
                  </div>
                ) : null}

                {t.ownerView?.allOpened ? (
                  <div className="tree-celebration" data-testid="tree-celebration">
                    <span className="tree-celebration__icon" aria-hidden="true">
                      <PartyPopper size={18} />
                    </span>
                    <div>
                      <p className="tree-celebration__title">全部拆开啦</p>
                      <p className="tree-celebration__text">这棵树上的每一句祝福，都被你认真读过了。</p>
                    </div>
                  </div>
                ) : null}

                <div className="tree-actions">
                  {t.ownerView?.allOpened && t.messageCount > 0 ? (
                    <button
                      type="button"
                      className="btn btn--primary btn--lg btn--block"
                      onClick={openExport}
                      data-testid="tree-export-cta"
                    >
                      <FileDown size={17} aria-hidden="true" />
                      <span>导出祝福册 PDF</span>
                    </button>
                  ) : null}
                  {t.messageCount === 0 ? (
                    <button
                      type="button"
                      className="btn btn--primary btn--lg btn--block"
                      onClick={openShare}
                      data-testid="tree-invite-cta"
                    >
                      <Share2 size={17} aria-hidden="true" />
                      <span>邀请朋友挂祝福</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    ref={collectionCtaRef}
                    className={`btn btn--lg btn--block ${
                      t.messageCount > 0 && !t.ownerView?.allOpened && (t.ownerView?.openedCount ?? 0) > 0
                        ? 'btn--primary'
                        : 'btn--ghost'
                    }`}
                    onClick={openCollection}
                    data-testid="tree-collection-cta"
                  >
                    <BookOpen size={17} aria-hidden="true" />
                    <span>
                      翻看祝福册
                      {t.messageCount > 0 ? `（已拆 ${t.ownerView?.openedCount ?? 0}）` : ''}
                    </span>
                  </button>
                  {t.messageCount > 0 ? (
                    <button
                      type="button"
                      className="btn btn--ghost btn--lg btn--block"
                      onClick={openShare}
                      data-testid="tree-invite-cta"
                    >
                      <Share2 size={17} aria-hidden="true" />
                      <span>邀请朋友来见证</span>
                    </button>
                  ) : null}
                </div>
              </>
            ) : null}

            {ownerLocked ? (
              <>
                <div className="tree-panel__hint">
                  <p className="tree-panel__hint-title" data-testid="tree-owner-hint">
                    {t.messageCount === 0
                      ? '等第一颗祝福挂上枝头'
                      : `已挂上 ${t.messageCount} 颗祝福，等揭晓时亲手拆开`}
                  </p>
                  <p className="tree-panel__hint-text">
                    {t.messageCount === 0
                      ? '把链接分享给朋友吧。揭晓之前，祝福会被好好封存，连你也读不到。'
                      : `祝福已封存。${revealDateShort} 揭晓后，轻点枝头的装饰，就能一颗颗拆开。`}
                  </p>
                </div>
                <div className="tree-actions">
                  <button
                    type="button"
                    className="btn btn--primary btn--lg btn--block"
                    onClick={openShare}
                    data-testid="tree-invite-cta"
                  >
                    <Share2 size={17} aria-hidden="true" />
                    <span>{t.messageCount === 0 ? '邀请朋友挂祝福' : '分享邀请'}</span>
                  </button>
                </div>
                <p className="tree-panel__small">
                  <Lock size={12} aria-hidden="true" />
                  <span>揭晓前，任何人的祝福都不会被读到。</span>
                </p>
              </>
            ) : null}

            {!v.isOwner ? (
              <>
                {wishFollowup ? (
                  <div className="tree-followup" data-testid="wish-followup" role="status">
                    <button
                      type="button"
                      className="tree-followup__close"
                      aria-label="关闭种树提示"
                      onClick={() => setWishFollowup(false)}
                      data-testid="wish-followup-dismiss"
                    >
                      <X size={14} aria-hidden="true" />
                    </button>
                    <div className="tree-followup__head">
                      <span className="tree-followup__seal" aria-hidden="true">
                        <TreePine size={17} />
                      </span>
                      <div>
                        <p className="tree-followup__eyebrow">A TREE OF YOUR OWN</p>
                        <p className="tree-followup__title">祝福已挂上枝头</p>
                      </div>
                    </div>
                    <p className="tree-followup__text">
                      也种一棵属于自己的圣诞树吧。把朋友们的心意留在时间里，到揭晓那天，再一颗一颗拆开。
                    </p>
                    {ownTree ? (
                      <Link
                        to={`/t/${ownTree.shareCode}`}
                        className="btn btn--primary btn--sm tree-followup__cta"
                        data-testid="wish-followup-cta"
                        onClick={() => setWishFollowup(false)}
                      >
                        <span>去看看我的圣诞树</span>
                      </Link>
                    ) : user ? (
                      <Link
                        to="/create"
                        className="btn btn--primary btn--sm tree-followup__cta"
                        data-testid="wish-followup-cta"
                        onClick={() => setWishFollowup(false)}
                      >
                        <TreePine size={15} aria-hidden="true" />
                        <span>种一棵我的圣诞树</span>
                      </Link>
                    ) : (
                      <Link
                        to="/login?mode=register&intent=create"
                        className="btn btn--primary btn--sm tree-followup__cta"
                        data-testid="wish-followup-cta"
                        onClick={() => setWishFollowup(false)}
                      >
                        <TreePine size={15} aria-hidden="true" />
                        <span>注册 / 登录，种一棵我的圣诞树</span>
                      </Link>
                    )}
                  </div>
                ) : null}

                <div className="tree-panel__hint">
                  {v.canSend ? (
                    <>
                      <p className="tree-panel__hint-title">
                        {t.messageCount === 0 ? '成为第一个挂祝福的人' : '把想说的话，挂上枝头'}
                      </p>
                      <p className="tree-panel__hint-text">
                        树主人会在 {revealDateShort} 亲手拆开每一颗。揭晓之前，谁也读不到你的祝福。
                      </p>
                    </>
                  ) : t.unlocked ? (
                    <>
                      <p className="tree-panel__hint-title">祝福已封存，等树主人亲手拆开</p>
                      <p className="tree-panel__hint-text">
                        揭晓时间已到，不能再挂新的祝福了。可以分享这棵树，让更多朋友一起见证。
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="tree-panel__hint-title">祝福已封存，等树主人亲手拆开</p>
                      <p className="tree-panel__hint-text">可以分享这棵树，让更多朋友一起见证。</p>
                    </>
                  )}
                </div>

                <div className="tree-actions">
                  <button
                    type="button"
                    className="btn btn--primary btn--lg btn--block"
                    onClick={openMessageModal}
                    disabled={!v.canSend}
                    data-testid="tree-message-cta"
                    aria-describedby={!v.canSend ? 'tree-message-cta-hint' : undefined}
                  >
                    {v.canSend ? (
                      <>
                        <PenLine size={17} aria-hidden="true" />
                        <span>挂一颗祝福</span>
                      </>
                    ) : (
                      <>
                        <Lock size={16} aria-hidden="true" />
                        <span>祝福已封存</span>
                      </>
                    )}
                  </button>
                  {!v.canSend ? (
                    <span className="sr-only" id="tree-message-cta-hint">
                      {t.unlocked ? '揭晓时间已到，不能再新增祝福。' : '现在暂时不能留言，可以分享这棵树。'}
                    </span>
                  ) : null}
                  <button
                    type="button"
                    className="btn btn--ghost btn--lg btn--block"
                    onClick={openShare}
                    data-testid="tree-visitor-share"
                  >
                    <Share2 size={17} aria-hidden="true" />
                    <span>分享这棵树</span>
                  </button>
                </div>
                <p className="tree-panel__small">
                  {v.canSend ? (
                    <>
                      <Lock size={12} aria-hidden="true" />
                      <span>
                        {user ? '可以署名，也可以匿名；' : '无需登录也能留言；'}揭晓前只有树主人能亲手拆开。
                      </span>
                    </>
                  ) : (
                    <>
                      <Heart size={12} aria-hidden="true" />
                      <span>谢谢你愿意为这棵树停留。</span>
                    </>
                  )}
                </p>

                {/* Always-available route to plant your own tree — even if you only
                    came to leave a wish, or you log in/register from this page. */}
                <div className="tree-own-cta" data-testid="tree-own-cta">
                  {ownTree ? (
                    <>
                      <p className="tree-own-cta__text">你已经有一棵自己的圣诞树了。</p>
                      <Link
                        to={`/t/${ownTree.shareCode}`}
                        className="tree-own-cta__link"
                        data-testid="tree-own-tree-link"
                      >
                        去看看我的树
                        <span aria-hidden="true">→</span>
                      </Link>
                    </>
                  ) : (
                    <>
                      <p className="tree-own-cta__text">也想拥有一棵自己的圣诞树，把朋友的祝福留在时间里？</p>
                      <Link
                        to={user ? '/create' : '/login?mode=register&intent=create'}
                        className="tree-own-cta__link"
                        data-testid="tree-create-cta"
                      >
                        {user ? '种一棵我的圣诞树' : '注册 / 登录，种一棵我的圣诞树'}
                        <span aria-hidden="true">→</span>
                      </Link>
                    </>
                  )}
                </div>
              </>
            ) : null}

            <OrnamentRule tone="pine" className="tree-panel__rule" />
            <p className="tree-panel__foot">
              <Sparkles size={13} aria-hidden="true" />
              <span>
                {t.unlocked
                  ? '祝福已封存。愿每一句真心话，都被温柔接住。'
                  : `距离揭晓还有一段时间。${revealDateShort}，这棵树会被点亮。`}
              </span>
            </p>
          </aside>
        </div>
      </main>

      <SiteFooter />

      <MessageModal
        open={messageOpen}
        shareCode={shareCode}
        treeTitle={t.title}
        defaultNickname={user?.username ?? ''}
        isGuest={!user}
        onClose={() => setMessageOpen(false)}
        onCreated={handleMessageCreated}
        onInterrupt={handleMessageInterrupt}
      />

      <RevealModal
        message={revealMessage}
        onClose={() => setRevealMessage(null)}
        onReport={openReport}
        onDelete={requestDeleteMessage}
        returnFocusRef={collectionCtaRef}
      />

      <CollectionModal
        open={collectionOpen}
        state={collection}
        onRetry={() => void loadCollection()}
        onClose={closeCollection}
        onRead={handleCollectionRead}
        returnFocusRef={collectionCtaRef}
      />

      <ExportModal
        open={exportOpen}
        shareCode={shareCode}
        title={t.title}
        ownerUsername={ownerUsername}
        unlockAt={t.unlockAt}
        ornaments={t.ornaments}
        onClose={closeExport}
        onSnapshot={handleExportSnapshot}
        onTreeSync={handleExportTreeSync}
        onInterrupt={handleExportInterrupt}
        onRefresh={handleExportRefresh}
        returnFocusRef={collectionCtaRef}
      />

      <ShareModal
        open={shareOpen}
        title={t.title}
        ownerUsername={ownerUsername}
        shareCode={t.shareCode}
        unlockAt={t.unlockAt}
        ornaments={t.ornaments}
        justCreated={justCreated}
        onClose={closeShare}
      />

      <ReportModal
        open={Boolean(reportTarget)}
        message={reportTarget}
        shareCode={shareCode}
        onClose={() => setReportTarget(null)}
        onReported={handleReported}
        onInterrupt={handleReportInterrupt}
      />

      <EditTitleModal
        open={editOpen}
        shareCode={shareCode}
        currentTitle={t.title}
        onClose={() => setEditOpen(false)}
        onSaved={handleEditSaved}
        onInterrupt={handleEditInterrupt}
      />

      <DeleteTreeModal
        open={deleteTreeOpen}
        shareCode={shareCode}
        title={t.title}
        onClose={() => setDeleteTreeOpen(false)}
        onDeleted={handleTreeDeleted}
        onInterrupt={handleDeleteTreeInterrupt}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="删除这条祝福？"
        description={
          <>
            这条祝福来自「{deleteTarget?.displayName ?? '匿名访客'}」。删除后无法恢复，树上的这颗装饰也会一并取下。
          </>
        }
        confirmLabel="删除留言"
        busyLabel="正在删除…"
        cancelLabel="再想想"
        tone="danger"
        busy={deleteBusy}
        error={deleteError}
        onConfirm={() => void confirmDeleteMessage()}
        onClose={closeDeleteConfirm}
      />
    </div>
  );
}
