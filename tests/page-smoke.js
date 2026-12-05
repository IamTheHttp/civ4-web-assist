// Runs index.html's scripts in Node with a stub DOM: loads a game folder and a save through the page's own handlers
// and prints the rendered tables as text. No browser needed; layout and styling are not checked.
// Usage: node tests/page-smoke.js <game folder (Steam layout)> <save>
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const [gameDir, savePath] = process.argv.slice(2);
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

const elements = new Map();
function el(id) {
  if (!elements.has(id)) {
    const e = {
      id, hidden: false, className: '', textContent: '', innerHTML: '', listeners: {},
      addEventListener(type, fn) { this.listeners[type] = fn; },
      querySelectorAll() { return []; },
    };
    elements.set(id, e);
  }
  return elements.get(id);
}
const schemaText = /<script id="bts-schema" type="text\/plain">([\s\S]*?)<\/script>/.exec(html)[1];
el('bts-schema').textContent = schemaText;

const ctx = { console, document: { getElementById: el }, setTimeout, Promise };
ctx.window = ctx;
vm.createContext(ctx);
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
for (const s of scripts) vm.runInContext(s, ctx);

function walk(dir, rel, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    const r = rel + '/' + e.name;
    if (e.isDirectory()) walk(p, r, out);
    else out.push({ webkitRelativePath: r, text: async () => fs.readFileSync(p, 'latin1') });
  }
  return out;
}

const text = (h) => h.replace(/<\/(th|td)>/g, ' | ').replace(/<\/tr>/g, '\n').replace(/<[^>]+>/g, '')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');

(async () => {
  const files = walk(gameDir, path.basename(gameDir), []);
  el('gamedir').listeners.change({ target: { files } });
  console.log('status:', el('status').textContent);
  const buf = fs.readFileSync(savePath);
  const file = { name: path.basename(savePath), arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length) };
  el('savefile').listeners.change({ target: { files: [file] } });
  for (let i = 0; i < 200 && !/read|:/.test(el('status').textContent.replace(/^Reading.*/, '')); i++) {
    await new Promise((r) => setTimeout(r, 50));
  }
  console.log('status:', el('status').textContent, el('status').className);
  console.log(text(el('game').innerHTML).replace(/\s+/g, ' ').trim());
  console.log('\n' + text(el('players').innerHTML));
  console.log(el('cityhead').textContent + '\n' + text(el('cities').innerHTML));
})();
