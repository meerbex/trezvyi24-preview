/*
  Маршрут по дорогам. Грузится вместе с картой, только при открытии экрана заказа.
  Routing.get(a, b) -> Promise<{ coords: [[lat, lon], ...], km, min, server } | null>
  Настройки: config.js, ROUTING. Провайдер 'osrm' (формат /route/v1/driving/{lon},{lat};{lon},{lat}).
  Запрос: основной адрес, при ошибке или таймауте запасной; если оба не ответили, возвращается null
  (карта рисует прямую пунктирную линию). Результат кэшируется по паре A/B. Новый запрос отменяет прошлый.
*/
(function () {
  'use strict';
  var R = (window.SITE_CONFIG || {}).ROUTING || {};
  var cache = {}, ctrl = null, timer = 0, token = 0;

  function key(a, b) { return [a.lat, a.lon, b.lat, b.lon].map(function (x) { return x.toFixed(5); }).join(','); }

  function fetchFrom(base, a, b, signal) {
    var url = base + a.lon.toFixed(6) + ',' + a.lat.toFixed(6) + ';' + b.lon.toFixed(6) + ',' + b.lat.toFixed(6) +
      '?overview=full&geometries=geojson&alternatives=false&steps=false';
    var local = new AbortController(), timedOut = false;
    var t = setTimeout(function () { timedOut = true; local.abort(); }, R.timeoutMs || 4000);
    signal.addEventListener('abort', function () { local.abort(); });
    return fetch(url, { signal: local.signal }).then(function (r) {
      if (!r.ok) throw new Error('routing ' + r.status);
      return r.json();
    }).then(function (j) {
      clearTimeout(t);
      var rt = j && j.code === 'Ok' && j.routes && j.routes[0];
      if (!rt || !rt.geometry || !rt.geometry.coordinates || rt.geometry.coordinates.length < 2) throw new Error('routing empty');
      return {
        coords: rt.geometry.coordinates.map(function (c) { return [c[1], c[0]]; }),
        km: rt.distance / 1000, min: rt.duration / 60,
        server: base.replace(/^https?:\/\//, '').split('/')[0],
      };
    }, function (e) { clearTimeout(t); throw (timedOut ? new Error('routing timeout') : e); });
  }

  function request(a, b, signal) {
    var urls = [R.url, R.fallbackUrl].filter(Boolean);
    return urls.reduce(function (p, base) {
      return p.then(null, function (e) {
        if (signal.aborted) throw e;
        return fetchFrom(base, a, b, signal);
      });
    }, Promise.reject(new Error('start')));
  }

  /* delay: пауза после последнего вызова (пока булавку двигают, маршрут не запрашивается) */
  function get(a, b, delay) {
    cancel();
    var k = key(a, b), my = ++token;
    if (cache[k]) return Promise.resolve(cache[k].res);
    return new Promise(function (ok) {
      timer = setTimeout(function () {
        ctrl = new AbortController();
        var c = ctrl;
        request(a, b, c.signal).then(function (res) {
          cache[k] = { res: res };
          ok(my === token ? res : 'stale');
        }, function (e) {
          ok(c.signal.aborted || my !== token ? 'stale' : null);
        });
      }, delay == null ? 350 : delay);
      pending = ok;
    });
  }
  var pending = null;
  function cancel() {
    clearTimeout(timer);
    if (ctrl) { ctrl.abort(); ctrl = null; }
    if (pending) { pending('stale'); pending = null; }
  }

  window.Routing = { get: get, cancel: cancel, enabled: !!R.url };
})();
