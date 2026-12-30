/* Draws the page from the <template> in index.html.
   {{ name }} is a value, <sc-for list as> repeats, <sc-if value> shows or hides, data-on-* listens. */
(function (root) {
  'use strict';
  const HOLE = /\{\{\s*([\w.]+)\s*\}\}/g;
  const read = (scope, path) => path.split('.').reduce((v, key) => (v == null ? v : v[key]), scope);

  function text(source) {
    const whole = source.match(/^\{\{\s*([\w.]+)\s*\}\}$/);
    if (whole) return (scope) => read(scope, whole[1]);
    return (scope) => source.replace(HOLE, (_, path) => read(scope, path));
  }

  function many(node, parent, updates) {
    const anchor = document.createComment('');
    parent.append(anchor);
    const isIf = node.localName === 'sc-if';
    const source = text(node.getAttribute(isIf ? 'value' : 'list'));
    const as = node.getAttribute('as');
    const made = [];
    updates.push((scope) => {
      const list = isIf ? (source(scope) ? [null] : []) : source(scope) || [];
      while (made.length > list.length) made.pop().nodes.forEach((n) => n.remove());
      while (made.length < list.length) {
        const box = document.createDocumentFragment();
        const own = [];
        node.childNodes.forEach((child) => build(child, box, own));
        made.push({ nodes: [...box.childNodes], own });
        anchor.before(box);
      }
      list.forEach((item, i) => {
        const inner = isIf ? scope : Object.assign(Object.create(scope), { [as]: item });
        made[i].own.forEach((update) => update(inner));
      });
    });
  }

  function build(node, parent, updates) {
    if (node.nodeType === 3) {
      const out = document.createTextNode(node.data);
      parent.append(out);
      if (!node.data.includes('{{')) return;
      const get = text(node.data);
      updates.push((scope) => { const v = String(get(scope) ?? ''); if (out.data !== v) out.data = v; });
      return;
    }
    if (node.nodeType !== 1) return;
    if (node.localName === 'sc-for' || node.localName === 'sc-if') { many(node, parent, updates); return; }
    const out = document.createElementNS(node.namespaceURI, node.localName);
    for (const { name, value } of node.attributes) {
      if (name.startsWith('data-on-')) {
        const get = text(value);
        let run = null;
        updates.push((scope) => { run = get(scope); });
        out.addEventListener(name.slice(8), (e) => { if (run) run(e); });
      } else if (value.includes('{{')) {
        const get = text(value);
        let old;
        updates.push((scope) => { const v = String(get(scope)); if (v !== old) { out.setAttribute(name, v); old = v; } });
      } else out.setAttribute(name, value);
    }
    node.childNodes.forEach((child) => build(child, out, updates));
    parent.append(out);
  }

  root.LineView = {
    mount(template, target) {
      const updates = [];
      template.content.childNodes.forEach((node) => build(node, target, updates));
      return (scope) => updates.forEach((update) => update(scope));
    },
  };
})(typeof window === 'undefined' ? globalThis : window);
