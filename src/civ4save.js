// Civ4 Beyond the Sword save container and XML environment.
// Needs Inflate (inflate.js), Xml (xml.js) and C4Schema (schema.js).
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports;
  const Inflate = isNode ? require('./inflate.js') : root.Inflate;
  const Xml = isNode ? require('./xml.js') : root.Xml;
  const C4Schema = isNode ? require('./schema.js') : root.C4Schema;

  // Save layout: GameHeader and CvInitCore uncompressed; then zlib data in chunks, each a uint32 length and that many
  // bytes, ended by a zero length; then the footer. GameHeader's last field (CvInitCoreMd5Size) is the distance from
  // the end of CvInitCore's first field (SaveFlag) to the first chunk length.
  function splitSave(bytes) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.length < 64) throw new Error('Not a Civ4 save: file too short');
    const version = dv.getUint32(0, true);
    if (version < 300 || version >= 400) throw new Error(`Not a Beyond the Sword save (version ${version})`);
    let q = 4;
    const skipString = () => { const n = dv.getUint32(q, true); q += 4 + n; };
    skipString(); // RequiredMod
    skipString(); // ModMd5
    q += 4; // ChecksumDWord
    for (let i = 0; i < 5; i++) skipString(); // LockModifiedAssetsText, LmaMd5_1..4
    const rel = dv.getUint32(q, true);
    q += 4;
    const compStart = q + 4 + rel;
    if (compStart + 6 > bytes.length) throw new Error('Damaged save: compressed data offset past the end');
    const chunks = [];
    let p = compStart, total = 0;
    for (;;) {
      if (p + 4 > bytes.length) throw new Error('Damaged save: compressed chunks run past the end');
      const n = dv.getUint32(p, true);
      p += 4;
      if (n === 0) break;
      if (p + n > bytes.length) throw new Error('Damaged save: chunk runs past the end');
      chunks.push(bytes.subarray(p, p + n));
      p += n;
      total += n;
    }
    const z = new Uint8Array(total);
    let o = 0;
    for (const c of chunks) { z.set(c, o); o += c.length; }
    const inflated = Inflate.inflateZlib(z, total * 12).data;
    const footer = bytes.subarray(p);
    // c4lib's schema reads a 4-byte CvGameAI.Pad that the file doesn't hold: insert 4 zero bytes before the data.
    const PAD = 4;
    const composite = new Uint8Array(compStart + PAD + inflated.length + footer.length);
    composite.set(bytes.subarray(0, compStart), 0);
    composite.set(inflated, compStart + PAD);
    composite.set(footer, compStart + PAD + inflated.length);
    return { version, composite, headerLength: compStart, inflatedLength: inflated.length, chunks: chunks.length,
      footerLength: footer.length };
  }

  // XML layers, highest priority first: [{ name, files: Map(lower-case path relative to Assets/XML -> text getter) }].
  // A file in an earlier layer masks the same path in a later one (the game's file manager rule).
  function makeResolver(layers) {
    return async function resolve(relPath) {
      const key = relPath.toLowerCase().replace(/\\/g, '/');
      for (const layer of layers) {
        const get = layer.files.get(key);
        if (get) return { layer: layer.name, text: await get() };
      }
      return null;
    };
  }

  // Imported enums (type names in file order) and constants for a schema.
  async function loadXmlEnv(defs, layers) {
    const resolve = makeResolver(layers);
    const enums = {}, consts = {}, sources = {};
    const docs = new Map();
    async function doc(path) {
      if (!docs.has(path)) {
        const f = await resolve(path);
        docs.set(path, f ? { layer: f.layer, doc: Xml.parseXml(f.text) } : null);
      }
      return docs.get(path);
    }
    for (const imp of defs.importEnums) {
      const d = await doc(imp.filePath);
      if (!d) throw new Error(`Missing XML file ${imp.filePath} (needed for ${imp.name})`);
      enums[imp.name] = Xml.select(d.doc, imp.xmlPath).map((e) => Xml.childText(e, 'Type'));
      sources[imp.name] = d.layer;
    }
    if (defs.importConsts.length) {
      // GlobalDefinesAlt.xml values take precedence over GlobalDefines.xml.
      for (const path of ['GlobalDefines.xml', 'GlobalDefinesAlt.xml']) {
        const d = await doc(path);
        if (!d) continue;
        for (const def of Xml.select(d.doc, 'Civ4Defines/Define')) {
          const name = Xml.childText(def, 'DefineName');
          const iv = Xml.childText(def, 'iDefineIntVal');
          if (name && iv !== undefined && defs.importConsts.includes(name)) consts[name] = parseInt(iv);
        }
      }
    }
    return { enums, consts, sources, resolve, doc };
  }

  async function parseSave(schemaText, bytes, layers, options) {
    const defs = C4Schema.parseSchema(schemaText);
    const env = await loadXmlEnv(defs, layers);
    const split = splitSave(bytes);
    const result = C4Schema.readSave(defs, split.composite, env, options);
    return { ...result, split, env, defs };
  }

  const api = { splitSave, makeResolver, loadXmlEnv, parseSave };
  if (isNode) module.exports = api;
  else root.Civ4Save = api;
})(this);
