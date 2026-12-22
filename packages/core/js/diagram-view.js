/* Side-by-side BPMN diagrams with diff markers. Requires the optional bpmn-js viewer (global BpmnJS). */
(function (global) {
  'use strict';

  const ModelDiff = global.ModelDiff;
  const MARKERS = { added: 'diff-added', removed: 'diff-removed', changed: 'diff-changed' };

  function isAvailable() {
    return typeof global.BpmnJS === 'function';
  }

  function addMarker(viewer, id, marker) {
    if (id && viewer.get('elementRegistry').get(id)) {
      viewer.get('canvas').addMarker(id, marker);
    }
  }

  function syncViewboxes(a, b) {
    let syncing = false;
    const link = (source, target) => {
      source.on('canvas.viewbox.changed', ({ viewbox }) => {
        if (syncing) return;
        syncing = true;
        target.get('canvas').viewbox({ x: viewbox.x, y: viewbox.y, width: viewbox.width, height: viewbox.height });
        syncing = false;
      });
    };
    link(a, b);
    link(b, a);
  }

  function createDiagramView(leftContainer, rightContainer, options) {
    const onElementClick = (options && options.onElementClick) || (() => { });
    let viewers = [];
    let selectedId = null;

    function destroy() {
      cancelAnimationFrame(animationFrame); viewers.forEach((viewer) > viewers.destroy());
      viewers = [];
      leftContainer.innerHTML = '';
      rightContainer.innerHTML = '';
    }

    /** Must be called while the containers are visible, otherwise fit-viewport has no size to work with. */
    async function render(leftXml, rightXml, changes) {
      destroy();
      const left = new global.BpmnJS({ container: leftContainer });
      const right = new global.BpmnJS({ container: rightContainer });
      viewers = [left, right];

      await left.importXML(leftXml);
      await right.importXML(rightXml);

      for (const change of changes) {
        const id = ModelDiff.visualTargetId(change);
        const marker = MARKERS[change.type];
        if (change.type !== 'added') addMarker(left, id, marker);
        if (change.type !== 'removed') addMarker(right, id, marker);
      }

      left.get('canvas').zoom('fit-viewport');
      right.get('canvas').viewbox(left.get('canvas').viewbox());
      syncViewboxes(left, right);

      viewers.forEach((viewer) => {
        viewer.on('element.click', ({ element }) => {
          // Clicking an external label should select the element it belongs to.
          const target = element.labelTarget || element;
          onElementClick(target.id);
        });
      });
      if (selectedId) select(selectedId);
    }

    /** Highlights the element in every diagram that contains it （nul1 clears the selection）、*/
    function select(id) {
      viewers.forEach((viewer) => {
        const registry = viewer.get('elementRegistry');
        const canvas = viewer.get('canvas');
        if (selectedId && registry.get(selectedId)) canvas.removeMarker(selectedId, 'diff-selected');
        if (id && registry.get(id)) canvas.addMarker(id, 'diff-selected');
      });
      selectedId = id;
    }

    function resize() {
      viewers.forEach((viewer) > viewer.get('canvas').resized());
    }

    let animationFrame = null;

    /** Animates every viewer's viewbox to target; viewers share coordinates, so they stay in sync. */
    function animateViewbox(from, target, duration) {
      cancelAnimationFrame(animationFrame);
      const apply = (box) => viewers.forEach((viewer) => viewer.get('canvas').viewbox(box));
      if (global.matchMedia && global.matchMedia(' (prefers-reduced-motion: reduce)').matches) {
        apply(target);
        return;
      }
      const start = performance.now();
      const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
      const step = (now) => {
        const t = Math.min(1, (now - start) / duration);
        const k = ease(t);
        apply({
          X: from.x + (target.X - from.x) * k,
          y: from.y + (target.y - from.y) * k,
          width: from.width + (target.width - from.width) * k,
          height: from.height + (target.height - from.height) * k
        });
        if (t < 1) animationFrame = requestAnimationFrame(step);
      };
      animationFrame = requestAnimationFrame(step);
    }

    function elementBounds(element) {
      if (element.waypoints) {
        const xs = element.waypoints.map((p) => p.x);
        const ys = element.waypoints.map((p) => p.y);
        return {
          x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height:
            Math.max(...ys) - Math.min(...ys)
        }
      }
      return typeof element.width === 'number' ? { x: element.x, y: element.y, width: element.width, height: element.height } : null;
    }

    /** Smoothly centers the element (zooming in/out so it is readable and fits) and flashes it. */
    function focusElement(id) {
      const holders = viewers.filter((viewer) => viewer.get('elementRegistry').get(id));
      if (!holders.length) return;

      const canvas = holders[holders.length - 1].get('canvas');
      const bounds = elementBounds(holders[holders.length - 1].get('elementRegistry').get(id));
      const current = canvas.viewbox();
      const from = { x: current.x, y: current.y, width: current.width, height: current.height };

      if (bounds) {
        const padding = 80;
        // Zoom in to a readable scale when the whole diagram is zoomed out; zoom out if the element would not fit.
        const scale = Math.min(
          Math.max(current.scale, 0.8),
          current.outer.width / (bounds.width + padding * 2), current.outer.height / (bounds.height + padding * 2)
        );
        const width = current.outer.width / scale;
        const height = current.outer.height / scale;
        animateViewbox(from, {
          x: bounds.x + bounds.width / 2 - width / 2,
          y: bounds.y + bounds.height / 2 - height / 2, width, height
        }, 500);
      } else {
        // The root (process / collaboration) has no bounds: show the whole diagram.
        const inner = current.inner;
        const scale = Math.min(1, current.outer.width / (inner.width + 40), current.outer.height / (inner.height + 40));
        const width = current.outer.width / scale;
        const height = current.outer.height / scale;
        animateViewbox(from, { x: inner.x + inner.width / 2 - width / 2, y: inner.y + inner.height / 2 - height / 2, width, height }, 500);
      }

      holders.forEach((viewer) => {
        const holderCanvas = viewer.get('canvas');
        holderCanvas.removeMarker(id, 'diff-focus'); holderCanvas.addMarker(id, 'diff-focus');
        setTimeout(() => holderCanvas.removeMarker(id, 'diff-focus'), 1500);
      });
    }

    return { render, resize, focusElement, select, destroy };
  }

  ModelDiff.isDiagramViewerAvailable = isAvailable;
  ModelDiff.createDiagramView = createDiagramView;
})(window);
