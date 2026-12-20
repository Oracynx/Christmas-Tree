import type { AppConfig } from './config.js';
import { normalizeClarityProjectId } from '@gift-tree/core';
import { findTreeByShareCode } from './queries.js';
import type { DatabaseSync } from 'node:sqlite';

const DEFAULT_TITLE = 'Christmas Tree · 把祝福留在时间里';
const DEFAULT_DESCRIPTION =
  '种下一棵只属于你的圣诞树，邀请朋友把祝福挂上枝头。等到约定的日子，再一颗一颗，拆开他们的心意。';

export interface PageMeta {
  title: string;
  description: string;
  path: string;
  statusCode?: number;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function resolveOrigin(config: AppConfig, protocol: string, host: string | undefined): string {
  if (config.publicBaseUrl) return config.publicBaseUrl;
  const safeHost = host && /^[a-zA-Z0-9.\-:[\]]+$/.test(host) ? host : 'localhost';
  return `${protocol}://${safeHost}`;
}

export function resolvePageMeta(
  db: DatabaseSync,
  rawPath: string,
  origin: string,
): PageMeta {
  const path = rawPath.split('?')[0] ?? '/';
  if (path === '/login') {
    return { title: '登录 · Christmas Tree', description: '登录或注册，种下属于你的圣诞树。', path: '/login' };
  }
  if (path === '/create') {
    return { title: '种一棵圣诞树 · Christmas Tree', description: DEFAULT_DESCRIPTION, path: '/create' };
  }
  if (path === '/admin') {
    return { title: '管理后台 · Christmas Tree', description: 'Christmas Tree 管理后台。', path: '/admin' };
  }
  if (path === '/' || path === '') {
    return { title: DEFAULT_TITLE, description: DEFAULT_DESCRIPTION, path: '/' };
  }
  const match = /^\/t\/([a-z0-9]{6,16})\/?$/i.exec(path);
  if (match) {
    const code = (match[1] ?? '').toLowerCase();
    const tree = findTreeByShareCode(db, code);
    if (tree && tree.status === 'active') {
      return {
        title: `${tree.title} · Christmas Tree`,
        description: `「${tree.title}」已经种下。来把祝福留在时间里，等到约定的日子再一起拆开。`,
        path: `/t/${tree.share_code}`,
      };
    }
    return { title: '圣诞树 · Christmas Tree', description: DEFAULT_DESCRIPTION, path: `/t/${code}` };
  }
  return { title: '页面找不到 · Christmas Tree', description: DEFAULT_DESCRIPTION, path };
}

export function renderMetaHtml(
  template: string,
  meta: PageMeta,
  origin: string,
  imagePath = '/assets/og-card.png',
  clarityProjectId?: string | null,
): string {
  const title = escapeHtml(meta.title);
  const description = escapeHtml(meta.description);
  const url = escapeHtml(`${origin}${meta.path}`);
  const image = escapeHtml(`${origin}${imagePath}`);
  const clarity = normalizeClarityProjectId(clarityProjectId);
  const tags = [
    `<meta name="description" content="${description}" />`,
    `<meta property="og:site_name" content="Christmas Tree" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:title" content="${title}" />`,
    `<meta property="og:description" content="${description}" />`,
    `<meta property="og:url" content="${url}" />`,
    `<meta property="og:image" content="${image}" />`,
    `<meta property="og:locale" content="zh_CN" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${title}" />`,
    `<meta name="twitter:description" content="${description}" />`,
    `<meta name="twitter:image" content="${image}" />`,
    ...(clarity ? [`<meta name="clarity-project-id" content="${escapeHtml(clarity)}" />`] : []),
  ].join('\n    ');

  let html = template;
  // The static index.html carries default social/meta tags so Vite's dev server and
  // static hosting previews work; production replaces them with per-route values.
  html = html.replace(
    /<meta\b[^>]*(?:name="description"|property="og:[^"]*"|name="twitter:[^"]*")[^>]*>\s*/gi,
    '',
  );
  // Always use function replacers: a user-controlled title may contain `$&`, `$`` or `$'`,
  // which would otherwise be interpreted as special replacement patterns and corrupt the HTML.
  if (/<title>[\s\S]*?<\/title>/i.test(html)) {
    html = html.replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${title}</title>`);
  } else if (/<\/head>/i.test(html)) {
    html = html.replace(/<\/head>/i, () => `  <title>${title}</title>\n  </head>`);
  } else {
    html = `<title>${title}</title>\n${html}`;
  }
  if (/<\/head>/i.test(html)) {
    html = html.replace(/<\/head>/i, () => `    ${tags}\n  </head>`);
  } else {
    html = `${tags}\n${html}`;
  }
  return html;
}
