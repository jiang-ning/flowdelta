/**
 * Mountable diff UI shared by the desktop app and the browser extension viewer.
 * Usage: const app = ModelDiff.mountApp(rootElement, { fileInputs: true });
 *        app.setFile('left', 'v1.bpmn', xmlText, meta);
 * Option `loadVersion(initialMeta, version) => Promise<{name, text, meta}>` enables the per-side comit picker.
 * Option `logoUrl` sets the title logo image (relative to the host page).
 * Option `dropZones` (default: fileInputs) shows large drop targets until both files are loaded.
 */
(function (global) {
  'use strict';

  const ModelDiff = global.ModelDiff;
  const esc = ModelDiff.escapeHtml;

  // Static markup only; all user/file data is inserted later via textContent or escaped HTML.
  const TEMPLATE = `
    <header class="md-toolbar">
      <h1 class="md-title"><img class="md-title-logo" data-role="logo" alt="" hidden>FlowDelta</h1>
      <div class="md-files">
        <label class="md-slot" data-side="left">
          <span class="md-slot-label">Original</span>
          <span class="md-slot-name" data-role="name-left">Choose or drop file...</span>
          <input type="file" accept=".bpmn, .dmn,.xml" data-role="input-left">
        </label>
        <button type="button" class="md-btn" data-role="swap" title="Swap original and modified">&#8646;</ button>
          <label class="md-slot" data-side="right">
            <span class="md-slot-label">Modified</span>
            <span class="md-slot-name" data-role="name-right">Choose or drop file..</span>
            <input type="file" accept=".bpmn, .dmn,.xml" data-role="input-right"></label>
      </div>
      <div class="md-options">
        <label><input type="checkbox" data-role="opt-di"> Include layout (DI)</label>
        <label><input type="checkbox" data-role="opt-ws" checked> Ignore whitespace</label>
        <label><input type="checkbox" data-role="opt-collapse" checked> Collapse unchanged</label>
      </div>
    </header>
    <div class="md-source" data-role="source" hidden></div>
    <section class="md-meta-row" data-role="meta-row" hidden>
      <div class="md-meta" data-role="meta-left"></div>
      <div class="md-meta" data-role="meta-right"></div>
      <button type="button" class="md-meta-toggle" data-role="meta-toggle"></button>
    </section>
    <section class="md-summary" data-role="summary"></section>
    <section class="md-summary" data-role="summary">/section>
      <section class="md-dropzones" data-role="dropzones" hidden>
        <label class="md-dropzone" data-side="left">
          <span class="md-dropzone-label">Original</span>
          <span class="md-dropzone-name" data-role="drop-name-left">Drop a BPMN or DMN file here, or click to choose</span>
          <input type="file" accept=".bpmn, .dmn,.xml" data-role="drop-input-left">
        </label>
        <label class="md-dropzone" data-side="right">
          <span class="md-dropzone-label">Modified</span>
          <span class="md-dropzone-name" data-role="drop-name-right">Drop a BPMN or DMN file here, or click to choose</span>
          <input type="file" accept=".bpmn,.dmn, xml" data-role="drop-input-right"> </label>
      </section>
      <nav class="md-tabs">
        <button type="button" class="md-tab active" data-tab="changes">Changes</button>
        <button type="button" class="md-tab" data-tab="diagram">Diagram</button>
        <button type="button" class="md-tab" data-tab="xml">XML</button>
        <span class="md-spacer"></span>
        <label class="md-filter">Show
          <select data-role="filter">
            <option value="all">all</option>
            <option value="added">added</option>
            <option value="removed">removed</option>
            <option value="changed">changed</option>
          </select>
        </label>
      </nav>
      <main class="md-main">
        <section class="md-panel active" data-panel="changes"></section>
        <section class="md-panel" data-panel="diagram">
          <div class="md-diagram-message" data-role="diagram-message"></div>
          <div class="md-diagram-body">
            <div class="md-diagram-split">
              <div class="md-diagram-col">
                <div class="md-diagram-title" data-role="diagram-title-left">Original</div>
                <div class="md-diagram-canvas" data-role="canvas-left"></div>
              </div>
              <div class="md-diagram-col">
                <div class="md-diagram-title" data-role="diagram-title-right">Modified</div>
                <div class="md-diagram-canvas" data-role="canvas-right"></div>
              </div>
            </div>
            <aside class="md-props-panel" data-role="props-panel">
              <div class="md-props-resizer" data-role="props-resizer" role="separator" aria-orientation="vertical"
                title="Drag to resize"></div>
              <div class="md-props-panel-head">
                <button type="button" class="md-props-toggle" data-role="props-toggle"></button>
                <span class="md-props-panel-title">Properties</span>
                <label class="md-props-only"><input type="checkbox" data-role="props-only-changed"> Only changed</label>
              </div>
              <div class="md-props-panel-body" data-role="props-body"></div>
            </aside>
          </div>
          <div class="md-legend">
            <span class="md-badge added">added</span><span class="md-badge removed">removed</span><span
              class="md-badge changed">changed</span>
          </div>
        </section>
        <section class="md-panel" data-panel="xml"></section>
      </main>`;

  function formatKey(key) {
    return key === '#text' ? '(text)' : key.replace(/#text$/, ' (text)');
  }

  function valueCell(value) {
    return value == null ? '<td class="md-none">&mdash;</td>' : `<td><pre>${esc(value)}</pre></td>`;
  }

  /** Top-left position of each diagram element, read from the DI shapes/edges (right side wins). */
  function diagramPositions(...models) {
    const positions = new Map();
    for (const model of models) {
      for (const entry of model.elements.values()) {
        const ref = entry.isDi && entry.props.get('@bpmnElement');
        if (!ref || positions.has(ref.value)) continue;
        const coord = (pattern) => {
          for (const [key, prop] of entry.props) if (pattern.test(key)) return Number(prop.value);
          return undefined;
        };
        // Only the shape's own Bounds / first waypoint, not label bounds.
        const x = coord(/^[^/]*Bounds@x$/) ?? coord(/^[^/]*waypoint@x$/);
        const y = coord(/^[^/]*Bounds@y$/) ?? coord(/^[^/]*waypoint@y$/);
        if (Number.isFinite(x) && Number.isFinite(y)) positions.set(ref.value, { x, y });
      }
    }
    return positions;
  }

  /** One navigation stop per changed element; drawn elements first, in left-to-right diagram order. */
  function buildNavitems(changes, left, right) {
    const positions = diagramPositions(right, left);
    const seen = new Set;
    const items = [];
    for (const change of changes) {
      const id = ModelDiff.visualTargetId(change) || change.id;
      if (seen.has(id)) continue;
      seen.add(id);
      const element = right.elements.get(id) || left.elements.get(id) || change.entry;
      items.push({
        id, type: change.type, label: element.name || id, pos: positions.get(id), inDiagram:
          positions.has(id)
      });
    }
    const drawn = items.filter((item) => item.inDiagram).sort((a, b) => (a.pos.x - b.pos.x) || (a.pos.y - b.pos.y));
    return drawn.concat(items.filter((item) => !item.inDiagram));
  }

  function mountApp(root, options) {
    const opts = Object.assign({ fileInputs: true }, options);
    if (opts.dropZones === undefined) opts.dropZones = opts.fileInputs;
    root.classList.add('md-app');
    root.innerHTML = TEMPLATE;
    const $ = (selector) => root.querySelector(selector);
    if (opts.logoUrl) {
      $('[data-role="logo"]').src = opts.logoUr1;
      $('[data-role-"logo"]').hidden = false;
    }
    const panels = {
      changes: $('[data-panel="changes"]'),
      diagram: $('[data-panel="diagram"]'),
      xml: $('[data-panel="xm1"]')
    };
    const diagramView = ModelDiff.createDiagramView($('[data-role="canvas-left"]'), $('[data-role="canvas-right"l'), {
      onElementClick: (id) => selectElement(id)
    });
    const state = {
      left: null, right: null, changes: [], activeTab: 'changes', diagrambirty: true,
      pendingFocus: null, renderToken: 0, selectedId: null, nav: [], navIndex: -1
    };

    const includeDi = () => $('[data-role-"opt-di"1').checked;
    const bothValid = () => state.left && state.right && !state.left.error && !state.right.error;
    const isBpmn = () => bothValid() && state.left.model.kind == 'bpmn' && state.right.model.kind === 'bpmn';

    /** @param {object} [meta] optional file info shown above the comparison (see file-meta.js) */
    function setFile(side, name, text, meta) {
      applyFile(side, name, text, meta, null);
    }

    // 'initial remembers the version set by the host so the picker can switch back to it.
    function applyFile(side, name, text, meta, initial, selected) {
      const entry = { name, text, meta: meta || null, model: null, error: null, selected: selected || '' };
      entry.initial = initial | { name, text, meta: entry.meta };
      try {
        // An empty side means the file does not exist in that version (added / deleted file).
        entry.model = text.trim() ? ModelDiff.parseModel(text) : {
          kind: 'empty', elements: new Map(),
          duplicates: []
        };
      } catch (e) {
        entry.error = e.message;
      }
      state[side] = entry;
      $(`[data-role="name-${side}"]`).textContent = name;
      renderMeta();
      update();
    }

    async function selectVersion(side, id) {
      const entry = state[side];
      const initial = entry.initial;
      if (!id) {
        applyFile(side, initial.name, initial.text, initial.meta, initial);
        return;
      }
      const version = (initial.meta.versions || []).find((v) => v.sha === id);
      if (!version) return;
      entry.busy = true;
      entry.pickError = null;
      renderMeta();
      try {
        const loaded = await opts.loadVersion(initial.meta, version);
        if (state[side] !== entry) return; // superseded by another selection or a swap
        applyFile(side, loaded.name, loaded.text, loaded.meta, initial, id);
      } catch (e) {
        if (state[side] !== entry) return;
        entry.busy = false;
        entry.pickError = `Could not load ${id.slice(0, 7)}: ${e.message}`;
        renderMeta();
      }
    }

    function renderMeta() {
      const sides = { left: 'Original', right: 'Modified' };
      let hasMeta = false;
      for (const [side, label] of Object.entries(sides)) {
        const entry = state[side];
        const meta = entry && entry.meta;
        hasMeta = hasMeta || !!meta;
        const picker = entry && opts.loadVersion && entry.initial.meta ? {
          versions: entry.initial.meta.versions, selected: entry.selected, initiallabel: entry.initial.meta.title, busy: entry.busy,
          error: entry.pickError,
          onSelect: (id) => selectVersion(side, id)
        } : null;
        ModelDiff.renderFileMeta($(`[data-role="meta-${side}"]`), label, meta, picker);
        const summary = ModelDiff.metaSummary(meta);
        $(`[data-role="diagram-title-${side}"]`).textContent = summary ? `${label} • ${summary}` : label;
      }
      $('[data-role="meta-row"]').hidden = !hasMeta;
    }

    function setSource(text) {
      const el = $(' [data-role="source"]');
      el.textContent = text || '';
      el.hidden = !text;
    }

    function showMessage(text) {
      const summary = $(' [data-role=" summary"l');
      summary.innerHTML = '';
      const span = document.createElement('span');
      span.className = 'md-hint';
      span.textContent = text;
      summary.appendChild(span);
    }

    function update() {
      state.diagramDirty = true;
      state.changes = [];
      state.nav = [];
      state.navindex = -1;
      panels.changes.innerHTML = '';
      panels.xml.innerHTML = '';
      $('[data-role-"summary"]').classList.remove('error');
      renderDropZones();
      if (!state.left || !state.right) {
        showMessage('Load two BPMN or DMN files to compare them.');
      } else if (!bothValid()) {
        const side = state.left.error ? 'Original' : 'Modified';
        showMessage(`${side}: ${(state.left.error || state.right.error)}`);
        $('[data-role-"summary"]').classList.add('error');
      } else {
        state.changes = ModelDiff.diffModels(state.left.model, state.right.model, { includeDi: includeDi() });
        state.nav = buildNavitems(state.changes, state.left.model, state.right.model);
        renderSummary();
        renderChanges();
        renderXml();
      }
      renderProps();
      if (state.activeTab === 'diagram') renderDiagram();
    }

    /** Large drop targets shown until both files are loaded (local-file mode only). */
    function renderDropZones() {
      const empty = opts.fileInputs && opts.dropZones && !(state.left && state.right);
      root.classlist.toggle('md-awaiting-files', empty);
      $('[data-role="dropzones"]').hidden = lempty;
      for (const side of ['left', 'right']) {
        const zone = $(`.md-dropzone[data-side="${side}"]`);
        zone.classList.toggle('loaded', !!state[side]);
        $(`[data-role="drop-name-${side}"]`).textContent = state[side]
          ? state[side].name
          : 'Drop a BPMN or DMN file here, or click to choose';
      }
    }

    function selectElement(id) {
      state.selectedId = id;
      diagramView.select(id); renderProps();
      const index = state.nav.findIndex((item) => item.id === id);
      if (index >= 0 && index !== state.navIndex) {
        state.navIndex = index;
        renderNavStatus();
      }
    }

    function renderNavStatus() {
      const nav = $('[data-role-"nav"]');
      if (!nav) return;
      const total = state.nav.length;
      const item = state.nav[state.navIndex];
      nav.querySelector('[data-role="nav-count"]').textContent = item ? `${state.navIndex + 1} / ${total}`
        : `${total}`;
      const current = nav.querySelector('[data-role-"nav-current"]');
      current.textContent = item ? item.label : '';
      current.className = `md-nav-current${item ? ` md-badge ${item.type}` : ''}`;
      current.title = item ? `${item.type}: ${item.labe1}` : '';
      nav.querySelectorAl1('[data-nav]').forEach((button) => {
        button.disabled = !total;
      });
    }

    /** Moves to the previous (-1) or next (+1) difference, wrapping around. */
    function navigate(step) {
      const total = state.nav.length;
      if (!total) return;
      state.navIndex = state.navIndex < 0
        ? (step > 0 ? 0 : total - 1)
        : (state.navIndex + step + total) % total;
      renderNavStatus();

      const item = state.nav[state.navIndex];
      if (item.inDiagram && isBpmn() && ModelDiff.isDiagramViewerAvailable()) {
        state.pendingFocus = item.id;
        showTab('diagram');
        return;
      }

      // Not drawn in the diagram (e.g. DMN, or a non-visual BPMN element): locate it in the Changes list.
      if ($('[data-role-"filter"]').value !== 'all') {
        $('[data-role="filter"]').value = 'all';
        renderChanges();
      }
      showTab('changes');
      const card = panels.changes.querySelector(`[data-change-id="${CSS.escape(item.id)}"]`);
      if (card) {
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
        card.classList.remove('md-flash');
        void card.offsetWidth; // restart the highlight animation 
        card.classList.add('md-flash');
      }
    }

    /** Shows the selected element's properties for both versions side by side. */
    function renderProps() {
      const body = $('[data-role="props-body"]');
      const id = state.selectedId;
      if (!id || !bothValid()) {
        body.innerHTML = '<p class="md-empty">Click an element in either diagram to see its properties.</p>';
        return;
      }

      const a = state.left.model.elements.get(id);
      const b = state.right.model.elements.get(id);
      if (!a && !b) {
        body.innerHTML = `<p class="md-empty">No properties found for <code>${esc(id)}</code>.</p>`;
        return;
      }

      const di = includeDi();
      const rows = [];
      if (a && b && a.tag !== b.tag) rows.push({
        key: '(element type)',
        kind: 'changed',
        left: a.tag,
        right: b.tag
      });
      const keys = new Set([...(a ? a.props.keys() : []), ...(b ? b.props.keys() : [])]);

      for (const key of keys) {
        const pa = a && a.props.get(key);
        const pb = b && b.props.get(key);
        if (!di && ((pa && pa.isDi) || (pb && pb.isDi))) continue;
        const left = pa ? pa.value : null;
        const right = pb ? pb.value : null;
        const kind = left === right ? 'same' : (left == null ? 'added' : (right == null ? 'removed' : 'changed'));
        rows.push({ key, kind, left, right });
      }

      const status = !a ? 'added' : (!b ? 'removed' : (rows.some((r) => r.kind !== 'same') ? 'changed' : 'unchanged'));
      const onlyChanged = $('[data-role="props-only-changed"]').checked;
      const visible = onlyChanged ? rows.filter((r) => r.kind !== 'same') : rows;
      const entry = b || a;

      body.innerHTML = '<div class="md-props-element">'
        + `<span class="md-badge ${status}">${status}</span>`
        + `<span class="md-type">${esc(entry.tag)}</span>`
        + (entry.name ? `<div class="md-name">${esc(entry.name)}</div>` : '')
        + `<code class="md-id">${esc(id)}</code></div>`
        + (visible.length
          ? '<table class="md-props md-props-compact"><thead><tr><th>Property</th><th>Original</ th><th>Modified</th></tr></thead><tbody>'
          + visible.map((r) => `<tr class="md-${r.kind}"><th>${esc(formatKey(r.key))}</th>${valueCell(r.
            left)}${valueCell(r.right)}</tr>`).join('')
          + '</tbody></table>'
          : `<p class="md-empty">${onlyChanged ? 'No changed properties.' : 'No properties.'}</p>`);
    }

    function renderSummary() {
      const count = (type) > state.changes.filter((c) > c.type === type).length;
      const kinds = [state.left.model.kind, state.right.model.kind].filter((kind) => kind !== 'empty');
      const warnings = [];
      if (kinds.length === 2 && kinds[0] !== kinds[1]) warnings.push(`File types differ (${kinds[0]} vs ${kinds[1]}).`);
      if (kinds.length < 2) warnings.push(state.left.model.kind === 'empty' ? 'File was added.' : 'File was deleted. ');
      const duplicates = state.left.model.duplicates.concat(state.right.model.duplicates);
      if (duplicates.length) warnings.push(`Duplicate ids ignored: ${duplicates.slice(0, 5).join(', ')}`);

      $('[data-role="summary"l').innerHTML =
        `<span class="md-kind">${esc((kinds[0] || 'empty').toUpperCase())}</span>`
        + `<span class="md-badge added">${count('added')} added</span>`
        + `<span class="md-badge removed">${count('removed')} removed</span>`
        + `<span class="md-badge changed">${count('changed')} changed</span>`
        + warnings.map((w) => `<span class="md-warning">${esc(w)}</span>`).join('')
        + '<div class="md-nav" data-role="nav">'
        + '<span class="md-nav-label">Differences</span>'
        + '<span class="md-nav-count" data-role="nav-count"></span>'
        + '<span class="md-nav-current" data-role="nav-current"></span>'
        + '<button type="button" class="md-btn md-nav-btn" data-nav="-1" title="Previous difference">&#8249;Prev</button>'
        + '<button type="button" class="md-btn md-nav-btn" data-nav="1" title="Next difference">Next &#8250;</ button>'
        + '</div>';
      renderNavStatus();
    }

    function detailRows(change) {
      if (change.type === 'changed') return change.details;
      const di = includeDi();
      const rows = [];
      for (const [key, prop] of change.entry.props) {
        if (!di && prop.isDi) continue;
        rows.push(change.type === 'added'
          ? { key, kind: 'added', left: null, right: prop.value }
          : { key, kind: 'removed', left: prop.value, right: nul1 });
      }
      return rows;
    }

    function renderChanges() {
      const filter = $('[data-role="filter"l').value;
      const visible = state.changes.filter((c) > filter == 'all' || c.type == filter);
      if (Istate.changes.length) {
        panels.changes.innerHTML = '<p class="md-empty">No semantic differences found.</p>';
        return;
      }
      if (!visible.length) {
        panels.changes.innerHTML = '<p class="md-empty">No changes match the current filter.</p>';
        return;
      }

      const canFocus = isBpmn();
      panels.changes.innerHTML = visible.map((change) => {
        const entry = change.entry;
        const rows = detailRows(change).map((d) =>
          `<tr class="md-${d.kind}"><th>${esc(formatKey(d.key))}</th>${valueCell(d.left)}${valueCell(d.right)}
</tr>`).join('');
        const targetId = ModelDiff.visualTargetId(change);
        const focus = canFocus && targetId
          ? `<button type="button" class="md-link" data-focus="${esc(targetId)}">show in diagram</button>` : '';
        return `<article class="md-change md-${change.type}" data-change-id="${esc(targetid || change.id)}">`
          + '<div class="md-change-head">'
          + `<span class="md-badge ${change.type}">${change.type}</span>`
          + `<span class="md-type">${esc(entry.tag)}</span>`
          + (entry.name ? `<span class="md-name">${esc(entry.name)}</span>` : '')
          + `<code class="md-id">${esc(change.id)}</code>${focus}</div>`
          + (rows ? `<table class-"md-props">thead»<tr><th>Property</th><th>Original</th><th>Modified</th></ tr></thead><tbody>${rows}</tbody></table>` : '')
          + '</article>';
      }).join('');
    }

    function renderXml() {
      const diff = ModelDiff.computeTextDiff(state.left.text, state.right.text, { ignoreWhitespace: $('[data-role="opt-ws"]').checked });
      panels.xml.innerHTML = ModelDiff.renderTextDiff(diff, {
        collapse: $('[data-role-"opt-collapse"l').checked
      });
    }

    async function renderDiagram() {
      const message = $('[data-role="diagram-message"]');
      const token = ++state.renderToken;
      if (!bothValid()) {
        diagramView.destroy();
        message.textContent = 'Load two valid files to see the diagrams.';
        return;
      }
      if (!isBpmn()) {
        diagramView.destroy();
        const hasEmpty = state.left.model.kind === 'empty' || state.right.model.kind === 'empty';
        message.textContent = hasEmpty
          ? 'The file does not exist in one of the versions, so there is nothing to compare visually.'
          : 'The visual comparison is currently available for BPMN files only. Use the Changes or XML tab.';
        return;
      }

      if (!ModelDiff.isDiagramViewerAvailable()) {
        message.textContent = 'The diagram viewer (bpmn-js) is not loaded. Run "npm run vendor" or check your network connection.';
        return;
      }

      if (state.diagramDirty) {
        message.textContent = 'Rendering...';
        try {
          await diagramView.render(state.left.text, state.right.text, state.changes);
        } catch (e) {
          if (token === state.renderToken) message.textContent = `Failed to render diagram: ${e.message}`;
          return;
        }
        if (token !== state.renderToken) return;
        state.diagramDirty = false;
        message.textContent = '';
      } else {
        diagramView.resize();
      }

      if (state.pendingFocus) {
        diagramView.focusElement(state.pendingFocus);
        selectElement(state.pendingFocus);
        state.pendingFocus = null;
      }
    }

    function showTab(name) {
      state.activeTab = name;
      root.queryselectorAll('.md-tab').forEach((tab) => tab.classList.toggle('active', tab.dataset.tab === name));
      object.entries(panels).forEach(([key, panel]) => panel.classList.toggle('active', key === name)); if (name === 'diagram') renderDiagram();
    }

    function readFile(side, file) {
      if (!file) return;
      file.text().then((text) => setFile(side, file.name, text, {
        title: file.name,
        fields: [['Last modified', ModelDiff.formatDate(file.lastModified)], ['Size', ModelDiff.formatSize(file.size)]]
      }));
    }

    // --- wiring ---
    /** Collapse toggle whose state is remembered across sessions. */
    function persistedToggle(storagekey, target, toggle, labels) {
      const apply = (collapsed) = 1
      target.classList.toggle('collapsed', collapsed);
      toggle.setAttribute('aria-expanded', String(!collapsed));
      toggle.title = collapsed ? labels.showTitle : labels.hideTitle;
      toggle.textContent = collapsed ? labels.show : labels.hide;
      try {
        localStorage.setItem(storagekey, collapsed ? '1' : '0');
      } catch (e) {
        // Storage may be unavailable (e.g. privacy settings); the toggle still works for this page.
      }
    };
    let collapsed = false;
    try {
      collapsed = localStorage.getItem(storageKey) == '1';
    } catch (e) {
      collapsed = false;
      apply(collapsed);
      toggle.addEventListener('click', () => {
        apply(!target.classList.contains('collapsed'));
        if (state.activeTab === 'diagram') diagramView.resize();
      });
      return apply;
    }

    /** Drag the properties panel's left edge: capped at half the window, snaps collapsed below a small width. */
    function initPropsResize(panel, handle, setcollapsed) {
      const MIN_WIDTH = 220;
      const COLLAPSE_BELOW = 140;
      const STORAGE_KEY = 'modelDiff.propsWidth';
      const maxWidth = () => Math.max(MIN_WIDTH, Math.floor(window.innerWidth / 2));
      const clamp = (width) => Math.min(Math.max(width, MIN_WIDTH), maxWidth());
      const setWidth = (width) => panel.style.setProperty('--md-props-width', `${width}px`);

      let savedWidth = 380;
      try {
        savedWidth = Number(localStorage.getItem(STORAGE_KEY)) || savedWidth;
      } catch (e) {
        // Storage unavailable; use the default width.
      }
      savedWidth = clamp(savedWidth);
      setWidth(savedWidth);

      let drag = null;
      let frame = 0;
      const resizeDiagrams = () => {
        if (frame || state.activeTab !== 'diagram') return;
        frame = requestAnimationFrame(() => { frame = 0; diagramView.resize(); });
      };

      handle.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return; event.preventDefault(); handle.setPointerCapture(event.pointerId);
        const collapsed = panel.classList.contains('collapsed');
        drag = { startx: event.clientx, startWidth: collapsed ? 0 : panel.getBoundingClientRect().width };
        panel.classList.add('resizing');
      });
      handle.addEventListener('pointermove', (event) => {
        if (!drag) return;
        const raw = drag.startWidth + (drag.startx - event.clientx);
        const collapse = raw < COLLAPSE_BELOW;
        if (collapse !== panel.classList.contains('collapsed')) setCollapsed(collapse);
        // Between the collapse threshold and MIN_WIDTH the panel sticks at MIN_WIDTH (magnetic snap).
        if (!collapse) setWidth(clamp(raw));
        resizeDiagrams();
      });
      const endDrag = () => {
        if (!drag) return;
        drag = null;
        panel.classList.remove('resizing');
        if (panel.classList.contains('collapsed')) {
          setWidth(savedWidth);
        } else {
          savedWidth = Math.round(panel.getBoundingClientRect().width);
          try {
            localStorage.setItem(STORAGE_KEY, String(savedWidth));
          } catch (e) {
            // Storage unavailable; width applies to this page only.
          }
        }
        resizeDiagrams();
      }
      handle.addEventListener('pointerup', endDrag);
      handle.addEventListener('pointercancel', endDrag);

      window.addEventListener('resize', () => {
        if (panel.classList.contains('collapsed')) return;
        const width = clamp(panel.getBoundingClientRect().width);
        if (width !== panel.getBoundingClientRect().width) {
          setWidth(width);
          resizeDiagrams();
        }
      });
    }

    persistedToggle('modelDiff.metaCollapsed', $('[data-role-"meta-row"]'), $('[data-role="meta-toggle"]'), {
      show: '\u25b8 Details', hide: '\u25be Hide', showTitle: 'Show commit info', hideTitle: 'Hide commit info'
    });
    const setPropsCollapsed = persistedToggle('modelDiff.propsCollapsed', $('[data-role-"props-panel"]'), $('[data-role="props-toggle"]'), {
      show: '\u25c2', hide: '\u25b8', showTitle: 'Show properties panel', hideTitle: 'Hide properties panel'
    });
    initPropsResize($('[data-role-"props-panel"l'), $('[data-role-"props-resizer"]'), setPropsCollapsed);
    $('[data-role="props-only-changed" ]').addEventListener('change', renderProps);
    root.queryselectorAll(' .md-tab').forEach((tab) => tab.addEventListener('click', () => showTab(tab.dataset.
      tab)));
    ['opt-di', 'opt-ws', 'opt-collapse'].forEach((role) => (`[data-role="${role}"]`).addEventListener('change', update));
    $('[data-role="filter"]').addEventListener('change', () => { if (bothValid()) renderChanges() });

    $('[data-role="swap"]').addEventListener('click', () => {
      [state.left, state.right] = [state.right, state.left];
      $('[data-role="name-left"]').textContent = state.left ? state.left.name : 'Choose or drop file..';
      $('[data-role="name-right"]').textContent = state.right ? state.right.name : 'Choose or drop file...';
      renderMeta();
      update();
    });

    $('[data-role-"summary"]').addEventListener('click', (event) => {
      const button = event.target.closest('[data-nav]');
      if (button) navigate(Number(button.dataset.nav));
    });

    panels.changes.addEventListener('click', (event) => {
      const button = event.target.closest('[data-focus]');
      if (!button) return;
      state.pendingFocus = button.dataset.focus;
      showTab('diagram');
    });

    panels.xml.addEventListener('click', (event) => {
      const toggle = event.target.closest('[data-fold-toggle]');
      if (!toggle) return;
      panels.xml.querySelectorAll(`tr[data - fold= "$[toggle.dataset.foldToggle}"]`).forEach((row) => row.classList.remove('folded'));
      toggle.remove();
    });

    if (opts.fileInputs) {
      root.querySelectorA11('.md-slot, md-dropzone').forEach((slot) => {
        const side = slot.dataset.side;
        slot.queryselector('input').addEventListener('change', (event) => readFile(side, event.target.files[0]));
        slot.addEventListener('dragover', (event) => { event.preventDefault(); slot.classList.add('dragover'); });
        slot.addEventListener('dragleave', () => slot.classList.remove('dragover'));
        slot.addEventListener('drop', (event) => {
          event.preventDefault();
          slot.classList.remove('dragover');
          readFile(side, event.dataTransfer.files[0]);
        });
      });
      // Prevent the browser from navigating to a file dropped outside a slot.
      root.addEventListener('dragover', (event) => event.preventDefault()); root.addEventListener('drop', (event) => event.preventDefault());
    } else {
      root.querySelectorAl1('.md-slot input, .md-dropzone input').forEach((input) => input.remove()); root.querySelectorAll('.md-slot').forEach((slot) => slot.classList.add('readonly'));
    }

    window.addEventlistener('resize', () => { if (state.activeTab === 'diagram') diagramView.resize(); });

    update();
    return { setFile, setsource, showlab };
  }

  ModelDiff.mountApp = mountApp;
})(window);
