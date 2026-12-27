// Платёжная ссылка ELQR с суммой и кодом заявки. Основа — ваш QR M Bank (AIVO_PAY.mbankUrl).
// Поля: 34 комментарий, 54 сумма в тыйынах, 63 контрольная сумма (последние 4 знака SHA-256).
(function (root) {
  'use strict';
  function parse(s) {
    var out = [], i = 0;
    while (i + 4 <= s.length) {
      var len = parseInt(s.substr(i + 2, 2), 10);
      out.push([s.substr(i, 2), s.substr(i + 4, len)]);
      i += 4 + len;
    }
    return out;
  }
  function el(id, v) { return id + String(v.length).padStart(2, '0') + v; }

  // Promise с фрагментом: то, что идёт после # в ссылке (пробелы уже %20)
  root.aivoElqr = function (baseUrl, som, comment) {
    var items = parse(decodeURIComponent(baseUrl.split('#')[1]))
      .filter(function (f) { return f[0] !== '34' && f[0] !== '54' && f[0] !== '63'; });
    items.forEach(function (f) { if (f[0] === '01') f[1] = '12'; });
    items.push(['34', comment], ['54', String(som * 100)]);
    items.sort(function (a, b) { return a[0] < b[0] ? -1 : 1; });
    var body = items.map(function (f) { return el(f[0], f[1]); }).join('');
    return root.crypto.subtle.digest('SHA-256', new TextEncoder().encode(body)).then(function (buf) {
      var hex = Array.prototype.map.call(new Uint8Array(buf), function (b) { return b.toString(16).padStart(2, '0'); }).join('');
      return (body + el('63', hex.slice(-4))).replace(/ /g, '%20');
    });
  };
})(typeof window !== 'undefined' ? window : globalThis);
