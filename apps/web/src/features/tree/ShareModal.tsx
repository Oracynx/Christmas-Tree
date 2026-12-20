import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Copy,
  Download,
  ImagePlus,
  Info,
  QrCode,
  Share2,
  Smartphone,
  Sparkles,
} from 'lucide-react';
import type { OrnamentBase } from '@gift-tree/core';
import { Modal } from '../../components/Modal';
import { OrnamentRule, StarGlyph } from '../../components/OrnamentRule';
import { copyToClipboard } from '../../lib/clipboard';
import { useToast } from '../../lib/toast';
import { inviteTextFor, shareUrlFor } from '../../lib/navigation';
import { posterFileName, renderInvitePoster } from './poster';

interface ShareModalProps {
  open: boolean;
  title: string;
  /** Public owner name, printed on the invitation poster as `树主人 · <name>`. */
  ownerUsername: string;
  shareCode: string;
  unlockAt: string;
  ornaments: OrnamentBase[];
  justCreated?: boolean;
  onClose: () => void;
}

type CopiedKind = 'link' | 'text' | null;
type PosterStatus = 'idle' | 'generating' | 'ready' | 'error';

export function ShareModal({
  open,
  title,
  ownerUsername,
  shareCode,
  unlockAt,
  ornaments,
  justCreated = false,
  onClose,
}: ShareModalProps) {
  const { toast } = useToast();
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);
  const [copied, setCopied] = useState<CopiedKind>(null);
  const [canNativeShare, setCanNativeShare] = useState(false);
  const [posterStatus, setPosterStatus] = useState<PosterStatus>('idle');
  const [posterUrl, setPosterUrl] = useState<string | null>(null);
  const [posterError, setPosterError] = useState<string | null>(null);

  const linkRef = useRef<HTMLInputElement>(null);
  const copyTimerRef = useRef<number | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const posterRunRef = useRef(0);

  const url = shareUrlFor(shareCode);
  const invite = inviteTextFor({ title, unlockAt, url });

  const clearCopyTimer = useCallback(() => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, []);

  const releasePoster = useCallback(() => {
    posterRunRef.current += 1;
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    setPosterUrl(null);
    setPosterStatus('idle');
    setPosterError(null);
  }, []);

  useEffect(() => {
    if (!open) {
      setCopied(null);
      releasePoster();
      return;
    }
    let cancelled = false;
    setCopied(null);
    setQrDataUrl(null);
    setQrError(null);
    setPosterUrl(null);
    setPosterStatus('idle');
    setPosterError(null);
    setCanNativeShare(typeof navigator !== 'undefined' && typeof navigator.share === 'function');

    void (async () => {
      try {
        // Lazy-loaded so the QR library stays out of the initial bundle.
        const mod = (await import('qrcode')) as typeof import('qrcode') & {
          default?: typeof import('qrcode');
        };
        const qr = mod.default ?? mod;
        const dataUrl = await qr.toDataURL(url, {
          width: 420,
          margin: 1,
          errorCorrectionLevel: 'M',
          color: { dark: '#0b211b', light: '#fbf7ec' },
        });
        if (!cancelled) setQrDataUrl(dataUrl);
      } catch {
        if (!cancelled) setQrError('二维码暂时没有生成出来，可以直接复制链接分享。');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, url, releasePoster]);

  useEffect(() => clearCopyTimer, [clearCopyTimer]);

  // Revoke any poster blob URL if the component unmounts while the sheet is open.
  useEffect(() => {
    return () => {
      posterRunRef.current += 1;
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
    };
  }, []);

  const markCopied = (kind: Exclude<CopiedKind, null>) => {
    setCopied(kind);
    clearCopyTimer();
    copyTimerRef.current = window.setTimeout(() => {
      copyTimerRef.current = null;
      setCopied(null);
    }, 2400);
  };

  const handleCopyLink = async () => {
    const ok = await copyToClipboard(url);
    if (ok) {
      markCopied('link');
      toast('链接已复制，去发给朋友吧', 'success');
    } else {
      toast('复制没有成功，请长按链接手动复制', 'error');
    }
  };

  const handleCopyText = async () => {
    const ok = await copyToClipboard(invite);
    if (ok) {
      markCopied('text');
      toast('邀请文案已复制', 'success');
    } else {
      toast('复制没有成功，请长按文案手动复制', 'error');
    }
  };

  const handleSystemShare = async () => {
    if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') return;
    try {
      await navigator.share({ title: `「${title}」的圣诞树`, text: invite, url });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      toast('系统分享没有成功，可以复制链接分享', 'error');
    }
  };

  const handleGeneratePoster = async () => {
    if (posterStatus === 'generating') return;
    const runId = ++posterRunRef.current;
    setPosterStatus('generating');
    setPosterError(null);
    try {
      const blob = await renderInvitePoster({
        title,
        ownerUsername,
        unlockAt,
        shareCode,
        url,
        ornaments,
      });
      if (runId !== posterRunRef.current) return;
      const objectUrl = URL.createObjectURL(blob);
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = objectUrl;
      setPosterUrl(objectUrl);
      setPosterStatus('ready');

      // Auto-download. If the browser blocks it (e.g. some in-app webviews),
      // the preview + "保存图片" button + long-press hint remain available.
      try {
        const anchor = document.createElement('a');
        anchor.href = objectUrl;
        anchor.download = posterFileName(shareCode);
        anchor.rel = 'noopener';
        anchor.style.display = 'none';
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
      } catch {
        // Ignore: the preview below is still usable.
      }
    } catch (error) {
      if (runId !== posterRunRef.current) return;
      console.error('[invite-poster]', error);
      setPosterStatus('error');
      setPosterError('邀请图没有生成出来，可能是图片或二维码加载失败。请再试一次。');
    }
  };

  const handleClose = () => {
    clearCopyTimer();
    onClose();
  };

  const posterBusy = posterStatus === 'generating';

  return (
    <Modal
      open={open}
      onClose={handleClose}
      size="md"
      variant="paper"
      testId="share-modal"
      closeTestId="share-close"
      closeLabel="关闭分享弹层"
      labelledBy="share-title"
      initialFocusRef={linkRef}
      closeDisabled={posterBusy}
    >
      <div className="sheet-body share-body">
        <header className="sheet-head">
          <p className="modal-eyebrow">
            <StarGlyph size={10} />
            <span>PASS IT ON</span>
          </p>
          <h2 id="share-title" className="modal-title">
            {justCreated ? '树已种好，把邀请送出去' : '把邀请送出去'}
          </h2>
          <p className="modal-sub">
            {justCreated
              ? '你的圣诞树已经种好了。把链接分享给朋友，请他们来挂上第一颗祝福吧。'
              : '朋友打开链接就能挂祝福，无需登录。等揭晓那天，你亲手拆开每一颗。'}
          </p>
        </header>

        <OrnamentRule tone="pine" className="sheet-rule" />

        <div className="share-link">
          <label className="field__label" htmlFor="share-link-input">
            分享链接
          </label>
          <div className="share-link__row">
            <input
              ref={linkRef}
              id="share-link-input"
              type="text"
              className="input share-link__input"
              value={url}
              readOnly
              onFocus={(event) => event.currentTarget.select()}
              aria-label="圣诞树分享链接"
              data-testid="share-link"
            />
            <button
              type="button"
              className="btn btn--primary share-link__copy"
              onClick={() => void handleCopyLink()}
              data-testid="share-copy"
            >
              <Copy size={15} aria-hidden="true" />
              <span>{copied === 'link' ? '已复制' : '复制链接'}</span>
            </button>
          </div>
        </div>

        <div className="share-grid">
          <div className="share-qr-card">
            <div className="share-qr-frame">
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt={`「${title}」的分享二维码`}
                  width={168}
                  height={168}
                  className="share-qr-img"
                  data-testid="share-qr"
                />
              ) : qrError ? (
                <div className="share-qr-fallback" role="status">
                  <QrCode size={26} aria-hidden="true" />
                  <span>{qrError}</span>
                </div>
              ) : (
                <div className="share-qr-loading" role="status" data-testid="share-qr-loading">
                  <span className="spinner" aria-hidden="true" />
                  <span>正在生成二维码…</span>
                </div>
              )}
            </div>
            <p className="share-qr-caption">
              <Smartphone size={13} aria-hidden="true" />
              <span>微信扫码，或长按识别</span>
            </p>
          </div>

          <div className="share-side">
            <button
              type="button"
              className="btn btn--ghost btn--block"
              onClick={() => void handleCopyText()}
              data-testid="share-copy-text"
            >
              <Copy size={15} aria-hidden="true" />
              <span>{copied === 'text' ? '已复制邀请文案' : '复制邀请文案'}</span>
            </button>
            {canNativeShare ? (
              <button
                type="button"
                className="btn btn--ghost btn--block"
                onClick={() => void handleSystemShare()}
                data-testid="share-system"
              >
                <Share2 size={15} aria-hidden="true" />
                <span>用系统分享</span>
              </button>
            ) : null}
            <div className="share-invite-preview">
              <p className="share-invite-preview__label">邀请文案预览</p>
              <p className="share-invite-preview__text">{invite}</p>
            </div>
          </div>
        </div>

        <p className="share-wechat">
          <Info size={14} aria-hidden="true" />
          <span>在微信里打开时，点右上角「···」也能直接分享给朋友；朋友扫码或打开链接，会直接看到「挂一颗祝福」。</span>
        </p>

        <section className="share-poster" aria-labelledby="share-poster-title">
          <div className="share-poster__head">
            <div className="share-poster__intro">
              <p className="share-poster__label" id="share-poster-title">
                <ImagePlus size={15} aria-hidden="true" />
                <span>圣诞树邀请图</span>
              </p>
              <p className="share-poster__hint">
                把树、树名和二维码合成一张 1080 × 1440 的邀请卡，适合发朋友圈或收藏。
              </p>
            </div>
            <button
              type="button"
              className="btn btn--ghost share-poster__btn"
              onClick={() => void handleGeneratePoster()}
              disabled={posterBusy}
              aria-busy={posterBusy}
              data-testid="share-poster-generate"
            >
              {posterBusy ? (
                <>
                  <span className="spinner" aria-hidden="true" />
                  <span>正在生成…</span>
                </>
              ) : (
                <>
                  <ImagePlus size={15} aria-hidden="true" />
                  <span>
                    {posterStatus === 'ready'
                      ? '重新生成邀请图'
                      : posterStatus === 'error'
                        ? '再试一次'
                        : '生成邀请图'}
                  </span>
                </>
              )}
            </button>
          </div>

          {posterStatus !== 'idle' ? (
            <p
              className={`share-poster__status ${posterStatus === 'error' ? 'is-error' : ''}`.trim()}
              role="status"
              data-testid="share-poster-status"
            >
              {posterStatus === 'generating'
                ? '正在把树和祝福画进邀请卡，稍等一下…'
                : posterStatus === 'ready'
                  ? '邀请图已生成并开始下载；如果没有自动下载，可以点「保存图片」或长按图片保存。'
                  : '邀请图没有生成出来。'}
            </p>
          ) : null}

          {posterStatus === 'error' ? (
            <div className="form-error" role="alert" data-testid="share-poster-error">
              <AlertCircle size={16} aria-hidden="true" />
              <span>{posterError ?? '邀请图没有生成出来，请再试一次。'}</span>
            </div>
          ) : null}

          {posterStatus === 'ready' && posterUrl ? (
            <div className="share-poster__result" data-testid="share-poster-result">
              <div className="share-poster__preview-wrap">
                <img
                  src={posterUrl}
                  alt={`「${title}」的圣诞树邀请图`}
                  className="share-poster__preview"
                  data-testid="share-poster-preview"
                />
              </div>
              <div className="share-poster__meta">
                <p className="share-poster__ready">
                  <Sparkles size={14} aria-hidden="true" />
                  <span>邀请卡已备好</span>
                </p>
                <p className="share-poster__note">
                  手机上长按图片即可保存到相册；也可以点下面的按钮再下载一次。
                </p>
                <a
                  href={posterUrl}
                  download={posterFileName(shareCode)}
                  className="btn btn--primary"
                  data-testid="share-poster-download"
                >
                  <Download size={15} aria-hidden="true" />
                  <span>保存图片</span>
                </a>
                <p className="share-poster__note share-poster__note--dim">
                  图片里的二维码指向这棵树的留言入口，朋友扫码就能挂一颗祝福。
                </p>
              </div>
            </div>
          ) : null}
        </section>

        <div className="modal-actions">
          <button
            type="button"
            className="btn btn--primary"
            onClick={handleClose}
            data-testid="share-done"
          >
            好了，去看看树
          </button>
        </div>
      </div>
    </Modal>
  );
}
