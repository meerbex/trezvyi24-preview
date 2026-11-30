/*
  Карта на Leaflet: тёмная подложка CARTO (OSM), зона города, маркеры A и B, маршрут, булавка по центру.
  Плитки рисуются в canvas с лёгким тёплым оттенком под палитру сайта.
  Наружу отдаёт window.MapView.
*/
(function () {
  'use strict';
  var C = window.SITE_CONFIG, Z = window.ZONES, L = window.L;
  if (!L) { window.MapView = null; return; }

  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var map, pinEl, pinLetter, pinY = 0, picking = null, handlers = {};
  var markers = { a: null, b: null }, route = null, zoneLabel = null, placeLayer = null, radarEl = null;
  var userMoving = false;
  var padBottom = function () { return 0; };

  function emit(name, a, b) { (handlers[name] || []).forEach(function (f) { f(a, b); }); }

  /* плитки OSM рисуются в canvas и перекрашиваются в тёмную тёплую палитру сайта.
     canvas не считается картинкой для LCP, а перекраска идёт по пикселям, без CSS-фильтров */
  var Tiles = L.GridLayer.extend({
    createTile: function (coords, done) {
      var size = this.getTileSize();
      var t = document.createElement('canvas');
      t.width = size.x; t.height = size.y;
      t.setAttribute('role', 'presentation');
      var url = L.Util.template(C.MAP.tiles, { z: coords.z, x: coords.x, y: coords.y });
      fetch(url, { mode: 'cors' }).then(function (r) {
        if (!r.ok) throw new Error('tile ' + r.status);
        return r.blob();
      }).then(function (b) { return createImageBitmap(b); }).then(function (bmp) {
        var ctx = t.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(bmp, 0, 0, t.width, t.height);
        if (bmp.close) bmp.close();
        var img = ctx.getImageData(0, 0, t.width, t.height), d = img.data;
        for (var i = 0; i < d.length; i += 4) {
          var lum = 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2];
          var v = 14 + (255 - lum) * 0.5;      /* инверсия: суша темнее, подписи светлее */
          d[i] = v * 1.04; d[i + 1] = v * 0.98; d[i + 2] = v * 0.9;
        }
        ctx.putImageData(img, 0, 0);
        done(null, t);
      }).catch(function (e) { done(e, t); });
      return t;
    }
  });

  function icon(cls, html, size) {
    return L.divIcon({ className: 'mk ' + cls, html: html, iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
  }

  function init(el) {
    map = L.map(el, {
      zoomControl: false, attributionControl: true,
      center: C.MAP.center, zoom: C.MAP.zoom, minZoom: 8, maxZoom: 17,
      zoomSnap: 0.5, zoomDelta: 1, scrollWheelZoom: false, doubleClickZoom: true,
      worldCopyJump: false, zoomAnimation: !reduce, fadeAnimation: !reduce, markerZoomAnimation: !reduce,
      bounceAtZoomLimits: false,
    });
    var wide = window.matchMedia('(min-width: 1024px)').matches;
    map.attributionControl.setPrefix('');
    L.control.zoom({ position: 'topright', zoomInTitle: 'Приблизить', zoomOutTitle: 'Отдалить' }).addTo(map);
    /* на телефоне низ карты закрыт шторкой: подпись авторства уходит наверх под кнопки масштаба */
    map.attributionControl.remove();
    map.attributionControl.setPosition(wide ? 'bottomright' : 'bottomleft');
    map.attributionControl.addTo(map);
    new Tiles({ attribution: C.MAP.attribution, minZoom: 8, maxZoom: 17, keepBuffer: 1, updateWhenIdle: true, updateWhenZooming: false }).addTo(map);

    /* красная зона trez.kg, в нашем стиле: янтарный пунктир и тонкая заливка */
    L.polygon(Z.ZONE, { color: '#e8a33d', weight: 2, opacity: 0.9, dashArray: '2 7', lineCap: 'round', fillColor: '#e8a33d', fillOpacity: 0.07, interactive: false, className: 'zone' }).addTo(map);
    var cityLabel = 'Город: ' + C.TARIFFS.city + ' сом';
    zoneLabel = L.marker([42.8815, 74.606], {
      interactive: false, keyboard: false,
      icon: L.divIcon({ className: 'zlabel', html: '<span>' + cityLabel + '</span>', iconSize: [120, 24], iconAnchor: [60, 12] })
    }).addTo(map);

    pinEl = document.getElementById('pin');
    pinLetter = document.getElementById('pin-letter');

    map.on('dragstart', function () { userMoving = true; pinEl.classList.add('lift'); emit('touchmap'); });
    map.on('moveend', function () {
      if (!userMoving) return;
      userMoving = false;
      pinEl.classList.remove('lift');
      if (picking) emit('pinset', picking, pinLatLng());
    });
    var tapT = null;
    map.on('click', function (e) {
      var ll = { lat: e.latlng.lat, lon: e.latlng.lng };
      clearTimeout(tapT);
      tapT = setTimeout(function () { emit('tap', ll); }, 260);
    });
    map.on('dblclick zoomstart', function () { clearTimeout(tapT); emit('touchmap'); });
    return map;
  }

  function pinLatLng() {
    var s = map.getSize();
    var ll = map.containerPointToLatLng(L.point(s.x / 2, pinY || s.y / 2));
    return { lat: ll.lat, lon: ll.lng };
  }

  /* булавка стоит на фиксированной высоте экрана: центр видимой карты над шторкой */
  function setPinY(y) {
    pinY = y;
    if (pinEl) pinEl.style.setProperty('--pin-y', y ? y + 'px' : '50%');
  }

  function setPicking(kind) {
    picking = kind;
    if (!pinEl) return;
    pinEl.hidden = !kind;
    pinEl.dataset.end = kind || '';
    if (kind) {
      pinLetter.textContent = kind === 'to' ? 'B' : 'A';
      pinEl.classList.remove('drop');
      void pinEl.offsetWidth;
      pinEl.classList.add('drop');
    }
    refreshMarkers();
  }

  var pts = { a: null, b: null };
  function refreshMarkers() {
    ['a', 'b'].forEach(function (k) {
      var p = pts[k];
      var hide = !p || (picking === (k === 'a' ? 'from' : 'to'));
      if (hide) {
        if (markers[k]) { map.removeLayer(markers[k]); markers[k] = null; }
        return;
      }
      var ll = [p.lat, p.lon];
      if (markers[k]) { markers[k].setLatLng(ll); return; }
      markers[k] = L.marker(ll, {
        keyboard: false, interactive: false,
        icon: icon(k === 'a' ? 'mk-a' : 'mk-b', '<span class="mk-in"><b>' + k.toUpperCase() + '</b></span>', 32)
      }).addTo(map);
    });
  }

  function setPoint(k, p) { pts[k] = p && p.lat != null ? { lat: p.lat, lon: p.lon } : null; refreshMarkers(); }

  /* geom: [[lat, lon], ...] по дорогам, или null: прямая пунктирная линия A-B.
     Дорога: янтарная линия на тёмной подложке-обводке, рисуется от A к B (stroke-dashoffset) */
  function animate(layer, ms) {
    var path = layer.getElement();
    if (!path || reduce || !path.getTotalLength) return;
    var len = path.getTotalLength();
    path.style.strokeDasharray = len + ' ' + len;
    path.style.strokeDashoffset = len;
    void path.getBoundingClientRect();
    path.style.transition = 'stroke-dashoffset ' + ms + 'ms cubic-bezier(.22,1,.36,1)';
    path.style.strokeDashoffset = 0;
    setTimeout(function () { path.style.strokeDasharray = ''; path.style.transition = ''; }, ms + 100);
  }
  function drawRoute(geom) {
    if (route) { map.removeLayer(route); route = null; }
    /* подпись зоны прячем, пока показан маршрут: она налезает на маркеры */
    if (zoneLabel) zoneLabel.setOpacity(pts.a && pts.b ? 0 : 1);
    if (!pts.a || !pts.b) return;
    var g = L.featureGroup().addTo(map);
    var base = { lineCap: 'round', lineJoin: 'round', interactive: false };
    if (geom && geom.length > 1) {
      var casing = L.polyline(geom, L.extend({ color: '#0f0e0d', weight: 9, opacity: 0.92, className: 'route-casing' }, base)).addTo(g);
      var line = L.polyline(geom, L.extend({ color: '#e8a33d', weight: 5, opacity: 1, className: 'route-line' }, base)).addTo(g);
      animate(casing, 700); animate(line, 700);
    } else {
      L.polyline([[pts.a.lat, pts.a.lon], [pts.b.lat, pts.b.lon]], L.extend({ color: '#e8a33d', weight: 3, opacity: 1, dashArray: '2 8', className: 'route-line route-straight' }, base)).addTo(g);
    }
    route = g;
  }

  /* вписать точки: сверху запас под плашки, снизу под шторку */
  function fit(list) {
    var ll = list.filter(Boolean).map(function (p) { return [p.lat, p.lon]; });
    if (!ll.length) return;
    var bp = padBottom();
    var o = { paddingTopLeft: [48, 80], paddingBottomRight: [64, bp + 24], maxZoom: 15.5 };
    /* на телефоне нижний отступ равен высоте шторки: маршрут не прячется под ней */
    if (ll.length === 1) {
      centerOn({ lat: ll[0][0], lon: ll[0][1] }, 15);
      return;
    }
    var b = L.latLngBounds(ll);
    if (reduce) map.fitBounds(b, o); else map.flyToBounds(b, L.extend(o, { duration: 0.9, easeLinearity: 0.2 }));
  }

  /* поставить точку под булавку */
  function centerOn(p, zoom) {
    var z = zoom || map.getZoom();
    var s = map.getSize();
    var pt = map.project([p.lat, p.lon], z).add([0, s.y / 2 - (pinY || s.y / 2)]);
    var c = map.unproject(pt, z);
    if (reduce) map.setView(c, z, { animate: false }); else map.flyTo(c, z, { duration: 0.8, easeLinearity: 0.2 });
  }

  function showPlace(pl) {
    clearPlace();
    if (!pl || pl.lat == null) return;
    var g = L.layerGroup();
    L.circle([pl.lat, pl.lon], { radius: pl.r * 1000, color: '#efe9de', weight: 1.5, opacity: 0.7, dashArray: '4 6', fillColor: '#efe9de', fillOpacity: 0.06, interactive: false }).addTo(g);
    L.marker([pl.lat, pl.lon], {
      interactive: false, keyboard: false,
      icon: L.divIcon({ className: 'plabel', html: '<span class="mk-in"><i></i><em>' + pl.n + '</em></span>', iconSize: [10, 10], iconAnchor: [5, 5] })
    }).addTo(g);
    g.addTo(map);
    placeLayer = g;
    var b = L.latLng(pl.lat, pl.lon).toBounds(pl.r * 2000);
    var all = L.latLngBounds([[42.8465, 74.605]]).extend(b);
    var o = { paddingTopLeft: [32, 72], paddingBottomRight: [32, padBottom() + 24], maxZoom: 13 };
    if (reduce) map.fitBounds(all, o); else map.flyToBounds(all, L.extend(o, { duration: 0.9, easeLinearity: 0.2 }));
  }
  function clearPlace() { if (placeLayer) { map.removeLayer(placeLayer); placeLayer = null; } }

  function radar(on) {
    var wrap = document.querySelector('.map-wrap');
    if (!radarEl) {
      radarEl = document.createElement('div');
      radarEl.className = 'radar'; radarEl.setAttribute('aria-hidden', 'true');
      radarEl.innerHTML = '<i></i><i></i><i></i>';
      wrap.appendChild(radarEl);
    }
    radarEl.style.setProperty('--pin-y', pinY ? pinY + 'px' : '50%');
    radarEl.classList.toggle('on', !!on);
  }

  window.MapView = {
    init: init, setPinY: setPinY, setPicking: setPicking, pinLatLng: pinLatLng,
    setPoint: setPoint, drawRoute: drawRoute, fit: fit, centerOn: centerOn,
    showPlace: showPlace, clearPlace: clearPlace, radar: radar,
    setPadBottom: function (f) { padBottom = f; },
    invalidate: function () { if (map) map.invalidateSize({ animate: false }); },
    on: function (n, f) { (handlers[n] = handlers[n] || []).push(f); },
    get map() { return map; },
  };
})();
