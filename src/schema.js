// Reader for the c4lib schema language (github.com/hankinsohl/c4lib, doc/C4 Schema Grammar.txt, MIT).
// parseSchema(text) builds definitions; readSave(defs, bytes, env) walks the bytes and returns a plain object tree.
(function (root) {
  'use strict';

  // ---------- Tokenizer ----------
  const PUNCT = ['::', '==', '!=', '<=', '>=', '&&', '||', '{', '}', '[', ']', '(', ')', '<', '>', ':', ';', '=', '!',
    '+', '-', '*', '/', '%', '.', ','];

  function tokenize(text) {
    const src = text.replace(/\/\/[^\n]*/g, '');
    const toks = [];
    let i = 0, line = 1;
    while (i < src.length) {
      const c = src[i];
      if (c === '\n') { line++; i++; continue; }
      if (/\s/.test(c)) { i++; continue; }
      if (/[A-Za-z_]/.test(c)) {
        let j = i + 1;
        while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++;
        toks.push({ t: 'id', v: src.slice(i, j), line });
        i = j;
        continue;
      }
      if (/[0-9]/.test(c)) {
        const m = /^(0[xX][0-9a-fA-F]+|[0-9]+)/.exec(src.slice(i, i + 40));
        toks.push({ t: 'num', v: parseInt(m[1]), line });
        i += m[1].length;
        continue;
      }
      if (c === '"') {
        const j = src.indexOf('"', i + 1);
        toks.push({ t: 'str', v: src.slice(i + 1, j), line });
        i = j + 1;
        continue;
      }
      const p = PUNCT.find((s) => src.startsWith(s, i));
      if (!p) throw new Error(`schema line ${line}: unexpected character '${c}'`);
      toks.push({ t: 'p', v: p, line });
      i += p.length;
    }
    toks.push({ t: 'eof', v: '', line });
    return toks;
  }

  // ---------- Parser ----------
  function parseSchema(text) {
    const toks = tokenize(text);
    let k = 0;
    const peek = (o = 0) => toks[k + o];
    const next = () => toks[k++];
    const is = (v, o = 0) => toks[k + o].v === v && toks[k + o].t !== 'str';
    function expect(v) {
      const tk = next();
      if (tk.v !== v) throw new Error(`schema line ${tk.line}: expected '${v}', got '${tk.v}'`);
      return tk;
    }
    function ident() {
      const tk = next();
      if (tk.t !== 'id') throw new Error(`schema line ${tk.line}: expected a name, got '${tk.v}'`);
      return tk.v;
    }

    // Pratt expression parser. Precedence per the grammar's table (C++ rules).
    const BIN = { '||': 30, '&&': 40, '==': 50, '!=': 50, '<': 60, '<=': 60, '>': 60, '>=': 60, '+': 70, '-': 70,
      '*': 80, '/': 80, '%': 80 };
    function expr(minPrec = 0) {
      let left = prefix();
      for (;;) {
        const tk = peek();
        const prec = tk.t === 'p' ? BIN[tk.v] : undefined;
        if (prec === undefined || prec <= minPrec) break;
        next();
        left = { op: tk.v, a: left, b: expr(prec) };
      }
      return left;
    }
    function prefix() {
      const tk = next();
      if (tk.t === 'num') return { num: tk.v };
      if (tk.v === '(' && tk.t === 'p') { const e = expr(); expect(')'); return e; }
      if (tk.t === 'p' && (tk.v === '-' || tk.v === '+' || tk.v === '!')) return { op: 'u' + tk.v, a: expr(90) };
      if (tk.t === 'id') {
        if (is('::')) { next(); return { enumRef: tk.v, name: ident() }; }
        // Node reference: name { '.' name | '.' '[' expr ']' } or name '[' use_capture ']' or name '[' expr ']'.
        const path = [{ name: tk.v }];
        for (;;) {
          if (is('[') && peek(1).v === 'use_capture') { next(); next(); expect(']'); path.push({ useCapture: true }); continue; }
          if (is('.')) {
            next();
            if (is('[')) { next(); path.push({ index: expr() }); expect(']'); } else path.push({ name: ident() });
            continue;
          }
          break;
        }
        return { ref: path };
      }
      throw new Error(`schema line ${tk.line}: unexpected '${tk.v}' in expression`);
    }

    function typeSpec() {
      const name = ident();
      const spec = { name };
      if (is('<')) { next(); spec.arg = typeSpec(); expect('>'); }
      spec.dims = [];
      while (is('[')) {
        next();
        const dim = {};
        if (is('query_reader')) { next(); dim.queryReader = true; } else dim.size = expr();
        while (is(':')) {
          next();
          const w = ident();
          if (w === 'capture_index') dim.capture = true; else dim.enumBind = w;
        }
        expect(']');
        spec.dims.push(dim);
      }
      return spec;
    }

    function block() {
      expect('{');
      const body = [];
      while (!is('}')) body.push(statement());
      expect('}');
      return body;
    }
    function statement() {
      const tk = peek();
      if (tk.v === 'if') {
        next();
        const branches = [];
        expect('(');
        let cond = expr();
        expect(')');
        branches.push({ cond, body: block() });
        while (is('elif')) { next(); expect('('); cond = expr(); expect(')'); branches.push({ cond, body: block() }); }
        if (is('else')) { next(); branches.push({ cond: null, body: block() }); }
        return { kind: 'if', branches, line: tk.line };
      }
      if (tk.v === 'for') {
        next();
        expect('(');
        const v = ident(); expect('='); const init = expr(); expect(';');
        const cond = expr(); expect(';');
        const v2 = ident(); expect('='); const update = expr();
        expect(')');
        if (v2 !== v) throw new Error(`schema line ${tk.line}: for loop updates another variable`);
        return { kind: 'for', v, init, cond, update, body: block(), line: tk.line };
      }
      if (tk.v === 'assert') {
        next(); expect('('); const e = expr(); expect(')');
        return { kind: 'assert', e, line: tk.line };
      }
      const type = typeSpec();
      const name = ident();
      return { kind: 'field', type, name, line: tk.line };
    }

    const defs = { importEnums: [], importConsts: [], consts: {}, enums: {}, structs: {}, templates: {}, aliases: {},
      root: null };
    while (peek().t !== 'eof') {
      const tk = next();
      if (tk.v === 'import') {
        expect('{');
        while (!is('}')) {
          const kind = ident();
          if (kind === 'const') { defs.importConsts.push(ident()); continue; }
          if (kind !== 'enum') throw new Error(`schema line ${tk.line}: bad import '${kind}'`);
          const name = ident();
          expect('xml_path');
          const xmlPath = next().v;
          const pathKind = ident();
          const filePath = next().v;
          defs.importEnums.push({ name, xmlPath, exact: pathKind === 'exact_path', filePath });
        }
        expect('}');
      } else if (tk.v === 'const') {
        const name = ident(); expect('='); defs.consts[name] = expr();
      } else if (tk.v === 'enum') {
        const name = ident();
        expect('{');
        const values = {}, names = [];
        let nextVal = 0;
        while (!is('}')) {
          const en = ident();
          if (is('=')) { next(); nextVal = evalConst(expr(), defs, values); }
          values[en] = nextVal;
          names.push(en);
          nextVal++;
        }
        expect('}');
        defs.enums[name] = { names, values };
      } else if (tk.v === 'struct') {
        const name = ident();
        defs.structs[name] = block();
      } else if (tk.v === 'template') {
        const name = ident(); expect('<'); const param = ident(); expect('>');
        defs.templates[name] = { param, body: block() };
      } else if (tk.v === 'read') {
        defs.root = ident();
      } else if (tk.t === 'id' && (is('alias') || is('alias_type'))) {
        next();
        defs.aliases[ident()] = tk.v;
      } else {
        throw new Error(`schema line ${tk.line}: unexpected '${tk.v}'`);
      }
    }
    return defs;
  }

  function evalConst(e, defs, localEnum) {
    if ('num' in e) return e.num;
    if (e.op === 'u-') return -evalConst(e.a, defs, localEnum);
    if (e.op === 'u+') return evalConst(e.a, defs, localEnum);
    if (e.ref && e.ref.length === 1) {
      const n = e.ref[0].name;
      if (localEnum && n in localEnum) return localEnum[n];
      if (n in defs.consts) return evalConst(defs.consts[n], defs);
    }
    if (e.op && e.b) {
      const a = evalConst(e.a, defs, localEnum), b = evalConst(e.b, defs, localEnum);
      return binop(e.op, a, b);
    }
    throw new Error('schema: constant expression not supported');
  }

  function binop(op, a, b) {
    switch (op) {
      case '+': return a + b;
      case '-': return a - b;
      case '*': return a * b;
      case '/': return Math.trunc(a / b);
      case '%': return a % b;
      case '<': return +(a < b);
      case '<=': return +(a <= b);
      case '>': return +(a > b);
      case '>=': return +(a >= b);
      case '==': return +(a === b);
      case '!=': return +(a !== b);
      case '&&': return +(!!a && !!b);
      case '||': return +(!!a || !!b);
    }
    throw new Error('schema: unknown operator ' + op);
  }

  // NUM_<UPPER_SNAKE>_TYPES for an enum named <Camel>Types (BonusTypes -> NUM_BONUS_TYPES, UnitAITypes -> NUM_UNIT_AITYPES).
  function countConstName(enumName) {
    return 'NUM_' + enumName.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase();
  }

  // ---------- Reader ----------
  // env: { enums: {Name: [type names]} for imported enums, consts: {NAME: value} for imported consts }.
  // options: { strictEnums: true } throws on an enumerator out of range; false records a warning.
  function readSave(defs, bytes, env, options = {}) {
    const strict = options.strictEnums !== false;
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let pos = 0;
    const warnings = [];

    const enumInfo = {};
    for (const [name, e] of Object.entries(defs.enums)) {
      const vals = Object.values(e.values);
      enumInfo[name] = { min: Math.min(...vals), count: vals.filter((v) => v >= 0).length, values: e.values,
        names: e.names };
    }
    for (const imp of defs.importEnums) {
      const names = env.enums[imp.name];
      if (!names) throw new Error(`XML enum ${imp.name} not loaded (${imp.filePath})`);
      const values = {};
      names.forEach((n, i) => { values[n] = i; });
      enumInfo[imp.name] = { min: -1, count: names.length, values, names };
    }
    const consts = {};
    for (const [n, e] of Object.entries(defs.consts)) consts[n] = evalConst(e, defs);
    for (const n of defs.importConsts) {
      if (!(n in env.consts)) throw new Error(`XML constant ${n} not loaded`);
      consts[n] = env.consts[n];
    }
    // PlayerTypes and TeamTypes are player and team slots (c4lib generates PlayerTypes from the leader list).
    for (const [en, cn] of [['PlayerTypes', 'MAX_PLAYERS'], ['TeamTypes', 'MAX_TEAMS']]) {
      if (!enumInfo[en]) enumInfo[en] = { min: -1, count: consts[cn], values: {}, names: [] };
    }
    // A team vote stores the team the player votes for (CvGame.cpp, isTeamVote branch): 0..MAX_TEAMS-1 are valid.
    if (enumInfo.PlayerVoteTypes) enumInfo.PlayerVoteTypes = { ...enumInfo.PlayerVoteTypes, rangeCount: consts.MAX_TEAMS };
    for (const [n, info] of Object.entries(enumInfo)) {
      const c = countConstName(n);
      if (!(c in consts)) consts[c] = info.count;
    }

    let rootObj = null;
    const ctx = { scopes: [], loopVars: {}, captures: [], path: [] };

    function fail(msg) {
      const where = ctx.path.join('.');
      throw new Error(`${msg} at byte ${pos} (${where})`);
    }

    function lookupName(name) {
      if (name in ctx.loopVars) return ctx.loopVars[name];
      for (let i = ctx.scopes.length - 1; i >= 0; i--) {
        const s = ctx.scopes[i];
        if (Object.prototype.hasOwnProperty.call(s, name)) return s[name];
      }
      if (name in consts) return consts[name];
      if (defs.root === name) return rootObj;
      fail(`schema: unknown name '${name}'`);
    }

    function evaluate(e) {
      if ('num' in e) return e.num;
      if (e.enumRef) {
        const info = enumInfo[e.enumRef];
        if (!info || !(e.name in info.values)) fail(`schema: unknown enumerator ${e.enumRef}::${e.name}`);
        return info.values[e.name];
      }
      if (e.ref) {
        let v;
        const [first, ...rest] = e.ref;
        v = lookupName(first.name);
        for (const step of rest) {
          if (step.useCapture) v = v[ctx.captures[ctx.captures.length - 1]];
          else if (step.index) v = v[evaluate(step.index)];
          else v = v == null ? undefined : v[step.name];
        }
        if (typeof v === 'boolean') return +v;
        if (typeof v !== 'number') fail(`schema: '${e.ref.map((s) => s.name || '[]').join('.')}' is not a number`);
        return v;
      }
      if (e.op === 'u-') return -evaluate(e.a);
      if (e.op === 'u+') return evaluate(e.a);
      if (e.op === 'u!') return +!evaluate(e.a);
      if (e.op === '&&') return +(!!evaluate(e.a) && !!evaluate(e.b));
      if (e.op === '||') return +(!!evaluate(e.a) || !!evaluate(e.b));
      return binop(e.op, evaluate(e.a), evaluate(e.b));
    }

    function need(n) { if (pos + n > bytes.length) fail(`read past end (${n} bytes)`); }
    function readString(wide) {
      need(4);
      const n = dv.getInt32(pos, true);
      pos += 4;
      if (n < 0 || n > 1 << 20) fail(`bad string length ${n}`);
      if (wide) {
        need(n * 2);
        let s = '';
        for (let i = 0; i < n; i++) s += String.fromCharCode(dv.getUint16(pos + 2 * i, true));
        pos += 2 * n;
        return s;
      }
      need(n);
      let s = '';
      for (let i = 0; i < n; i++) s += String.fromCharCode(bytes[pos + i]);
      pos += n;
      return s;
    }

    const SIMPLE = /^(bool|int|uint|hex)(8|16|32)$/;
    function readSimple(m) {
      const bits = +m[2], kind = m[1];
      need(bits / 8);
      let v;
      if (bits === 8) v = kind === 'int' ? dv.getInt8(pos) : dv.getUint8(pos);
      else if (bits === 16) v = kind === 'int' ? dv.getInt16(pos, true) : dv.getUint16(pos, true);
      else v = kind === 'int' ? dv.getInt32(pos, true) : dv.getUint32(pos, true);
      pos += bits / 8;
      return kind === 'bool' ? v !== 0 : v;
    }

    function readEnum(bits, enumName) {
      need(bits / 8);
      const v = bits === 8 ? dv.getInt8(pos) : bits === 16 ? dv.getInt16(pos, true) : dv.getInt32(pos, true);
      const info = enumInfo[enumName];
      if (!info) fail(`schema: unknown enum ${enumName}`);
      const ok = (v >= -1 && v < (info.rangeCount ?? info.count)) || Object.values(info.values).includes(v);
      if (!ok) {
        const msg = `enumerator ${enumName} ${v} out of range at byte ${pos} (${ctx.path.join('.')})`;
        if (strict) throw new Error(msg);
        warnings.push(msg);
      }
      pos += bits / 8;
      return v;
    }

    // Read one value of a type (no array dims).
    function readOne(type, tparams) {
      let name = type.name;
      if (tparams && name in tparams) return readOne({ ...tparams[name], dims: [] }, null);
      let m = SIMPLE.exec(name);
      if (m) return readSimple(m);
      m = /^enum(8|16|32)_(\w+)$/.exec(name);
      if (m) return readEnum(+m[1], m[2]);
      if (name === 'string_type' || name === 'md5_type') return readString(false);
      if (name === 'wstring_type') return readString(true);
      m = /^struct_(\w+)$/.exec(name);
      if (m) return readStruct(defs.structs[m[1]], null, m[1]);
      m = /^template_(\w+)$/.exec(name);
      if (m) {
        const tname = defs.aliases[m[1]] || m[1];
        const tpl = defs.templates[tname];
        if (!tpl) fail(`schema: unknown template ${m[1]}`);
        return readStruct(tpl.body, { [tpl.param]: type.arg }, tname);
      }
      fail(`schema: unknown type ${name}`);
    }

    function readDims(type, tparams, d) {
      if (d === type.dims.length) return readOne(type, tparams);
      const dim = type.dims[d];
      let n;
      if (dim.queryReader) {
        // Footer: the undocumented bytes run up to the checksum byte, then the MD5 string (4-byte length + 32 chars).
        n = bytes.length - pos - 1 - 4 - 32;
      } else {
        n = evaluate(dim.size);
      }
      if (n < 0 || n > 1 << 24) fail(`bad array size ${n}`);
      // Fast path: a flat numeric array.
      if (d === type.dims.length - 1 && !(tparams && type.name in tparams)) {
        const m = SIMPLE.exec(type.name);
        if (m && m[1] !== 'bool') {
          const out = new Array(n);
          for (let i = 0; i < n; i++) out[i] = readSimple(m);
          return out;
        }
      }
      const out = new Array(n);
      for (let i = 0; i < n; i++) {
        if (dim.capture) ctx.captures.push(i);
        ctx.path.push(i);
        out[i] = readDims(type, tparams, d + 1);
        ctx.path.pop();
        if (dim.capture) ctx.captures.pop();
      }
      return out;
    }

    function readStruct(body, tparams, typeName) {
      const obj = {};
      if (!body) fail(`schema: unknown struct ${typeName}`);
      if (!rootObj) rootObj = obj;
      if (options.trace) options.trace(ctx.path.join('.'), pos, typeName);
      ctx.scopes.push(obj);
      runBody(body, obj, tparams);
      ctx.scopes.pop();
      return obj;
    }

    function runBody(body, obj, tparams) {
      for (const st of body) {
        if (st.kind === 'field') {
          ctx.path.push(st.name);
          const v = readDims(st.type, tparams, 0);
          ctx.path.pop();
          if (Object.prototype.hasOwnProperty.call(obj, st.name) && ctx.inLoop) {
            const prev = obj[st.name];
            if (prev && prev.__repeated) prev.push(v); else { const a = [prev, v]; a.__repeated = true; obj[st.name] = a; }
          } else if (ctx.inLoop) {
            const a = [v]; a.__repeated = true; obj[st.name] = a;
          } else {
            obj[st.name] = v;
          }
        } else if (st.kind === 'if') {
          for (const br of st.branches) {
            if (br.cond === null || evaluate(br.cond)) { runBody(br.body, obj, tparams); break; }
          }
        } else if (st.kind === 'for') {
          const saved = ctx.loopVars[st.v], savedLoop = ctx.inLoop;
          ctx.inLoop = true;
          for (ctx.loopVars[st.v] = evaluate(st.init); evaluate(st.cond); ctx.loopVars[st.v] = evaluate(st.update)) {
            runBody(st.body, obj, tparams);
          }
          ctx.inLoop = savedLoop;
          if (saved === undefined) delete ctx.loopVars[st.v]; else ctx.loopVars[st.v] = saved;
        } else if (st.kind === 'assert') {
          if (!evaluate(st.e)) fail(`schema assert failed (schema line ${st.line})`);
        }
      }
    }

    const tree = readStruct(defs.structs[defs.root], null, defs.root);
    return { tree, warnings, consumed: pos, length: bytes.length, enums: enumInfo, consts };
  }

  const api = { tokenize, parseSchema, readSave, countConstName };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.C4Schema = api;
})(this);
