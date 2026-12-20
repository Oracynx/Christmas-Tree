import { Link } from 'react-router-dom';
import { MessageCircle, Snowflake } from 'lucide-react';
import { DEVELOPER_QQ, DEVELOPER_QQ_URL } from '@gift-tree/core';
import { BrandMark } from './Brand';
import { usePrefersReducedMotion } from '../lib/hooks';
import { setSnowEnabled, useSnowEnabled } from '../lib/snow';

function SnowToggle() {
  const reduced = usePrefersReducedMotion();
  const enabled = useSnowEnabled();
  if (reduced) return null;
  return (
    <button
      type="button"
      className="footer-snow"
      onClick={() => setSnowEnabled(!enabled)}
      aria-pressed={enabled}
      data-testid="snow-toggle"
    >
      <Snowflake size={13} aria-hidden="true" />
      <span>{enabled ? '飘雪：开' : '飘雪：关'}</span>
    </button>
  );
}

export function SiteFooter() {
  const year = new Date().getFullYear();
  return (
    <footer className="site-footer">
      <div className="container site-footer__inner">
        <div className="site-footer__brand">
          <BrandMark size={22} />
          <span>
            Christmas Tree <span className="site-footer__sep" aria-hidden="true">·</span> 把祝福，留在时间里
          </span>
        </div>
        <div className="site-footer__meta">
          <span>© {year} Christmas Tree</span>
          <span className="site-footer__dot" aria-hidden="true">
            ·
          </span>
          <a
            className="site-footer__qq"
            href={DEVELOPER_QQ_URL}
            target="_blank"
            rel="noopener noreferrer"
            title="点击联系开发者（QQ）"
            data-testid="developer-qq"
          >
            <MessageCircle size={13} aria-hidden="true" />
            <span>开发者 QQ：{DEVELOPER_QQ}</span>
          </a>
          <span className="site-footer__dot" aria-hidden="true">
            ·
          </span>
          <SnowToggle />
          <span className="site-footer__dot" aria-hidden="true">
            ·
          </span>
          <Link to="/admin" className="site-footer__admin" data-testid="footer-admin-link">
            管理入口
          </Link>
        </div>
      </div>
    </footer>
  );
}
