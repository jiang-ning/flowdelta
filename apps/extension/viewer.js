'use strict';

const encodePath = (value) => value.split('/').map(encodeURIComponent).join('/');

/** Loads another commit of the same file through the service worker (uses the GitHub session). */
async function loadGitHubVersion(initialMeta, version) {
  const ctx = initialMeta.context;
  if (!ctx || !ctx.owner || !ctx.repo || !ctx.path || !/^[0-9a-f]{40}$/.test(version.sha)) {
    throw new Error('This version cannot be loaded.');
  }
  const repoPath = `${encodeURIComponent(ctx.owner)}/${encodeURIComponent(ctx.repo)}`;
  const result = await chrome.runtime.sendMessage({
    type: 'fetch-text',
    url: `https://github.com/${repoPath}/raw/${version.sha}/${encodePath(ctx.path)}`
  });
  if (!result || !result.ok) throw new Error((result && result.error) || 'Request failed.');

  const short = version.sha.slice(0, 7);
  return {
    name: `${ctx.path} @ ${short}`,
    text: result.text,
    meta: {
      title: short,
      link: `https://github.com/${repoPath}/blob/${version.sha}/${encodePath(ctx.path)}`,
      commit: Object.assign({}, version, { scope: 'Selected commit' }),
      fields: [['Path', ctx.path], ['Repository', `${ctx.owner}/${ctx.repo}`]]
    }
  };
}

(async function () {
  // Without a key the viewer acts as a local-file comparer (opened from the toolbar icon).
  const key = location.hash.slice(1);
  const fromGitHub = /^[0-9a-f-]{36}$/.test(key);
  const app = ModelDiff.mountApp(document.getElementById('app'), {
    fileInputs: true, dropZones: !fromGitHub, loadVersion: loadGitHubVersion, logoUrl: 'icons/icon-48.png'
  });
  if (!fromGitHub) return;

  const stored = (await chrome.storage.session.get(key))[key];
  if (!stored) {
    app.setSource('This comparison has expired. Re-open it from the GitHub page.');
    return;
  }
  document.title = `${stored.right.name || stored.left.name} - FlowDelta`;
  app.setSource(stored.source);
  app.setFile('left', stored.left.name, stored.left.text, stored.left.meta);
  app.setFile('right', stored.right.name, stored.right.text, stored.right.meta);
})();
