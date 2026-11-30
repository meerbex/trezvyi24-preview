/*
  Геокодер за одним интерфейсом. Каждый провайдер даёт два метода:
    search(query, opts)   -> [{ label, sub, lat, lon }]
    reverse(lat, lon, opts) -> { label, sub, lat, lon } | null
  Чтобы подключить другой сервис, добавьте объект в PROVIDERS и укажите его имя
  в SITE_CONFIG.GEOCODER.provider.
*/
(function () {
  'use strict';
  var cfg = (window.SITE_CONFIG || {}).GEOCODER || {};
  var center = cfg.center || { lat: 42.8746, lon: 74.5698 };

  function getJson(url, signal) {
    return fetch(url, { signal: signal, headers: { Accept: 'application/json' } }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }
  /* только Бишкек и Чуйская область: всё за рамкой (Нарын, Иссык-Куль, Талас, Ош) отбрасываем */
  var box = cfg.bbox || [72.8, 42.45, 76.0, 43.3];
  function inBox(lat, lon) {
    return lat >= box[1] && lat <= box[3] && lon >= box[0] && lon <= box[2];
  }
  function uniq(list) {
    var seen = {};
    return list.filter(function (x) {
      var k = x.label + '|' + x.sub;
      if (seen[k]) return false;
      seen[k] = 1;
      return true;
    });
  }
  function join(parts) {
    return parts.filter(Boolean).join(', ');
  }
  /* OSM отдаёт местные названия: приводим к виду, понятному водителю */
  function ru(s) {
    if (!s) return '';
    return s
      .replace(/^(.+?)\s+көчөсү$/i, 'улица $1')
      .replace(/^(.+?)\s+проспектиси$/i, 'проспект $1')
      .replace(/^(.+?)\s+бульвары$/i, 'бульвар $1')
      .replace(/^Bishkek$/i, 'Бишкек').replace(/^Osh$/i, 'Ош');
  }

  /* Photon (OSM), без ключа */
  function photonItem(f) {
    var p = f.properties || {};
    if (p.countrycode && p.countrycode !== (cfg.country || 'KG')) return null;
    var c = f.geometry && f.geometry.coordinates;
    if (!c || !inBox(c[1], c[0])) return null;
    var street = [ru(p.street), p.housenumber].filter(Boolean).join(' ');
    var label = ru(p.name) || street;
    if (!label) return null;
    var town = ru(p.city || p.county);
    var sub = join([p.name ? street : '', town || ru(p.district)]);
    return { label: label, sub: sub, lat: c[1], lon: c[0] };
  }
  var photon = {
    search: function (q, o) {
      var url = 'https://photon.komoot.io/api/?q=' + encodeURIComponent(q) +
        '&lat=' + center.lat + '&lon=' + center.lon +
        '&limit=' + (cfg.limit || 8) + '&lang=default&bbox=' + box.join(',');
      return getJson(url, o && o.signal).then(function (d) {
        return uniq((d.features || []).map(photonItem).filter(Boolean)).slice(0, cfg.limit || 5);
      });
    },
    reverse: function (lat, lon, o) {
      var url = 'https://photon.komoot.io/reverse?lat=' + lat + '&lon=' + lon + '&lang=default';
      return getJson(url, o && o.signal).then(function (d) {
        var it = (d.features || []).map(photonItem).filter(Boolean)[0];
        return it ? { label: it.label, sub: it.sub, lat: lat, lon: lon } : null;
      });
    },
  };

  /* Nominatim (OSM), без ключа, не чаще 1 запроса в секунду */
  function nomItem(r) {
    var a = r.address || {};
    var street = [ru(a.road), a.house_number].filter(Boolean).join(' ');
    var label = ru(r.name) || street || (r.display_name || '').split(',')[0];
    if (!label || !inBox(parseFloat(r.lat), parseFloat(r.lon))) return null;
    var town = ru(a.city || a.town || a.village);
    var sub = join([r.name ? street : '', town || a.suburb || a.city_district]);
    return { label: label, sub: sub, lat: parseFloat(r.lat), lon: parseFloat(r.lon) };
  }
  var nominatim = {
    search: function (q, o) {
      var url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1' +
        '&accept-language=ru&countrycodes=' + (cfg.country || 'KG').toLowerCase() +
        '&limit=' + (cfg.limit || 8) + '&bounded=1&viewbox=' + [box[0], box[3], box[2], box[1]].join(',') + '&q=' + encodeURIComponent(q);
      return getJson(url, o && o.signal).then(function (d) {
        return uniq(d.map(nomItem).filter(Boolean)).slice(0, cfg.limit || 5);
      });
    },
    reverse: function (lat, lon, o) {
      var url = 'https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1' +
        '&accept-language=ru&zoom=18&lat=' + lat + '&lon=' + lon;
      return getJson(url, o && o.signal).then(function (d) {
        var it = d && !d.error ? nomItem(d) : null;
        return it ? { label: it.label, sub: it.sub, lat: lat, lon: lon } : null;
      });
    },
  };

  /*
    2ГИС (платный ключ). TODO: код написан по документации Geocode API и НЕ проверен без ключа.
    Включить: GEOCODER.keys.twogis = '<ключ>' и provider: 'twogis'.
  */
  function gisItem(i) {
    var p = i.point;
    if (!p) return null;
    return {
      label: i.name || i.full_name || i.address_name || '',
      sub: i.address_name && i.address_name !== i.name ? i.address_name : '',
      lat: p.lat,
      lon: p.lon,
    };
  }
  var twogis = {
    search: function (q, o) {
      var url = 'https://catalog.api.2gis.com/3.0/items/geocode?q=' +
        encodeURIComponent((window.SITE_CONFIG.CITY || '') + ' ' + q) +
        '&fields=items.point&page_size=' + (cfg.limit || 5) + '&key=' + encodeURIComponent(cfg.keys.twogis);
      return getJson(url, o && o.signal).then(function (d) {
        return ((d.result && d.result.items) || []).map(gisItem).filter(function (x) { return x && x.label; });
      });
    },
    reverse: function (lat, lon, o) {
      var url = 'https://catalog.api.2gis.com/3.0/items/geocode?lon=' + lon + '&lat=' + lat +
        '&fields=items.point&key=' + encodeURIComponent(cfg.keys.twogis);
      return getJson(url, o && o.signal).then(function (d) {
        var it = ((d.result && d.result.items) || []).map(gisItem).filter(Boolean)[0];
        return it ? { label: it.label, sub: it.sub, lat: lat, lon: lon } : null;
      });
    },
  };

  var PROVIDERS = { photon: photon, nominatim: nominatim, twogis: twogis };

  function chain() {
    var names = [cfg.provider || 'photon'];
    if (cfg.fallback && cfg.fallback !== names[0]) names.push(cfg.fallback);
    return names.filter(function (n) {
      return PROVIDERS[n] && (n !== 'twogis' || (cfg.keys && cfg.keys.twogis));
    });
  }

  /* Пробуем провайдеров по очереди: ошибка или пустой ответ ведёт к следующему */
  function run(method, args) {
    var names = chain();
    var i = 0;
    function next(lastErr) {
      if (i >= names.length) return lastErr ? Promise.reject(lastErr) : Promise.resolve(method === 'search' ? [] : null);
      var p = PROVIDERS[names[i++]];
      return p[method].apply(p, args).then(function (res) {
        var empty = method === 'search' ? !res.length : !res;
        return empty ? next(null) : res;
      }, next);
    }
    return next(null);
  }

  window.Geocoder = {
    search: function (q, o) { return run('search', [q, o]); },
    reverse: function (lat, lon, o) { return run('reverse', [lat, lon, o]); },
  };
})();
