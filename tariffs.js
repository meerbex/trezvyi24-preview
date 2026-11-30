/*
  Расчёт цены по зонам trez.kg. Данные: zones.js, цифры: config.js.
  Tariffs.calc(a, b) принимает {text, lat, lon} и возвращает
  { kind: 'wait'|'city'|'cross'|'suburb'|'airport'|'unknown', price: число|null, label, hint, place }
*/
(function () {
  'use strict';
  var C = window.SITE_CONFIG, Z = window.ZONES;

  function km(a, b) {
    var R = 6371, rad = Math.PI / 180;
    var dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
    var x = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.asin(Math.sqrt(x));
  }

  /* точка в многоугольнике (луч вправо) */
  function inside(p, poly) {
    var c = false, i, j;
    for (i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      var yi = poly[i][0], xi = poly[i][1], yj = poly[j][0], xj = poly[j][1];
      if (((yi > p.lat) !== (yj > p.lat)) && (p.lon < (xj - xi) * (p.lat - yi) / (yj - yi) + xi)) c = !c;
    }
    return c;
  }

  var lens = Z.CROSS_LINES.map(function (l) { return km({ lat: l[0][0], lon: l[0][1] }, { lat: l[1][0], lon: l[1][1] }); });
  var avgCross = lens.reduce(function (s, x) { return s + x; }, 0) / lens.length;
  var crossKm = avgCross * C.CROSS_RATIO;

  function norm(s) { return String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' '); }
  var AIRPORT_RE = /аэропорт|манас|airport|manas/i;

  function placeByCoords(p) {
    var best = null, bs = 1e9;
    Z.PLACES.forEach(function (pl) {
      if (pl.lat == null) return;
      var k = km(p, pl);
      if (k <= pl.r && k / pl.r < bs) { best = pl; bs = k / pl.r; }
    });
    return best;
  }
  /* по тексту без координат: только если первая часть адреса целиком совпадает с названием
     («Кант», «село Орок»), чтобы «Дордой Плаза» в городе не принималась за посёлок Дордой */
  function placeByName(text) {
    var first = norm(text).split(',')[0].trim();
    var bare = first.replace(/^(село|с\.|пос\.|посёлок|поселок|жилмассив|ж\/м)\s+/, '');
    var found = null;
    Z.PLACES.forEach(function (pl) {
      pl.a.forEach(function (al) { if (al === first || al === bare) found = pl; });
    });
    return found;
  }

  function classify(p) {
    var hasXY = p.lat != null && p.lon != null;
    var r = { xy: hasXY, zone: false, airport: false, place: null };
    if (hasXY) {
      r.zone = inside(p, Z.ZONE);
      r.airport = km(p, C.AIRPORT) <= C.AIRPORT.radiusKm;
      if (!r.zone && !r.airport) r.place = placeByCoords(p);
    }
    if (!r.airport && AIRPORT_RE.test(p.text || '')) r.airport = true;
    if (!r.zone && !r.airport && !r.place) r.place = placeByName(p.text);
    return r;
  }

  var ASK = 'цену уточнит диспетчер';

  /* settled: пользователь закончил ввод; пока он печатает, неизвестное место не считаем «за городом» */
  function calc(a, b, settled) {
    var A = classify(a), B = classify(b);
    var empty = function (p) { return !p.text && p.lat == null; };
    if (empty(a) || empty(b)) {
      return { kind: 'wait', price: null, label: '', hint: 'Укажите откуда и куда, цена посчитается по карте', place: null };
    }
    if (A.airport || B.airport) {
      var ap = C.TARIFFS.airport;
      return { kind: 'airport', price: ap, label: 'Аэропорт Манас', hint: ap == null ? 'Аэропорт Манас: ' + ASK : 'Аэропорт Манас', place: null };
    }
    if (A.zone && B.zone) {
      var d = km(a, b);
      if (d >= crossKm) return { kind: 'cross', price: C.TARIFFS.cross, label: 'Через весь город', hint: 'Из одного конца города в другой', place: null, km: d };
      return { kind: 'city', price: C.TARIFFS.city, label: 'По городу', hint: 'Обе точки внутри зоны города', place: null, km: d };
    }
    if (A.zone && B.place) {
      return { kind: 'suburb', price: B.place.d, label: 'Отвезти: ' + B.place.n, hint: 'Из города в ' + B.place.n + ', отвезти', place: B.place };
    }
    if (A.place && B.zone) {
      return { kind: 'suburb', price: A.place.p, label: 'Забрать: ' + A.place.n, hint: 'Из ' + A.place.n + ' в город, забрать', place: A.place };
    }
    var known = function (X) { return X.xy || X.place || X.airport || X.zone; };
    if (!known(A) || !known(B)) {
      if (!settled || (!A.xy && !B.xy && !A.place && !B.place)) {
        return { kind: 'wait', price: null, label: '', hint: 'Выберите адрес из подсказок или отметьте точку на карте', place: null };
      }
    }
    return { kind: 'unknown', price: null, label: 'За город', hint: 'За городом, места нет в прайсе: ' + ASK, place: null };
  }

  window.Tariffs = { calc: calc, inside: inside, km: km, crossKm: crossKm, avgCrossKm: avgCross, ASK: ASK, classify: classify };
})();
