/**
 * Shared helpers. Classic scripts (no ES modules) so the app also runs from file:// in a browser.
 */
(function (global) {
  'use strict';

  const ModelDiff = global.ModelDiff || (global.ModelDiff = {});

  const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

  ModelDiff.escapeHtml = function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);
  };
})(window);
