/*
 * Microsoft Clarity loader (optional; enabled only when the server injects
 * <meta name="clarity-project-id" content="..."> from CLARITY_PROJECT_ID).
 *
 * - Runs only on public pages; /admin is never recorded.
 * - Sensitive UI (identity code, account settings, revealed wishes, collection,
 *   export sheet) is masked via data-clarity-mask="true" so text is not uploaded.
 * - If CLARITY_PROJECT_ID is not configured (meta tag missing/empty) this file
 *   does nothing and no request is made to clarity.ms.
 */
(function () {
  'use strict';
  try {
    if (location.pathname === '/admin' || location.pathname.indexOf('/admin/') === 0) return;
    var meta = document.querySelector('meta[name="clarity-project-id"]');
    var id = meta && (meta.getAttribute('content') || '').trim();
    if (!id || !/^[A-Za-z0-9]{4,64}$/.test(id)) return;
    (function (c, l, a, r, i, t, y) {
      c[a] =
        c[a] ||
        function () {
          (c[a].q = c[a].q || []).push(arguments);
        };
      t = l.createElement(r);
      t.async = 1;
      t.src = 'https://www.clarity.ms/tag/' + i;
      y = l.getElementsByTagName(r)[0];
      y.parentNode.insertBefore(t, y);
    })(window, document, 'clarity', 'script', id);
  } catch (error) {
    // Analytics must never break the page.
  }
})();
