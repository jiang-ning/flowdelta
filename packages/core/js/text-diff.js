/**
 * Line based side-by-side diff (Myers algorithm) with intra-line highlighting.
 */
(function (global) {
  'use strict';

  const ModelDiff = global.ModelDiff;
  const escapeHtml = ModelDiff.escapeHtml;
  const CONTEXT_LINES = 3;

  /** Returns edit ops [{t:'eq'|'del'|'ins', a?, b?}] transforming a into b. */
  function myers(a, b) {
    const n = a.length;
    const m = b.length;
    const max = n + m;
    const offset = max;
    const v = new Int32Array(2 * max + 2);
    const trace = [];

    outer:
    for (let d = 0; d <= max; d++) {
      trace.push(v.slice(offset - d, offset + d + 1));
      for (let k = -d; k <= d; k += 2) {
        let x = (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]))
          ? v[offset + k + 1]
          : v[offset + k - 1] + 1;
        let y = x - k;
        while (x < n && y < m && a[x] === b[y]) { x++; y++; }
        v[offset + k] = x;
        if (x >= n && y >= m) break outer;
      }
    }

    const ops = [];
    let x = n;
    let y = m;
    for (let d = trace.length - 1; d >= 0; d--) {
      if (d === 0) {
        while (x > 0 && y > 0) { ops.push({ t: 'eq', a: --x, b: --y }); }
        break;
      }
      const vd = trace[d];
      const get = (k) => vd[k + d];
      const k = x - y;
      const prevK = (k === -d || (k !== d && get(k - 1) < get(k + 1))) ? k + 1 : k - 1;
      const prevX = get(prevK);
      const prevY = prevX - prevK;
      while (x > prevX && y > prevY) { ops.push({ t: 'eq', a: --x, b: --y }); }
      if (x === prevX) ops.push({ t: 'ins', b: --y });
      else ops.push({ t: 'del', a: --x });
    }
    return ops.reverse();
  }

  function diffLines(a, b) {
    // Trim common prefix/suffix first; keeps Myers fast for typical small edits.
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) start++;
    let endA = a.length;
    let endB = b.length;
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }

    const ops = [];
    for (let i = 0; i < start; i++) ops.push({ t: 'eq', a: i, b: i });
    for (const op of myers(a.slice(start, endA), b.slice(start, endB))) {
      ops.push({
        t: op.t,
        a: op.a === undefined ? undefined : op.a + start,
        b: op.b === undefined ? undefined : op.b + start
      });
    }
    for (let i = 0; i < a.length - endA; i++) ops.push({ t: 'eq', a: endA + i, b: endB + i });
    return ops;
  }

  /** Builds side-by-side rows; adjacent deletes/inserts are paired as modified lines. */
  function computeRows(leftText, rightText, options) {
    const left = leftText.replace(/\r\n?/g, '\n').split('\n');
    const right = rightText.replace(/\r\n?/g, '\n').split('\n');
    const normalize = options && options.ignoreWhitespace
      ? (line) => line.trim().replace(/\s+/g, ' ')
      : (line) => line;
    const ops = diffLines(left.map(normalize), right.map(normalize));
    const rows = [];
    let dels = [];
    let inss = [];

    const flush = () => {
      const count = Math.max(dels.length, inss.length);
      for (let i = 0; i < count; i++) {
        const a = dels[i];
        const b = inss[i];
        const type = a !== undefined && b !== undefined ? 'mod' : (a !== undefined ? 'del' : 'ins');
        rows.push({ type, a, b });
      }
      dels = [];
      inss = [];
    };

    for (const op of ops) {
      if (op.t === 'del') dels.push(op.a);
      else if (op.t === 'ins') inss.push(op.b);
      else {
        flush();
        rows.push({ type: 'eq', a: op.a, b: op.b });
      }
    }
    flush();

    return { rows, left, right };
  }

  function highlightPair(a, b) {
    let prefix = 0;
    const minLen = Math.min(a.length, b.length);
    while (prefix < minLen && a[prefix] === b[prefix]) prefix++;
    let suffix = 0;
    while (suffix < minLen - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix++;
    const wrap = (s) => escapeHtml(s.slice(0, prefix))
      + '<span class="hl">' + escapeHtml(s.slice(prefix, s.length - suffix)) + '</span>'
      + escapeHtml(s.slice(s.length - suffix));
    return [wrap(a), wrap(b)];
  }

  function rowHtml(row, left, right, foldId) {
    let codeA = row.a !== undefined ? escapeHtml(left[row.a]) : '';
    let codeB = row.b !== undefined ? escapeHtml(right[row.b]) : '';
    if (row.type === 'mod') {
      [codeA, codeB] = highlightPair(left[row.a], right[row.b]);
    }
    const clsA = row.type === 'eq' ? '' : (row.a !== undefined ? 'del' : 'empty');
    const clsB = row.type === 'eq' ? '' : (row.b !== undefined ? 'ins' : 'empty');
    const fold = foldId !== undefined ? ` class="folded" data-fold="${foldId}"` : '';

    return `<tr${fold}>`
      + `<td class="ln">${row.a !== undefined ? row.a + 1 : ''}</td><td class="code ${clsA}">${codeA}</td>`
      + `<td class="ln">${row.b !== undefined ? row.b + 1 : ''}</td><td class="code ${clsB}">${codeB}</td>`
      + '</tr>';
  }

  /** Renders rows as an HTML table string. All file content is HTML-escaped. */
  function renderTable(diff, options) {
    const { rows, left, right } = diff;
    const collapse = options && options.collapse;
    const keep = new Uint8Array(rows.length);
    rows.forEach((row, i) => {
      if (!collapse || row.type !== 'eq') {
        for (let j = Math.max(0, i - CONTEXT_LINES); j <= Math.min(rows.length - 1, i + CONTEXT_LINES); j++)
          keep[j] = 1;
      }
    });

    // Fixed table layout takes widths from the first row, which may be a colspan fold row, so declare them here.
    const digits = String(Math.max(left.length, right.length, 1)).length;
    const html = [`<table class="xml-diff" style="--ln-digits: ${digits}"><colgroup><col class="ln"><col><col class="ln"><col></colgroup><tbody>`];
    let foldId = 0;
    for (let i = 0; i < rows.length;) {
      if (!collapse || keep[i]) {
        html.push(rowHtml(rows[i], left, right));
        i++;
        continue;
      }
      let end = i;
      while (end < rows.length && !keep[end]) end++;
      html.push(`<tr class="fold" data-fold-toggle="${foldId}"><td colspan="4">&#8943; ${end - i} unchanged line(s) &mdash; click to expand</td></tr>`);
      for (; i < end; i++) html.push(rowHtml(rows[i], left, right, foldId));
      foldId++;
    }
    html.push('</tbody></table>');
    return html.join('');
  }

  ModelDiff.computeTextDiff = computeRows;
  ModelDiff.renderTextDiff = renderTable;
})(window);
