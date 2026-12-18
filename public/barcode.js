// Code 128 barcode as inline SVG, no library. Used for the loyalty card:
// the customer shows the barcode on their phone (or a printed card) and the
// shop's barcode scanner reads it at the till like any product barcode.
// Code set B covers printable ASCII; the loyalty code is hex, well inside it.
// Patterns are the ISO/IEC 15417 bar/space widths for symbol values 0-106.
(function () {
  const PATTERNS = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 ' +
    '221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 ' +
    '221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 ' +
    '212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 ' +
    '231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 ' +
    '231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 ' +
    '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 ' +
    '112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 ' +
    '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 ' +
    '214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 ' +
    '114131 311141 411131 211412 211214 211232 2331112').split(' ');
  const START_B = 104;
  const STOP = 106;
  // Returns an SVG string, or '' when the text cannot be encoded in set B.
  window.code128SVG = function (text) {
    const s = String(text || '');
    if (!s || s.length > 48) return '';
    const values = [];
    for (const ch of s) {
      const v = ch.charCodeAt(0) - 32;
      if (v < 0 || v > 94) return '';
      values.push(v);
    }
    let check = START_B;
    values.forEach((v, i) => { check += v * (i + 1); });
    const symbols = [START_B, ...values, check % 103, STOP];
    const quiet = 10; // modules of white on each side, scanners need it
    const width = quiet * 2 + symbols.reduce((a, v) => a + PATTERNS[v].split('').reduce((x, d) => x + Number(d), 0), 0);
    let x = quiet;
    let rects = '';
    for (const v of symbols) {
      const widths = PATTERNS[v];
      for (let i = 0; i < widths.length; i++) {
        const w = Number(widths[i]);
        if (i % 2 === 0) rects += `<rect x="${x}" y="0" width="${w}" height="60"/>`;
        x += w;
      }
    }
    const label = s.replace(/[&<>"]/g, '');
    return `<svg viewBox="0 0 ${width} 60" style="width:100%;height:auto;display:block" shape-rendering="crispEdges" role="img" aria-label="Code-barres ${label}" xmlns="http://www.w3.org/2000/svg"><rect width="${width}" height="60" fill="#fff"/>${rects}</svg>`;
  };
})();
