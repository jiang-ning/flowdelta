/**
 * Parses BPMN / DMN XML into a flat map of identifiable elements.
 * Every element with an id becomes an entry; attributes and text of descendants
 * without an id (extensionElements, conditionExpression, inputEntry text, ...) are
 * flattened into the owning entry's props so they can be compared key by key.
 */
(function (global) {
  'use strict';

  const ModelDiff = global.ModelDiff;

  const ROOT_ID = '#definitions';
  const KEY_ATTRIBUTES = ['name', 'key', 'target', 'event'];

  // BPMN DI/DC/DI and DMN DMNDI/DC/DI namespaces all end with one of these segments.
  function isDiNamespace(ns) {
    return /\/(DI|DC|DMNDI)\/?$/i.test(ns || '');
  }

  function detectKind(ns) {
    if (/\/BPMN\//i.test(ns)) return 'bpmn';
    if (/\/DMN\//i.test(ns)) return 'dmn';
    return 'unknown';
  }

  function ownText(el) {
    let text = '';
    for (const node of el.childNodes) {
      if (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE) {
        text += node.nodeValue;
      }
    }
    return text.trim();
  }

  function pathSegment(child, counters) {
    const tag = child.tagName;
    for (const attr of KEY_ATTRIBUTES) {
      const value = child.getAttribute(attr);
      if (value) return `${tag}[${value}]`;
    }
    counters[tag] = (counters[tag] || 0) + 1;
    return counters[tag] > 1 ? `${tag}[${counters[tag]}]` : tag;
  }

  function readOwnData(el, entry, path, inDi) {
    for (const attr of el.attributes) {
      if (attr.name === 'xmlns' || attr.name.startsWith('xmlns:')) continue;
      if (!path && attr.name === 'id') continue;
      entry.props.set(`${path}@${attr.name}`, { value: attr.value, isDi: inDi });
    }
    const text = ownText(el);
    if (text) {
      entry.props.set(`${path}#text`, { value: text, isDi: inDi });
    }
  }

  function visit(el, owner, path, inDi, elements, duplicates) {
    const isDi = inDi || isDiNamespace(el.namespaceURI);
    const id = el.getAttribute('id');
    let current = owner;
    let currentPath = path;

    if (id || !owner) {
      current = {
        id: id || ROOT_ID,
        tag: el.tagName,
        type: el.localName,
        name: el.getAttribute('name') || '',
        isDi,
        parentId: owner ? owner.id : null,
        props: new Map()
      };
      if (elements.has(current.id)) {
        duplicates.push(current.id);
      } else {
        elements.set(current.id, current);
      }
      currentPath = '';
    }

    readOwnData(el, current, currentPath, isDi);

    const counters = {};
    for (const child of el.children) {
      const segment = pathSegment(child, counters);
      visit(child, current, currentPath ? `${currentPath}/${segment}` : segment, isDi, elements, duplicates);
    }
  }

  /**
   * @param {string} xmlText
   * @returns {{kind: string, elements: Map<string, object>, duplicates: string[]}}
   */
  function parseModel(xmlText) {
    const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
    const error = doc.getElementsByTagName('parsererror')[0];
    if (error) {
      throw new Error('Invalid XML: ' + error.textContent.trim().split('\n')[0]);
    }

    const root = doc.documentElement;
    const elements = new Map();
    const duplicates = [];
    visit(root, null, '', false, elements, duplicates);

    return { kind: detectKind(root.namespaceURI), elements, duplicates };
  }

  ModelDiff.parseModel = parseModel;
})(window);
