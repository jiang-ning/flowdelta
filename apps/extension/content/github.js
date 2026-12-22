/**
 * GitHub integration: adds a "FlowDelta" button to pull request, commit and compare pages.
 * Only uses same-origin github.com endpoints (.diff/.patch/raw), so private repositories work with
 * the user's existing GitHub session and no token is required.
 */
(function () {
  'use strict';

  const ModelDiff = window.ModelDiff;
  const MODEL_FILE = /\.(bpmn|dmn)$/i;
  const SHA = /^[0-9a-f]{7,40}$/i;

  let currentUrl = null;
  let widget = null;
  let diffCache = null; // { url, files }

  /** Describes the comparison shown on the current page, or null when the page is not supported. */
  function detectPage(pathname) {
    let m = /^\/([^/]+)\/([^/]+)\/pull\/(\d+)\/commits\/([0-9a-f]{7,40})/i.exec(pathname);
    if (m) return commitPage(m[1], m[2], m[4]);

    m = /^\/([^/]+)\/([^/]+)\/commit\/([0-9a-f]{7,40})/i.exec(pathname);
    if (m) return commitPage(m[1], m[2], m[3]);

    m = /^\/([^/]+)\/([^/]+)\/pull\/(\d+)(?:\/|$)/i.exec(pathname);
    if (m) {
      const [, owner, repo, number] = m;
      const pullHtml = memo(() => fetchText(`/${owner}/${repo}/pull/${number}`));
      const info = memo(() => pullInfo(pullHtml));
      return {
        owner, repo,
        label: `${owner}/${repo} • PR #${number}`,
        diffUrl: `/${owner}/${repo}/pull/${number}.diff`,
        headCandidates: () => pullHeadCandidates(owner, repo, number, pullHtml),
        describe: async () => {
          const pr = await info();
          // GitHub resolves HEAD to the default branch, which is the usual PR base when the name is not found.
          const baseRef = pr.baseRef || 'HEAD';
          return {
            source: `${owner}/${repo} • PR #${number}${pr.title ? `: ${pr.title}` : ''}${pr.author ? ` (by ${pr.author})` : ''}`,
            base: { owner, repo, ref: baseRef, label: pr.baseRef || 'default branch', scope: `Latest change on ${pr.baseRef || 'default branch'}` },
            headLabel: pr.headRef || 'PR head'
          };
        }
      };
    }

    m = /^\/([^/]+)\/([^/]+)\/compare\/(.+?)(\.{2,3})([^/].*)$/.exec(pathname);
    if (m) {
      const [, owner, repo, base, dots, head] = m;
      const spec = decodeURIComponent(`${base}${dots}${head}`);
      const headRef = parseCompareHead(owner, repo, decodeURIComponent(head));
      const baseRef = decodeURIComponent(base);
      return {
        owner, repo,
        label: `${owner}/${repo} • compare ${spec}`,
        diffUrl: `/${owner}/${repo}/compare/${base}${dots}${head}.diff`,
        headCandidates: async function* () { yield headRef; },
        describe: async () => ({
          source: `${owner}/${repo} • compare ${spec}`,
          base: { owner, repo, ref: baseRef, label: baseRef, scope: `Latest change on ${baseRef}` },
          headLabel: headRef.ref
        })
      };
    }
    return null;
  }

  function commitPage(owner, repo, sha) {
    return {
      owner, repo,
      label: `${owner}/${repo} • commit ${sha.slice(0, 7)}`,
      diffUrl: `/${owner}/${repo}/commit/${sha}.diff`,
      headCandidates: async function* () { yield { owner, repo, ref: sha }; },
      describe: async () => ({
        source: `${owner}/${repo} • commit ${sha.slice(0, 7)}`,
        // The file history at this commit starts with the commit itself; the entry after it is the base version.
        base: { owner, repo, ref: sha, label: `before ${sha.slice(0, 7)}`, scope: 'Previous change', skipSha: sha },
        headLabel: sha.slice(0, 7)
      })
    };
  }

  function memo(fn) {
    let promise = null;
    return () => {
      if (!promise) promise = fn().catch((e) => { promise = null; throw e; });
      return promise;
    };
  }

  const JSON_STRING = (key) => new RegExp(`"${key}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`);

  function jsonValue(text, key) {
    const m = JSON_STRING(key).exec(text);
    if (!m) return null;
    try {
      return JSON.parse(`"${m[1]}"`);
    } catch (e) {
      return null;
    }
  }

  /** PR title, author and branch names, from the current page or the conversation page. */
  async function pullInfo(pullHtml) {
    const info = { title: null, author: null, baseRef: null, headRef: null };
    const fromTitle = (title) => {
      const m = /^(.+?) by (\S+) · Pull Request #\d+/.exec(title || '');
      if (m) { info.title = info.title || m[1]; info.author = info.author || m[2]; }
    };
    const fromText = (text) => {
      info.baseRef = info.baseRef || jsonValue(text, 'baseRefName');
      info.headRef = info.headRef || jsonValue(text, 'headRefName');
    };

    fromTitle(document.title);
    for (const script of document.querySelectorAll('script[type="application/json"]')) fromText(script.textContent);
    const baseEl = document.querySelector('.base-ref');
    const headEl = document.querySelector('.head-ref');
    if (!info.baseRef && baseEl) info.baseRef = baseEl.textContent.trim();
    if (!info.headRef && headEl) info.headRef = headEl.textContent.trim();

    if (!info.baseRef || !info.headRef || !info.title) {
      try {
        const html = await pullHtml();
        const doc = new DOMParser().parseFromString(html, 'text/html');
        fromTitle(doc.title);
        fromText(html);
        if (!info.baseRef && doc.querySelector('.base-ref')) info.baseRef = doc.querySelector('.base-ref').textContent.trim();
        if (!info.headRef && doc.querySelector('.head-ref')) info.headRef = doc.querySelector('.head-ref').textContent.trim();
      } catch (e) {
        // Branch names are optional extras.
      }
    }
    // Fork PRs show "user:branch"; the branch lives in the fork, so only keep it as a label.
    if (info.baseRef && info.baseRef.includes(':')) info.baseRef = info.baseRef.split(':').pop();
    return info;
  }

  /** Commits that touched path, newest first. */
  async function fileHistory(owner, repo, ref, path) {
    try {
      const commits = await commitsPageHistory(owner, repo, ref, path);
      if (commits.length) return commits;
    } catch (e) {
      // Fall back to the feed.
    }
    return atomHistory(owner, repo, ref, path);
  }

  function findKey(node, key, depth = 0) {
    if (!node || typeof node !== 'object' || depth > 15) return undefined;
    if (!Array.isArray(node) && Object.prototype.hasOwnProperty.call(node, key)) return node[key];
    for (const value of Object.values(node)) {
      const found = findKey(value, key, depth + 1);
      if (found !== undefined) return found;
    }
    return undefined;
  }

  function collectCommitObjects(node, out, depth = 0) {
    if (!node || typeof node !== 'object' || depth > 15) return;
    if (Array.isArray(node)) {
      node.forEach((item) => collectCommitObjects(item, out, depth + 1));
      return;
    }
    if (typeof node.oid === 'string' && /^[0-9a-f]{40}$/.test(node.oid) && (node.authoredDate || node.
      committedDate || node.date)) {
      out.push(node);
      return;
    }
    Object.values(node).forEach((value) => collectCommitObjects(value, out, depth + 1));
  }

  function stripHtml(html) {
    const withBreaks = String(html).replace(/<br\s*\/?>/gi, '\n');
    return new DOMParser().parseFromString(withBreaks, 'text/html').body.textContent.trim();
  }

  /** History from the commits page's embedded React data; a normal page, so private repos work with the session. */
  async function commitsPageHistory(owner, repo, ref, path) {
    const html = await fetchText(`/${owner}/${repo}/commits/${encodePath(ref)}/${encodePath(path)}`);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const found = [];
    for (const script of doc.querySelectorAll('script[type="application/json"]')) {
      let data;
      try {
        data = JSON.parse(script.textContent);
      } catch (e) {
        continue;
      }
      collectCommitObjects(findKey(data, 'commitGroups') || data, found);
    }

    const seen = new Set();
    return found.filter((c) => !seen.has(c.oid) && seen.add(c.oid)).map((c) => {
      const author = (c.authors && c.authors[0]) || c.author || {};
      const headline = c.shortMessage || c.messageHeadline || c.message
        || (c.shortMessageHtmlLink && stripHtml(c.shortMessageHtmlLink)) || '';
      const body = c.messageBody || c.body || (c.bodyMessageHtml && stripHtml(c.bodyMessageHtml)) || '';
      const message = String(headline).includes('\n') ? String(headline) : [headline, body].filter(Boolean).join('\n\n');
      return {
        sha: c.oid,
        url: `https://github.com/${owner}/${repo}/commit/${c.oid}`,
        author: author.displayName || author.login || author.name || '',
        email: author.email,
        date: c.authoredDate || c.committedDate || c.date,
        message: message.trim()
      };
    });
  };

  async function atomHistory(owner, repo, ref, path) {
    const xml = await fetchText(`/${owner}/${repo}/commits/${encodePath(ref)}/${encodePath(path)}.atom`);
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    return [...doc.getElementsByTagName('entry')].map((entry) => {
      const text = (tag) => {
        const el = entry.getElementsByTagName(tag)[0];
        return el ? el.textContent.trim() : '';
      };
      const link = entry.getElementsByTagName('link')[0];
      // <content> holds the full message as escaped HTML (<pre>…</pre>); <title> is only the headline.
      const content = text('content');
      const fullMessage = content ? stripHtml(content) : '';
      return {
        sha: (/Commit\/([0-9a-f]{40})/.exec(text('id')) || [])[1],
        url: link ? link.getAttribute('href') : undefined,
        author: text('name'),
        date: text('updated'),
        message: fullMessage || text('title').replace(/\s+/g, ' ')
      };
    }).filter((commit) => commit.sha);
  }

  /** Tip commit of `ref`, read from the commit's .patch header (fallback when the feed is unavailable). */
  async function tipCommit(owner, repo, ref) {
    const patch = await fetchText(`/${owner}/${repo}/commit/${encodePath(ref)}.patch`);
    const header = patch.slice(0, patch.indexOf('\n---\n') > 0 ? patch.indexOf('\n---\n') : 4000);
    const sha = (/^From ([0-9a-f]{40}) /m.exec(header) || [])[1];
    const from = /^From: (.*?)(?: <([^>]+)>)?$/m.exec(header);
    const date = (/^Date: (.*)$/m.exec(header) || [])[1];
    const subject = /^Subject: (?:\[PATCH[^\]]*\] )?((?:.*)(?:\n .*)*)/m.exec(header);
    if (!sha) return null;
    const body = subject ? header.slice(subject.index + subject[0].length).trim() : '';
    return {
      sha,
      url: `https://github.com/${owner}/${repo}/commit/${sha}`,
      author: from ? from[1].replace(/^"|"$/g, '') : '',
      email: from && from[2],
      date: date ? new Date(date).toISOString() : '',
      message: [subject ? subject[1].replace(/\n /g, ' ') : '', body].filter(Boolean).join('\n\n')
    };
  }

  function encodePath(value) {
    return value.split('/').map(encodeURIComponent).join('/');
  }

  /** Latest commit for the side plus the file's history (offered as selectable versions in the viewer). */
  async function sideHistory(side, path) {
    let history = [];
    try {
      history = await fileHistory(side.owner, side.repo, side.ref, path);
    } catch (e) {
      // History is optional; fall back below.
    }
    const skip = side.skipSha ? history.findIndex((c) => c.sha.startsWith(side.skipSha)) : -1;
    const versions = history.slice(skip + 1);
    if (versions.length) {
      return { commit: Object.assign({}, versions[0], { scope: side.scope || 'Last change' }), versions };
    }
    if (side.skipSha) return { commit: null, versions };
    try {
      const commit = await tipCommit(side.owner, side.repo, side.ref);
      return { commit: commit && Object.assign(commit, { scope: 'Branch head commit' }), versions };
    } catch (e) {
      return { commit: null, versions };
    }
  }

  function countChanges(file) {
    let added = 0;
    let removed = 0;
    for (const hunk of file.hunks) {
      for (const line of hunk.lines) {
        if (line[0] === '+') added++;
        else if (line[0] === '-') removed++;
      }
    }
    return `+${added} -${removed} lines`;
  }

  async function sideMeta(side, path, label, extraFields) {
    if (!path) return { title: label, fields: extraFields };
    const { commit, versions } = side ? await sideHistory(side, path) : { commit: null, versions: [] };
    // For "previous change" sides the commit itself is the version; without it the ref would point past the file.
    const ref = side && (side.skipSha ? commit && commit.sha : side.ref);
    return {
      title: label,
      link: ref ? `https://github.com/${side.owner}/${side.repo}/blob/${encodePath(ref)}/${encodePath(path)}` : undefined,
      commit: commit || undefined,
      versions: versions.slice(0, 50),
      context: side ? { owner: side.owner, repo: side.repo, path } : undefined,
      fields: [['Path', path], ...(side ? [['Repository', `${side.owner}/${side.repo}`]] : []), ...extraFields]
    };
  }

  /** Compare heads may point to a fork: "user:branch" or "user:repo:branch". */
  function parseCompareHead(owner, repo, head) {
    const parts = head.split(':');
    if (parts.length === 3) return { owner: parts[0], repo: parts[1], ref: parts[2] };
    if (parts.length === 2) return { owner: parts[0], repo, ref: parts[1] };
    return { owner, repo, ref: head };
  }

  function fetchViaBackground(url) {
    return chrome.runtime.sendMessage({ type: 'fetch-text', url }).then((result) => {
      if (!result || !result.ok) throw new Error((result && result.error) || `Could not load ${url}`);
      return result.text;
    });
  }

  async function fetchText(path) {
    const url = new URL(path, location.origin).href;
    // .diff/.patch redirect to patch-diff.githubusercontent.com, which sends no CORS headers;
    // the service worker's host permission bypasses CORS.
    if (/\.(diff|patch)$/.test(new URL(url).pathname)) return fetchViaBackground(url);

    let response;
    try {
      response = await fetch(url, { credentials: 'same-origin' });
    } catch (e) {
      return fetchViaBackground(url);
    }
    if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status} for ${url}`);
    return response.text();
  }

  const HEAD_SHA_IN_JSON = /"(?:headRefOid|headOid|headSha|head_sha|endOid)"\s*:\s*"([0-9a-f]{40})"/g;
  const HEAD_SHA_IN_INPUT = /name="(?:expected_head_oid|comparison_end_oid|head_sha)"[^>]*?value="([0-9a-f]{40})"/g;

  function shasInCurrentPage() {
    const shas = [];
    for (const script of document.querySelectorAll('script[type="application/json"]')) {
      for (const m of script.textContent.matchAll(HEAD_SHA_IN_JSON)) shas.push(m[1]);
    }

    for (const input of document.querySelectorAll('input[name="expected_head_oid"], input[name="comparison_end_oid"], input[name="head_sha"]')) {
      if (SHA.test(input.value)) shas.push(input.value);
    }
    return shas;
  }

  /**
   * Possible PR head refs, cheapest first. Each one is validated against the diff by the caller,
   * so a stale or wrong guess is skipped. Fork commits are reachable through the base repository.
   */
  async function* pullHeadCandidates(owner, repo, number, pullHtml) {
    const seen = new Set();
    const fresh = (ref) => !seen.has(ref) && seen.add(ref);

    for (const sha of shasInCurrentPage()) if (fresh(sha)) yield { owner, repo, ref: sha };

    yield { owner, repo, ref: `refs/pull/${number}/head` };

    // The conversation page embeds the head oid (e.g. in the merge form) even when the files view does not.
    try {
      const html = await pullHtml();
      for (const m of html.matchAll(HEAD_SHA_IN_JSON)) if (fresh(m[1])) yield { owner, repo, ref: m[1] };
      for (const m of html.matchAll(HEAD_SHA_IN_INPUT)) if (fresh(m[1])) yield { owner, repo, ref: m[1] };
    } catch (e) {
      // Try the next strategy.
    }

    try {
      const api = await fetch(`https://api.github.com/repos/${owner}/${repo}/pulls/${number}`);
      const pull = api.ok ? await api.json() : null;
      if (pull && pull.head && SHA.test(pull.head.sha) && fresh(pull.head.sha)) yield { owner, repo, ref: pull.head.sha };
    } catch (e) {
      // Private repositories are not readable anonymously.
    }

    // Last resort: can be slow or fail (HTTP 503) on large pull requests.
    const patch = await fetchText(`/${owner}/${repo}/pull/${number}.patch`);
    const shas = [...patch.matchAll(/^From ([0-9a-f]{40}) /gm)];
    if (shas.length && fresh(shas[shas.length - 1][1])) yield { owner, repo, ref: shas[shas.length - 1][1] };
  }

  function rawUrl(head, path) {
    return `/${encodeURIComponent(head.owner)}/${encodeURIComponent(head.repo)}/raw/${encodePath(head.ref)}/${encodePath(path)}`;
  }

  async function loadModelFiles(page) {
    if (diffCache && diffCache.url === page.diffUrl) return diffCache.files;
    const files = ModelDiff.parseUnifiedDiff(await fetchText(page.diffUrl))
      .filter((file) => !file.binary && MODEL_FILE.test(file.newPath || file.oldPath || ''));
    diffCache = { url: page.diffUrl, files };
    return files;
  }

  /** Finds the head version whose content matches the diff, and rebuilds the base version from it. */
  async function loadBothVersions(page, file) {
    const errors = [];
    const candidates = page.headCandidates();
    while (true) {
      let next;
      try {
        next = await candidates.next();
      } catch (e) {
        errors.push(e.message);
        break;
      }
      if (next.done) break;

      const head = next.value;
      try {
        const newText = file.newPath ? await fetchText(rawUrl(head, file.newPath)) : '';
        // Also validates the guess: throws when the content does not match the diff.
        const oldText = ModelDiff.reverseApplyPatch(newText, file);
        return { head, newText, oldText };
      } catch (e) {
        errors.push(`${head.ref}: ${e.message}`);
      }
    }
    throw new Error(`Could not load a version of the file that matches the diff. Reload the page and try again. (${errors.join(' | ')})`);
  }

  async function openComparison(page, file, onProgress) {
    const progress = onProgress || (() => { });
    progress('Loading file versions...');
    const [{ head, newText, oldText }, description] = await Promise.all([
      loadBothVersions(page, file),
      page.describe().catch(() => ({ source: page.label, base: null, headLabel: null }))
    ]);

    const shortRef = SHA.test(head.ref) ? head.ref.slice(0, 7) : head.ref.replace(/^refs\/pull\/(\d+)\/head$/, 'PR #$1 head');
    const headLabel = description.headLabel && description.headLabel !== shortRef
      ? `${description.headLabel} @ ${shortRef}` : shortRef;
    const headSide = Object.assign({}, head, { scope: 'Last change' });

    progress('Loading commit history...');
    const [leftMeta, rightMeta] = await Promise.all([
      file.oldPath
        ? sideMeta(description.base, file.oldPath, description.base ? description.base.label : 'base', [])
        : { title: '(file did not exist)' },
      file.newPath
        ? sideMeta(headSide, file.newPath, headLabel, [['Changes', countChanges(file)]])
        : { title: '(file deleted)', fields: [['Changes', countChanges(file)]] }
    ]);

    progress('Opening viewer...');
    const response = await chrome.runtime.sendMessage({
      type: 'open-diff',
      payload: {
        source: `${description.source || page.label} • ${file.newPath || file.oldPath}`,
        left: { name: file.oldPath ? `${file.oldPath} (base)` : '(file added)', text: oldText, meta: leftMeta },
        right: {
          name: file.newPath ? `${file.newPath} @ ${shortRef}` : '(file deleted)', text: newText,
          meta: rightMeta
        }
      }
    });
    if (!response || !response.ok) throw new Error((response && response.error) || 'Could not open the viewer.');
  }

  // --- UI (built with DOM APIs; file names are only ever set via textContent) ---

  function createWidget(page) {
    const container = document.createElement('div');
    container.className = 'cmd-gh-widget';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'cmd-gh-button';
    button.textContent = 'FlowDelta';
    button.title = 'Compare BPMN & DMN files in this change';
    const panel = document.createElement('div');
    panel.className = 'cmd-gh-panel';
    panel.hidden = true;

    const spinner = () => {
      const el = document.createElement('span');
      el.className = 'cmd-gh-spinner';
      el.setAttribute('aria-hidden', 'true');
      return el;
    };

    const setStatus = (text, isError) => {
      panel.replaceChildren();
      const p = document.createElement('p');
      p.className = isError ? 'cmd-gh-status cmd-gh-error' : 'cmd-gh-status';
      if (!isError) p.appendChild(spinner());
      p.appendChild(document.createTextNode(text));
      panel.appendChild(p);
    };

    const renderFiles = (files) => {
      panel.replaceChildren();
      const title = document.createElement('p');
      title.className = 'cmd-gh-title';
      title.textContent = `${files.length} BPMN/DMN file(s) changed`;
      panel.appendChild(title);
      const progressLine = document.createElement('p');
      progressLine.className = 'cmd-gh-status';
      progressLine.setAttribute('role', 'status');
      progressLine.hidden = true;
      const items = [];

      for (const file of files) {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'cmd-gh-file';
        const status = document.createElement('span');
        status.className = `cmd-gh-tag cmd-gh-${file.status}`;
        status.textContent = file.status;
        const name = document.createElement('span');
        name.textContent = file.status === 'renamed' ? `${file.oldPath} → ${file.newPath}` : (file.newPath || file.oldPath);
        item.append(status, name);
        item.addEventListener('click', async () => {
          panel.querySelectorAll('.cmd-gh-error').forEach((el) => el.remove());
          items.forEach((other) => { other.disabled = true; });
          item.classList.add('cmd-gh-loading');
          item.prepend(spinner());
          button.classList.add('cmd-gh-busy');
          const showProgress = (text) => {
            progressLine.replaceChildren(spinner(), document.createTextNode(text));
            progressLine.hidden = false;
          };
          try {
            await openComparison(page, file, showProgress);
            panel.hidden = true;
          } catch (e) {
            const error = document.createElement('p');
            error.className = 'cmd-gh-status cmd-gh-error';
            error.textContent = e.message;
            panel.appendChild(error);
          } finally {
            progressLine.hidden = true;
            item.classList.remove('cmd-gh-loading');
            item.querySelectorAll('.cmd-gh-spinner').forEach((el) => el.remove());
            button.classList.remove('cmd-gh-busy');
            items.forEach((other) => { other.disabled = false; });
          }
        });
        items.push(item);
        panel.appendChild(item);
      }
      panel.appendChild(progressLine);
    };

    button.addEventListener('click', async () => {
      panel.hidden = !panel.hidden;
      if (panel.hidden) return;
      setStatus('Looking for BPMN/DMN files...');
      try {
        const files = await loadModelFiles(page);
        if (files.length) renderFiles(files);
        else setStatus('No BPMN or DMN files changed here.');
      } catch (e) {
        setStatus(e.message, true);
      }
    });
    container.append(panel, button);
    return container;
  }

  // GitHub navigates without full page loads, so watch the URL.
  function onLocationChange() {
    if (location.href === currentUrl) return;
    currentUrl = location.href;
    const page = detectPage(location.pathname);
    if (widget) {
      widget.remove();
      widget = null;
    }
    if (page) {
      widget = createWidget(page);
      document.body.appendChild(widget);
    }
  }

  onLocationChange();
  setInterval(onLocationChange, 1000);
})();
