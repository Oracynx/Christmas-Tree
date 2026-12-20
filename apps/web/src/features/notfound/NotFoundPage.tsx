import { Link } from 'react-router-dom';
import { ArrowLeft, LogIn, TreePine } from 'lucide-react';
import { SiteHeader } from '../../components/Header';
import { SiteFooter } from '../../components/Footer';
import { OrnamentArt } from '../../components/OrnamentArt';
import { OrnamentRule, StarGlyph } from '../../components/OrnamentRule';
import { useAuth } from '../../lib/auth';
import './notfound.css';

export function NotFoundPage() {
  const { user, tree } = useAuth();

  return (
    <div className="notfound-page" data-testid="not-found">
      <SiteHeader />
      <main id="main" tabIndex={-1} className="notfound-main">
        <div className="container notfound">
          <div className="notfound__art" aria-hidden="true">
            <span className="notfound__glow" />
            <span className="notfound__code">404</span>
            <span className="notfound__orn notfound__orn--a">
              <OrnamentArt shape="star" color="gold" size={52} eager />
            </span>
            <span className="notfound__orn notfound__orn--b">
              <OrnamentArt shape="snowflake" color="ivory" size={46} eager />
            </span>
            <span className="notfound__orn notfound__orn--c">
              <OrnamentArt shape="ball" color="crimson" size={40} eager />
            </span>
          </div>
          <p className="eyebrow">
            <StarGlyph size={10} />
            <span>LOST IN THE PINES</span>
          </p>
          <h1 className="notfound__title">这条小径没有通向任何一棵圣诞树</h1>
          <p className="notfound__text">
            可能是链接写错了，或者页面已经搬走了。回到首页，或者去登录看看你的那棵树。
          </p>
          <div className="notfound__actions">
            <Link to="/" className="btn btn--primary btn--lg" data-testid="not-found-home">
              <ArrowLeft size={16} aria-hidden="true" />
              <span>回到首页</span>
            </Link>
            {user ? (
              tree ? (
                <Link to={`/t/${tree.shareCode}`} className="btn btn--ghost btn--lg" data-testid="not-found-tree">
                  <TreePine size={16} aria-hidden="true" />
                  <span>我的圣诞树</span>
                </Link>
              ) : (
                <Link to="/create" className="btn btn--ghost btn--lg" data-testid="not-found-create">
                  <TreePine size={16} aria-hidden="true" />
                  <span>种一棵我的圣诞树</span>
                </Link>
              )
            ) : (
              <Link to="/login" className="btn btn--ghost btn--lg" data-testid="not-found-login">
                <LogIn size={16} aria-hidden="true" />
                <span>去登录</span>
              </Link>
            )}
          </div>
          <OrnamentRule className="notfound__rule" />
          <p className="notfound__small">如果你是在找朋友的圣诞树，请再核对一下分享链接。</p>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
