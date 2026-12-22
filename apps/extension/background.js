'use strict';

// Hands off fetched file contents from the GitHub content script to a viewer tab.

const MAX_TEXT_LENGTH = 4 * 1024 * 1024;
const MAX_STORED_DIFFS = 10;

function isValidSide(side) {
  return side && typeof side.name === 'string' && typeof side.text === 'string' && side.text.length <= MAX_TEXT_LENGTH;
}

const str = (value, max = 2000) => (typeof value === 'string' ? value.slice(0, max) : undefined);

/** Keeps only the known, string-valued meta fields (see packages/core/js/file-meta.js). */
function sanitizeCommit(commit) {
  if (!commit || typeof commit !== 'object') return undefined;
  return {
    sha: str(commit.sha, 64), url: str(commit.url),
    author: str(commit.author, 200), email: str(commit.email, 200), date: str(commit.date, 64), message: str(commit.message), scope: str(commit.scope, 100)
  };
}

function sanitizeMeta(meta) {
  if (!meta || typeof meta !== 'object') return null;
  const fields = Array.isArray(meta.fields)
    ? meta.fields.filter((f) => Array.isArray(f) && f.length === 2).slice(0, 20).map(([k, v]) => [String(k).slice(0, 100), String(v).slice(0, 500)])
    : undefined;
  const versions = Array.isArray(meta.versions)
    ? meta.versions.slice(0, 100).map(sanitizeCommit).filter((v) => v && /^[0-9a-f]{40}$/.test(v.sha || ''))
    : undefined;
  const context = meta.context && typeof meta.context === 'object'
    ? {
      owner: str(meta.context.owner, 100), repo: str(meta.context.repo, 100), path: str(meta.context.path,
        1000)
    }
    : undefined;
  return { title: str(meta.title, 500) || '', link: str(meta.link), commit: sanitizeCommit(meta.commit), fields, versions, context };
}

async function pruneStoredDiffs() {
  const all = await chrome.storage.session.get(null);
  const keys = Object.entries(all)
    .sort((a, b) => (a[1].createdAt || 0) - (b[1].createdAt || 0))
    .map(([key]) => key);
  const excess = keys.slice(0, Math.max(0, keys.length - (MAX_STORED_DIFFS - 1)));
  if (excess.length) await chrome.storage.session.remove(excess);
}

/** Fetch proxy for the content script; only github.com URLs are allowed (redirects are followed). */
async function fetchGitHubText(url) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'github.com') {
    throw new Error('Only github.com URLs can be fetched.');
  }
  const response = await fetch(parsed.href, { credentials: 'include' });
  if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status} for ${parsed.pathname}`);
  const text = await response.text();
  if (text.length > MAX_TEXT_LENGTH * 4) throw new Error('Response is too large.');
  return text;
}

async function openDiff(payload, senderTab) {
  if (!payload || !isValidSide(payload.left) || !isValidSide(payload.right)) {
    throw new Error('Invalid diff payload.');
  }

  await pruneStoredDiffs();
  const key = crypto.randomUUID();
  await chrome.storage.session.set({
    [key]: {
      left: { name: payload.left.name, text: payload.left.text, meta: sanitizeMeta(payload.left.meta) },
      right: { name: payload.right.name, text: payload.right.text, meta: sanitizeMeta(payload.right.meta) },
      source: typeof payload.source === 'string' ? payload.source : '',
      createdAt: Date.now()
    }
  });

  const tab = { url: chrome.runtime.getURL(`viewer.html#${key}`) };
  if (senderTab) {
    tab.index = senderTab.index + 1;
    tab.openerTabId = senderTab.id;
  }
  await chrome.tabs.create(tab);
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || !message) return false;

  if (message.type === 'fetch-text') {
    fetchGitHubText(message.url).then(
      (text) => sendResponse({ ok: true, text }),
      (error) => sendResponse({ ok: false, error: error.message })
    );
    return true;
  }

  if (message.type !== 'open-diff') return false;

  openDiff(message.payload, sender.tab).then(
    () => sendResponse({ ok: true }),
    (error) => sendResponse({ ok: false, error: error.message })
  );
  return true; // keep the channel open for the async response
});

chrome.action.onClicked.addListener(() => {
  chrome.tabs.create({ url: chrome.runtime.getURL('viewer.html') });
});
