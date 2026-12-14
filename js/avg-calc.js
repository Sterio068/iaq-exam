// 8 小時平均判定計算器（室內空氣品質標準第 2～4 條）。2026-12-14 新增，只在設定 calculator 的章節頁載入。
(function () {
  var STANDARDS = {
    co2: { name: '二氧化碳', limit: 1000 },
    co: { name: '一氧化碳', limit: 9 },
    o3: { name: '臭氧', limit: 0.06 }
  };

  function round(n) {
    return Math.round(n * 10000) / 10000;
  }

  function update(root) {
    var key = root.querySelector('[data-avg-pollutant]').value;
    var std = STANDARDS[key];
    var raw = root.querySelector('[data-avg-values]').value;
    var out = root.querySelector('[data-avg-result]');
    var values = raw
      .split(/[\s,，、]+/)
      .filter(function (v) { return v !== ''; })
      .map(Number);
    if (!values.length) {
      out.textContent = '輸入測值後會即時算出平均並判定。';
      return;
    }
    if (values.some(function (v) { return !isFinite(v) || v < 0; })) {
      out.textContent = '有無法辨識的數字，請只輸入測值。';
      return;
    }
    var sum = values.reduce(function (a, b) { return a + b; }, 0);
    var avg = round(sum / values.length);
    var pass = avg <= std.limit;
    var text = std.name + ' ' + values.length + ' 筆平均 = ' + round(sum) + ' ÷ ' + values.length + ' = ' + avg + ' ppm，' +
      (pass ? '未超過' : '超過') + '標準 ' + std.limit + ' ppm → ' + (pass ? '此項符合' : '此項不符合') + '。';
    if (values.length !== 8) {
      text += '（8 小時值需連續 8 小時測值，目前是 ' + values.length + ' 筆。）';
    }
    out.textContent = text;
  }

  var roots = document.querySelectorAll('[data-avg-calc]');
  Array.prototype.forEach.call(roots, function (root) {
    var handler = function () { update(root); };
    root.querySelector('[data-avg-values]').addEventListener('input', handler);
    root.querySelector('[data-avg-pollutant]').addEventListener('change', handler);
  });
})();
