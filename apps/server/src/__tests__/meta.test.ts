import { describe, expect, it } from 'vitest';
import { escapeHtml, renderMetaHtml } from '../meta.js';

const TEMPLATE = `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <title>Default title</title>
    <meta
      name="description"
      content="default description"
    />
    <meta property="og:title" content="default og title" />
    <meta property="og:image" content="/assets/og-card.png" />
    <link rel="stylesheet" href="/assets/index-abc12345.css" />
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/assets/index-abc12345.js"></script>
  </body>
</html>`;

function count(html: string, needle: string): number {
  return html.split(needle).length - 1;
}

describe('renderMetaHtml', () => {
  it('strips default meta tags and injects one canonical set', () => {
    const html = renderMetaHtml(
      TEMPLATE,
      { title: '给妈妈的圣诞树', description: '把祝福留在时间里。', path: '/t/abc123456' },
      'https://tree.example.com',
    );
    expect(count(html, '<meta name="description"')).toBe(1);
    expect(count(html, 'property="og:title"')).toBe(1);
    expect(count(html, 'property="og:image"')).toBe(1);
    expect(count(html, 'name="twitter:card"')).toBe(1);
    expect(html).toContain('<title>给妈妈的圣诞树</title>');
    expect(html).toContain('content="https://tree.example.com/t/abc123456"');
    expect(html).toContain('content="https://tree.example.com/assets/og-card.png"');
    expect(html).not.toContain('default description');
  });

  it('does not interpret $-patterns in user-controlled titles', () => {
    const tricky = "$` $& $' $1 $$ </title><script>alert(1)</script>";
    const html = renderMetaHtml(
      TEMPLATE,
      { title: tricky, description: "desc $& $` $'", path: '/t/abc123456' },
      'https://tree.example.com',
    );
    // Only the template's own script tag remains.
    expect(count(html, '<script')).toBe(1);
    expect(count(html, '</head>')).toBe(1);
    expect(count(html, '<title>')).toBe(1);
    expect(count(html, '</title>')).toBe(1);
    expect(html).not.toContain('<script>alert(1)</script>');
    // The escaped title appears in <title>, og:title and twitter:title (never in a tag/attribute context).
    expect(count(html, '&lt;/title&gt;&lt;script&gt;alert(1)&lt;/script&gt;')).toBe(3);
    // The template's app script is untouched.
    expect(html).toContain('<script type="module" src="/assets/index-abc12345.js"></script>');
  });

  it('escapes HTML special characters', () => {
    expect(escapeHtml(`<a href="x">'&"`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&quot;');
    const html = renderMetaHtml(
      TEMPLATE,
      { title: '<img src=x onerror=alert(1)>', description: '"><script>x</script>', path: '/t/abc123456' },
      'https://tree.example.com',
    );
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('"><script>x</script>');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('injects the Clarity project id only when configured and valid', () => {
    const html = renderMetaHtml(
      TEMPLATE,
      { title: '首页', description: 'desc', path: '/' },
      'https://tree.example.com',
      undefined,
      'abc1234567',
    );
    expect(count(html, 'name="clarity-project-id"')).toBe(1);
    expect(html).toContain('<meta name="clarity-project-id" content="abc1234567" />');

    const defaultHtml = renderMetaHtml(
      TEMPLATE,
      { title: '首页', description: 'desc', path: '/' },
      'https://tree.example.com',
    );
    expect(defaultHtml).not.toContain('clarity-project-id');

    // Invalid / injection attempts are ignored rather than emitted.
    for (const bad of ['', 'abc', 'abc123" onload="alert(1)', '<script>', 'x'.repeat(65)]) {
      const badHtml = renderMetaHtml(
        TEMPLATE,
        { title: '首页', description: 'desc', path: '/' },
        'https://tree.example.com',
        undefined,
        bad,
      );
      expect(badHtml).not.toContain('clarity-project-id');
    }
  });

  it('handles a template without a title or head close tag', () => {
    const html = renderMetaHtml(
      '<html><body>hello</body></html>',
      { title: 'Hello', description: 'Desc', path: '/' },
      'https://tree.example.com',
    );
    expect(html).toContain('<title>Hello</title>');
    expect(html).toContain('property="og:title" content="Hello"');
  });
});
