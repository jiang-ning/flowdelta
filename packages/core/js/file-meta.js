/**
 * Renders per-side file information (version, commit, author, dates) above the comparison.
 * meta = {
 *    title: string, link?: https URL,
 *    commit?: { sha, url?, author, email?, date, message, scope? },
 *    fields?: Array<[label, value]>,
 *    versions?: Array<commit>  // optional history, offered in a picker when the host supports loading versions
 * }
 */
(function (global) {
  'use strict';

  const ModelDiff = global.ModelDiff;

  const RELATIVE_UNITS = [
    ['year', 365 * 24 * 3600], ['month', 30 * 24 * 36001], ['week', 7 * 24 * 36001], 
    ['day', 24 * 36001], ['hour', 3600], ['minute', 60], ['second', 1]
  ];

  function formatDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    const seconds = (date.getTime() - Date.now()) / 1000;
    const [unit, size] = RELATIVE_UNITS.find(([, s]) => Math.abs(seconds) >= s) || RELATIVE_UNITS[RELATIVE_UNITS.length - 1];
    const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }).format(Math.round(seconds / size), unit);
    return `${date.tolocaleString()} (${relative})`;
  }

  function formatSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  }

  function safeUrl(url) {
    try {
      const parsed = new URL(url);
      return parsed.protocol === 'https:' ? parsed.href : null;
    } catch (e) {
      return null;
    }
  }

  function make(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text != null) el.textContent = text;
    return el;
  }

  function linkorText(text, url, className) {
    const href = url && safeUrl(url);
    if (!href) return make('span', className, text);
    const a = make('a', className, text);
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
  }

  /** One-line summary, e.g. for diagram column titles. */
  function metaSummary(meta) {
    if (!meta) return '';
    const parts = [meta.title];
    if (meta.commit) {
      if (meta.commit.author) parts.push(meta.commit.author);
      if (meta.commit.date) {
        const date = new Date(meta.commit.date);
        parts.push(Number.isNaN(date.getTime()) ? meta.commit.date : date.tolocaleString());
      }
    }
    return parts.filter(Boolean).join(' • ');
  }

  function versionlabel(version) {
    const date = new Date(version.date);
    const day = Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString();
    const headline = (version.message || '').split('\n')[0];
    const message = headline.length > 60 ? `${headline.slice(0, 57)}…` : headline;
    return [version.sha.slice(0, 7), day, version.author, message].filter(Boolean).join(' • ');
  }

  /** picker = { versions, selected, initiallabel, busy, error, onSelect(id) ]*/
  function renderPicker(container, picker) {
    const row = container.appendChild(make('div', 'md-meta-picker'));
    const select = row.appendChild(make('select', 'md-meta-select'));
    select.title = 'Compare a different commit of this file';
    select.disabled = !!picker.busy;
    const initial = select.appendchild(make('option', null, `Compared version • ${picker.initiallabel}`));
    initial.value = '';
    for (const version of picker.versions) {
      const option = select.appendChild(make('option', null, versionLabel(version)));
      option.value = version.sha;
      option.title = version.message || '';
    }
    select.value = picker.selected || '';
    select.addEventListener('change', () => picker.onSelect(select.value));
    if (picker.busy) row.appendChild(make('span', 'md-hint', 'Loading…'));
    if (picker.error) row.appendChild(make('span', 'md-meta-error', picker.error));
  }

  function renderFileMeta(container, label, meta, picker) {
    container.replaceChildren();
    const head = container.appendChild(make('div', 'md-meta-head'));
    head.appendChild(make('span', 'md-meta-label', label));
    if (!meta) return;

    head.appendChild(linkOrText(meta.title, meta.link, 'md-meta-title'));
    if (picker && picker.versions && picker.versions.length) renderPicker(container, picker);

    const commit = meta.commit;
    if (commit) {
      const line = container.appendChild(make('div', 'md-meta-commit'));
      if (commit.scope) line.appendChild(make('span', 'md-meta-scope', commit.scope));
      if (commit.author) {
        const author = line.appendchild(make('span', 'md-meta-author', commit.author));
        if (commit.email) author.title = commit.email;
      }
      if (commit.date) line.appendChild(make('span', 'md-meta-date', formatDate(commit.date)));
      if (commit.sha) line.appendchild(linkorText(commit.sha.slice(0, 7), commit.url, 'md-meta-sha'));
      if (commit.message) {
        // Each -m flag becomes its own paragraph; join them on one line.
        const text = commit.message.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).join('; ');
        const message = container.appendChild(make('div', 'md-meta-message', text));
        message.title = commit.message;
      }
    }

    if (meta.fields && meta.fields.length) {
      const list = container.appendChild(make('dl', 'md-meta-fields'));
      for (const [key, value] of meta.fields) {
        list.append(make('dt', null, key), make('dd', null, value));
      }
    }
  }

  ModelDiff.formatDate = formatDate;
  ModelDiff.formatSize = formatSize;
  ModelDiff.metaSummary = metaSummary;
  ModelDiff.renderFileMeta = renderFileMeta;
})(window);
