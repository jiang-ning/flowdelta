/**
 * Element-level (semantic) diff of two parsed models, matched by element id.
 */
(function (global) {
  'use strict';

  const ModelDiff = global.ModelDiff;

  function diffProps(left, right, includeDi) {
    const details = [];

    if (left.tag !== right.tag) {
      details.push({ key: '(element type)', kind: 'changed', left: left.tag, right: right.tag });
    }
    if (left.parentId !== right.parentId) {
      details.push({ key: '(parent)', kind: 'changed', left: left.parentId, right: right.parentId });
    }

    const keys = new Set([...left.props.keys(), ...right.props.keys()]);
    for (const key of keys) {
      const a = left.props.get(key);
      const b = right.props.get(key);
      if (!includeDi && ((a && a.isDi) || (b && b.isDi))) continue;

      if (!a) details.push({ key, kind: 'added', left: null, right: b.value });
      else if (!b) details.push({ key, kind: 'removed', left: a.value, right: null });
      else if (a.value !== b.value) details.push({ key, kind: 'changed', left: a.value, right: b.value });
    }
    return details;
  }

  /**
   * @returns {Array<{type: 'added'|'removed'|'changed', id: string, entry: object, details: object[]}>}
   */
  function diffModels(left, right, options) {
    const includeDi = !!(options && options.includeDi);
    const isRelevant = (entry) => includeDi || !entry.isDi;
    const changes = [];

    for (const [id, a] of left.elements) {
      if (!isRelevant(a)) continue;
      const b = right.elements.get(id);
      if (!b || !isRelevant(b)) {
        changes.push({ type: 'removed', id, entry: a, details: [] });
        continue;
      }
      const details = diffProps(a, b, includeDi);
      if (details.length) {
        changes.push({ type: 'changed', id, entry: b, previous: a, details });
      }
    }

    for (const [id, b] of right.elements) {
      if (!isRelevant(b) || left.elements.has(id)) continue;
      changes.push({ type: 'added', id, entry: b, details: [] });
    }

    return changes;
  }

  /**
   * Maps a change to the id of the diagram element it should be highlighted on.
   */
  function visualTargetId(change) {
    if (!change.entry.isDi) return change.id;
    const ref = change.entry.props.get('@bpmnElement') || change.entry.props.get('@dmnElementRef');
    return ref ? ref.value : null;
  }

  ModelDiff.diffModels = diffModels;
  ModelDiff.visualTargetId = visualTargetId;
})(window);
