// Raw deflate decoder: a JavaScript port of puff.c by Mark Adler (zlib contrib/puff, zlib license).
// Civ4 flushes its zlib stream without a final block, so running out of input at a block boundary ends the stream.
(function (root) {
  'use strict';

  const MAXBITS = 15, MAXLCODES = 286, MAXDCODES = 30, FIXLCODES = 288;
  const LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  const LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  const DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073,
    4097, 6145, 8193, 12289, 16385, 24577];
  const DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
  const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

  class OutOfInput extends Error {}

  function inflateRaw(src, sizeHint) {
    let inPos = 0, bitbuf = 0, bitcnt = 0;
    let out = new Uint8Array(sizeHint || Math.max(1024, src.length * 8)), outPos = 0;

    function need(n) {
      if (outPos + n <= out.length) return;
      let len = out.length * 2;
      while (len < outPos + n) len *= 2;
      const grown = new Uint8Array(len);
      grown.set(out.subarray(0, outPos));
      out = grown;
    }
    function bits(need) {
      let val = bitbuf;
      while (bitcnt < need) {
        if (inPos >= src.length) throw new OutOfInput();
        val |= src[inPos++] << bitcnt;
        bitcnt += 8;
      }
      bitbuf = val >>> need;
      bitcnt -= need;
      return val & ((1 << need) - 1);
    }
    function huffman(count, symbol) {
      const n = count.length - 1;
      return { count, symbol, n };
    }
    function construct(lengths, n) {
      const count = new Int16Array(MAXBITS + 1), symbol = new Int16Array(n);
      for (let s = 0; s < n; s++) count[lengths[s]]++;
      if (count[0] === n) return { h: huffman(count, symbol), left: 0 };
      let left = 1;
      for (let len = 1; len <= MAXBITS; len++) {
        left <<= 1;
        left -= count[len];
        if (left < 0) return { h: null, left };
      }
      const offs = new Int16Array(MAXBITS + 1);
      for (let len = 1; len < MAXBITS; len++) offs[len + 1] = offs[len] + count[len];
      for (let s = 0; s < n; s++) if (lengths[s] !== 0) symbol[offs[lengths[s]]++] = s;
      return { h: huffman(count, symbol), left };
    }
    function decode(h) {
      let code = 0, first = 0, index = 0;
      for (let len = 1; len <= MAXBITS; len++) {
        code |= bits(1);
        const count = h.count[len];
        if (code - count < first) return h.symbol[index + (code - first)];
        index += count;
        first += count;
        first <<= 1;
        code <<= 1;
      }
      throw new Error('inflate: ran out of codes');
    }
    function codes(lencode, distcode) {
      for (;;) {
        let symbol = decode(lencode);
        if (symbol < 256) {
          need(1);
          out[outPos++] = symbol;
        } else if (symbol > 256) {
          symbol -= 257;
          if (symbol >= 29) throw new Error('inflate: invalid fixed code');
          const len = LBASE[symbol] + bits(LEXT[symbol]);
          symbol = decode(distcode);
          if (symbol < 0 || symbol >= 30) throw new Error('inflate: invalid distance symbol');
          const dist = DBASE[symbol] + bits(DEXT[symbol]);
          if (dist > outPos) throw new Error('inflate: distance too far back');
          need(len);
          for (let i = 0; i < len; i++, outPos++) out[outPos] = out[outPos - dist];
        } else {
          return;
        }
      }
    }
    function stored() {
      bitbuf = 0;
      bitcnt = 0;
      if (inPos + 4 > src.length) throw new OutOfInput();
      const len = src[inPos] | (src[inPos + 1] << 8);
      const nlen = src[inPos + 2] | (src[inPos + 3] << 8);
      inPos += 4;
      if (len !== (~nlen & 0xffff)) throw new Error('inflate: stored block length mismatch');
      if (inPos + len > src.length) throw new OutOfInput();
      need(len);
      out.set(src.subarray(inPos, inPos + len), outPos);
      outPos += len;
      inPos += len;
    }
    let fixed = null;
    function fixedBlock() {
      if (!fixed) {
        const lengths = new Int16Array(FIXLCODES);
        let s = 0;
        for (; s < 144; s++) lengths[s] = 8;
        for (; s < 256; s++) lengths[s] = 9;
        for (; s < 280; s++) lengths[s] = 7;
        for (; s < FIXLCODES; s++) lengths[s] = 8;
        const l = construct(lengths, FIXLCODES).h;
        const d = construct(new Int16Array(MAXDCODES).fill(5), MAXDCODES).h;
        fixed = { l, d };
      }
      codes(fixed.l, fixed.d);
    }
    function dynamic() {
      const nlen = bits(5) + 257, ndist = bits(5) + 1, ncode = bits(4) + 4;
      if (nlen > MAXLCODES || ndist > MAXDCODES) throw new Error('inflate: bad counts');
      const lengths = new Int16Array(MAXLCODES + MAXDCODES);
      let index = 0;
      for (; index < ncode; index++) lengths[ORDER[index]] = bits(3);
      for (; index < 19; index++) lengths[ORDER[index]] = 0;
      let r = construct(lengths, 19);
      if (r.left !== 0) throw new Error('inflate: incomplete code length code');
      const lencode0 = r.h;
      index = 0;
      while (index < nlen + ndist) {
        let symbol = decode(lencode0);
        if (symbol < 16) {
          lengths[index++] = symbol;
        } else {
          let len = 0;
          if (symbol === 16) {
            if (index === 0) throw new Error('inflate: repeat with no first length');
            len = lengths[index - 1];
            symbol = 3 + bits(2);
          } else if (symbol === 17) {
            symbol = 3 + bits(3);
          } else {
            symbol = 11 + bits(7);
          }
          if (index + symbol > nlen + ndist) throw new Error('inflate: too many lengths');
          while (symbol--) lengths[index++] = len;
        }
      }
      if (lengths[256] === 0) throw new Error('inflate: no end-of-block code');
      r = construct(lengths.subarray(0, nlen), nlen);
      if (r.left < 0 || (r.left > 0 && nlen - r.h.count[0] !== 1)) throw new Error('inflate: bad literal/length code');
      const lencode = r.h;
      r = construct(lengths.subarray(nlen, nlen + ndist), ndist);
      if (r.left < 0 || (r.left > 0 && ndist - r.h.count[0] !== 1)) throw new Error('inflate: bad distance code');
      codes(lencode, r.h);
    }

    let last = 0, ended = 'final';
    do {
      const blockStart = { inPos, bitbuf, bitcnt, outPos };
      try {
        last = bits(1);
        const type = bits(2);
        if (type === 0) stored();
        else if (type === 1) fixedBlock();
        else if (type === 2) dynamic();
        else throw new Error('inflate: invalid block type');
      } catch (e) {
        if (!(e instanceof OutOfInput)) throw e;
        // Out of input: fine only between blocks (a stream flushed without a final block).
        const atBoundary = blockStart.inPos === src.length && blockStart.outPos === outPos;
        if (!atBoundary) throw new Error('inflate: input ends inside a block');
        ended = 'flush';
        break;
      }
    } while (!last);
    return { data: out.subarray(0, outPos), consumed: inPos, ended };
  }

  // zlib stream: 2-byte header (CMF, FLG), raw deflate, optional Adler-32.
  function inflateZlib(src, sizeHint) {
    if (src.length < 2 || (src[0] & 0x0f) !== 8 || ((src[0] << 8) | src[1]) % 31 !== 0) {
      throw new Error('inflate: not a zlib stream');
    }
    if (src[1] & 0x20) throw new Error('inflate: preset dictionary not supported');
    return inflateRaw(src.subarray(2), sizeHint);
  }

  const api = { inflateRaw, inflateZlib };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Inflate = api;
})(this);
