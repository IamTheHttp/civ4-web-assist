// Minimal XML reader for the game's info files: elements, attributes, text. No DTD, no namespaces.
(function (root) {
  'use strict';

  const ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
  function decode(s) {
    return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|\w+);/g, (m, e) => {
      if (e[0] === '#') return String.fromCharCode(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1)));
      return ENT[e] !== undefined ? ENT[e] : m;
    });
  }

  function parseXml(text) {
    const doc = { tag: '#document', children: [], text: '' };
    const stack = [doc];
    let i = 0;
    const n = text.length;
    while (i < n) {
      const lt = text.indexOf('<', i);
      const end = lt < 0 ? n : lt;
      if (end > i) {
        const t = text.slice(i, end);
        if (t.trim()) stack[stack.length - 1].text += decode(t);
      }
      if (lt < 0) break;
      if (text.startsWith('<!--', lt)) { i = text.indexOf('-->', lt + 4) + 3; continue; }
      if (text.startsWith('<![CDATA[', lt)) {
        const e = text.indexOf(']]>', lt);
        stack[stack.length - 1].text += text.slice(lt + 9, e);
        i = e + 3;
        continue;
      }
      if (text[lt + 1] === '?' || text[lt + 1] === '!') { i = text.indexOf('>', lt) + 1; continue; }
      const gt = text.indexOf('>', lt);
      if (gt < 0) throw new Error('xml: unterminated tag');
      let body = text.slice(lt + 1, gt);
      i = gt + 1;
      if (body[0] === '/') {
        const name = body.slice(1).trim();
        const top = stack.pop();
        if (top.tag !== name) throw new Error(`xml: </${name}> closes <${top.tag}>`);
        continue;
      }
      const selfClose = body.endsWith('/');
      if (selfClose) body = body.slice(0, -1);
      const m = /^([^\s]+)\s*([\s\S]*)$/.exec(body);
      const el = { tag: m[1], attrs: {}, children: [], text: '' };
      m[2].replace(/([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g, (_, k, __, a, b) => { el.attrs[k] = decode(a ?? b); });
      stack[stack.length - 1].children.push(el);
      if (!selfClose) stack.push(el);
    }
    return doc;
  }

  function child(el, tag) { return el.children.find((c) => c.tag === tag); }
  function children(el, tag) { return el.children.filter((c) => c.tag === tag); }
  function childText(el, tag) { const c = child(el, tag); return c ? c.text.trim() : undefined; }

  // Elements at a slash path from the document root, e.g. "Civ4BonusInfos/BonusInfos/BonusInfo".
  function select(doc, path) {
    let cur = [doc];
    for (const part of path.split('/')) cur = cur.flatMap((e) => children(e, part));
    return cur;
  }

  const api = { parseXml, child, children, childText, select };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Xml = api;
})(this);
