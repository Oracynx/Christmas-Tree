import type { CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Gift, Lock, Sparkles, TreePine } from 'lucide-react';
import { ornamentForSlot } from '@gift-tree/core';
import { SiteHeader } from '../../components/Header';
import { SiteFooter } from '../../components/Footer';
import { TreeArt } from '../../components/TreeArt';
import { OrnamentArt } from '../../components/OrnamentArt';
import { OrnamentRule, StarGlyph } from '../../components/OrnamentRule';
import './landing.css';

/** A handful of deterministic demo ornaments so the landing tree looks hand-decorated but calm. */
const DEMO_SLOTS = [0, 1, 2, 3, 4, 5, 8, 9, 11, 17, 23] as const;
const DEMO_ORNAMENTS = DEMO_SLOTS.map((slot) =>
  ornamentForSlot(slot, 'landing-2026', `landing-ornament-${slot}`),
);

const RITUALS = [
  {
    num: '01',
    title: '种一棵树',
    body: '给树起个名字，定下揭晓的时刻。从此，它只属于你和你的朋友。',
    icon: <TreePine size={20} aria-hidden="true" />,
    shape: 'ball',
    color: 'gold',
  },
  {
    num: '02',
    title: '挂上祝福',
    body: '把链接分享给朋友，他们无需登录，就能把想说的话挂上枝头——署名或匿名都可以。',
    icon: <Gift size={20} aria-hidden="true" />,
    shape: 'gift',
    color: 'crimson',
  },
  {
    num: '03',
    title: '逐个拆开',
    body: '揭晓时刻一到，祝福自动封存。你亲手点开每一颗装饰，把每一句话认真读完。',
    icon: <Sparkles size={20} aria-hidden="true" />,
    shape: 'star',
    color: 'sky',
  },
] as const;

export function LandingPage() {
  return (
    <div className="landing-page" data-testid="landing">
      <SiteHeader loginTestId="landing-login" />

      <main id="main" tabIndex={-1} className="landing-main">
        <section className="landing-hero" aria-labelledby="landing-title">
          <div className="container landing-hero__grid">
            <div className="landing-hero__copy">
              <p className="eyebrow">
                <StarGlyph size={10} />
                <span>A TREE OF WISHES</span>
                <span className="eyebrow__dot" aria-hidden="true">
                  ·
                </span>
                <span>圣诞树</span>
              </p>
              <h1 id="landing-title" className="landing-title">
                <span className="landing-title__line">把祝福，</span>
                <span className="landing-title__line landing-title__line--accent">留在时间里</span>
              </h1>
              <p className="landing-lead">
                种下一棵只属于你的圣诞树，把想说的话挂上枝头。
                <br className="br-desktop" />
                等平安夜揭晓，让每一句祝福，都被认真拆开。
              </p>
              <div className="landing-actions">
                <Link
                  to="/login?mode=register&intent=create"
                  className="btn btn--primary btn--lg landing-cta"
                  data-testid="landing-create"
                >
                  <span>种一棵我的圣诞树</span>
                  <ArrowRight size={18} aria-hidden="true" />
                </Link>
                <Link
                  to="/login"
                  className="btn btn--ghost btn--lg"
                  data-testid="landing-login-secondary"
                >
                  已有账号，登录
                </Link>
              </div>
              <ul className="landing-trust">
                <li>
                  <Lock size={14} aria-hidden="true" />
                  <span>揭晓之前，谁也读不到祝福</span>
                </li>
                <li>
                  <Gift size={14} aria-hidden="true" />
                  <span>朋友无需登录，也能挂上祝福</span>
                </li>
              </ul>
            </div>

            <div className="landing-hero__art">
              <div className="hero-arch">
                <span className="hero-arch__glow" aria-hidden="true" />
                <span className="hero-arch__twinkle hero-arch__twinkle--a" aria-hidden="true" />
                <span className="hero-arch__twinkle hero-arch__twinkle--b" aria-hidden="true" />
                <span className="hero-arch__twinkle hero-arch__twinkle--c" aria-hidden="true" />
                <span className="hero-arch__twinkle hero-arch__twinkle--d" aria-hidden="true" />
                <div className="hero-stage">
                  <TreeArt className="hero-stage__tree" />
                  <div className="hero-stage__ornaments" aria-hidden="true">
                    {DEMO_ORNAMENTS.map((ornament, index) => (
                      <span
                        key={ornament.id}
                        className="hero-ornament"
                        style={
                          {
                            left: `${ornament.x}%`,
                            top: `${ornament.y}%`,
                            '--rot': `${ornament.rotation}deg`,
                            '--scale': ornament.scale,
                            '--i': index,
                          } as CSSProperties
                        }
                      >
                        <OrnamentArt
                          shape={ornament.shape}
                          color={ornament.color}
                          size={44}
                          eager
                        />
                      </span>
                    ))}
                  </div>
                </div>
                <div className="hero-arch__plaque" aria-hidden="true">
                  <span className="hero-arch__plaque-line" />
                  <span className="hero-arch__plaque-text">A TREE OF WISHES</span>
                  <span className="hero-arch__plaque-line" />
                </div>
              </div>
              <p className="landing-hero__caption">
                <Sparkles size={13} aria-hidden="true" />
                <span>每一颗装饰，都是一句被认真收好的祝福</span>
              </p>
            </div>
          </div>
        </section>

        <section className="landing-ritual" aria-labelledby="ritual-title">
          <div className="container">
            <div className="section-head">
              <p className="eyebrow">
                <StarGlyph size={10} />
                <span>HOW IT WORKS</span>
              </p>
              <h2 id="ritual-title" className="section-title">
                三步，把心意挂上枝头
              </h2>
              <p className="section-sub">
                不需要复杂的设置，也没有喧闹的提醒。只有一棵树、几句真心话，和一个值得等待的时刻。
              </p>
            </div>
            <ol className="ritual-grid">
              {RITUALS.map((ritual) => (
                <li key={ritual.num} className="ritual-card">
                  <span className="ritual-card__num" aria-hidden="true">
                    {ritual.num}
                  </span>
                  <span className="ritual-card__icon" aria-hidden="true">
                    {ritual.icon}
                  </span>
                  <div className="ritual-card__body">
                    <h3 className="ritual-card__title">{ritual.title}</h3>
                    <p className="ritual-card__text">{ritual.body}</p>
                  </div>
                  <span className="ritual-card__ornament" aria-hidden="true">
                    <OrnamentArt shape={ritual.shape} color={ritual.color} size={44} />
                  </span>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="landing-closing" aria-labelledby="closing-quote">
          <div className="container landing-closing__inner">
            <OrnamentRule className="landing-closing__rule" />
            <blockquote className="landing-quote" id="closing-quote">
              <p>
                有些话，不必等到见面才说。
                <br />
                把它挂在树上，等一个刚刚好的时刻，被认真拆开。
              </p>
            </blockquote>
            <Link
              to="/login?mode=register&intent=create"
              className="btn btn--primary btn--lg"
              data-testid="landing-create-bottom"
            >
              <span>种一棵我的圣诞树</span>
              <ArrowRight size={18} aria-hidden="true" />
            </Link>
            <p className="landing-closing__note">无需邮箱和手机号，一分钟就能种好。</p>
            <span className="landing-closing__ornament" aria-hidden="true">
              <OrnamentArt shape="snowflake" color="ivory" size={40} />
            </span>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
