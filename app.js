(function () {
  'use strict';
  var C = window.SITE_CONFIG;
  var G = window.Geocoder;
  var T = window.Tariffs;
  var Z = window.ZONES;
  var M = null;          /* карта грузится лениво, при открытии экрана заказа */
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var desk = window.matchMedia('(min-width: 1024px)');
  document.documentElement.classList.add('js');
  if (reduce) document.documentElement.classList.add('rm');

  var vib = function (ms) { try { if (navigator.vibrate) navigator.vibrate(ms || 10); } catch (e) { /* не поддерживается */ } };
  var nb = '\u00a0';
  var fmt = function (n) { return Math.round(n).toLocaleString('ru-RU') + nb + 'сом'; };

  /* ---------- контакты, тексты, флаги ---------- */
  $$('[data-tel]').forEach(function (a) { a.href = 'tel:' + C.PHONE; });
  $$('[data-phone-text]').forEach(function (e) { e.textContent = C.PHONE_DISPLAY; });
  if (!C.SHOW_PRICES) $$('[data-price-only]').forEach(function (e) { e.hidden = true; });
  if (C.WAIT_TEXT) $('#faq-wait').textContent = C.WAIT_TEXT;
  if (C.PAYMENT_TEXT) $('#faq-pay').textContent = C.PAYMENT_TEXT;

  $$('[data-fmt]').forEach(function (e) { e.textContent = fmt(C.TARIFFS[e.dataset.fmt]); });

  var W = C.WAITING;
  var waitText = 'Первые ' + W.freeMin + ' минут бесплатно, дальше с понедельника по четверг ' + W.monThu + ' сом в минуту, с пятницы по воскресенье ' + W.friSun + ' сом в минуту.';
  $('#faq-waiting').textContent = waitText;
  $('#base-wait').textContent = waitText;
  $('#base-city').textContent = fmt(C.TARIFFS.city);
  $('#base-cross').textContent = fmt(C.TARIFFS.cross);
  $('#base-airport').textContent = C.TARIFFS.airport == null ? T.ASK : fmt(C.TARIFFS.airport);
  var cardVals = {};
  $$('#tcards .tc').forEach(function (c) {
    cardVals[c.dataset.kind] = c;
    c.addEventListener('click', function () {
      var both = S.from.lat != null && S.to.lat != null;
      if (both && T.calc(S.from, S.to, true).kind !== 'wait') {
        /* маршрут уже отмечен: цена считается по нему, карточку не переключаем */
        c.classList.remove('nope'); void c.offsetWidth; c.classList.add('nope');
        say('Цена посчитана по маршруту на карте');
        return;
      }
      S.manual = S.manual === c.dataset.kind ? null : c.dataset.kind;
      if (navigator.vibrate) navigator.vibrate(8);
      refresh();
    });
  });
  cardVals.city.querySelector('[data-val]').textContent = fmt(C.TARIFFS.city);
  cardVals.cross.querySelector('[data-val]').textContent = fmt(C.TARIFFS.cross);
  if (C.TARIFFS.airport != null) cardVals.airport.querySelector('[data-val]').textContent = fmt(C.TARIFFS.airport);

  /* ---------- состояние формы ---------- */
  var S = {
    from: { text: '', lat: null, lon: null },
    to: { text: '', lat: null, lon: null },
    when: 'now', day: 'today', time: '', touchedWhen: false,
    manual: null,   /* тариф, выбранный нажатием на карточку (без карты) */
  };
  var typing = false;
  /* если обе точки не отмечены, а человек нажал карточку тарифа, берём его выбор */
  var MANUAL = {
    city: function () { return { kind: 'city', price: C.TARIFFS.city, label: 'По городу', hint: 'Адрес можно не указывать, диспетчер уточнит', place: null, manual: true }; },
    cross: function () { return { kind: 'cross', price: C.TARIFFS.cross, label: 'Через весь город', hint: 'Адрес можно не указывать, диспетчер уточнит', place: null, manual: true }; },
    suburb: function () { return { kind: 'unknown', price: null, label: 'За город', hint: 'Цену по району назовёт диспетчер', place: null, manual: true }; },
    airport: function () { return { kind: 'airport', price: C.TARIFFS.airport == null ? null : C.TARIFFS.airport, label: 'Аэропорт Манас', hint: 'Цену уточнит диспетчер', place: null, manual: true }; },
  };
  function calcCur(final) {
    var c = T.calc(S.from, S.to, final);
    if (S.from.lat != null && S.to.lat != null && c.kind !== 'wait') S.manual = null;   /* маршрут на карте важнее */
    else if (S.manual && c.kind === 'wait') c = MANUAL[S.manual]();
    return c;
  }
  var cur = calcCur(true);

  function mapLink(p) {
    return C.MAP_LINK.replace('{lon}', p.lon.toFixed(6)).replace('{lat}', p.lat.toFixed(6));
  }
  /* ---------- маршрут по дорогам (routing.js) ---------- */
  var RT = null;   /* { key, res }: res есть только если сервер маршрутов ответил */
  function fmtKm(km) { return (Math.round(km * 10) / 10).toFixed(1).replace('.', ',') + ' км'; }
  function fmtMin(m) { return '~' + Math.max(1, Math.round(m)) + ' мин'; }
  function ptKey() { return S.from.lat == null || S.to.lat == null ? '' : [S.from.lat, S.from.lon, S.to.lat, S.to.lon].join(); }
  function realRoute() { return !!(RT && RT.res && RT.key === ptKey()); }
  function pointText(p) { return p.text || (p.lat != null ? 'точка на карте' : ''); }

  function buildMessage() {
    var any = pointText(S.from) || pointText(S.to) || S.touchedWhen || S.manual;
    var head = 'Здравствуйте, нужен трезвый водитель';
    if (!any) return head;
    var L = [head + '.'];
    if (pointText(S.from)) L.push('Откуда: ' + pointText(S.from));
    if (S.from.lat != null) L.push('Карта: ' + mapLink(S.from));
    if (pointText(S.to)) L.push('Куда: ' + pointText(S.to));
    if (S.to.lat != null) L.push('Карта: ' + mapLink(S.to));
    if (realRoute()) L.push('Маршрут: около ' + fmtKm(RT.res.km));
    if (cur.manual && !pointText(S.from)) L.push('Адрес: скажу диспетчеру');
    var when = 'сейчас';
    if (S.when === 'later') {
      var day = S.day === 'tomorrow' ? 'завтра' : 'сегодня';
      when = S.time ? day + ' к ' + S.time : day + ', время уточню';
    }
    L.push('Когда: ' + when);
    if (C.SHOW_PRICES && cur.kind !== 'wait') {
      L.push('Тариф: ' + (cur.label || 'За город') + ', ' + (cur.price != null ? fmt(cur.price) : T.ASK));
    }
    return L.join('\n').replace(/\u00a0/g, ' ');
  }
  function waUrl() { return 'https://wa.me/' + C.WHATSAPP + '?text=' + encodeURIComponent(buildMessage()); }

  /* ---------- цена: карточки, число, подпись ---------- */
  var priceVal = $('#price-val'), priceHint = $('#price-hint'), priceLabel = $('#price-label');
  var priceRoute = $('#price-route');
  var shown = null, tween = 0;

  function setNumber(v) {
    cancelAnimationFrame(tween);
    if (v == null) { shown = null; return; }
    var from = shown == null ? 0 : shown;
    if (reduce || from === v) { shown = v; priceVal.textContent = fmt(v); return; }
    var t0 = performance.now(), dur = 600;
    (function step(t) {
      var k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3);
      priceVal.textContent = fmt(from + (v - from) * e);
      if (k < 1) tween = requestAnimationFrame(step); else shown = v;
    })(t0);
  }
  function fade(el, text) {
    if (el.textContent === text) return;
    if (reduce) { el.textContent = text; return; }
    el.classList.add('out');
    setTimeout(function () { el.textContent = text; el.classList.remove('out'); }, 140);
  }

  function renderPrice() {
    if (!C.SHOW_PRICES) return;
    var k = cur.kind === 'unknown' ? 'suburb' : cur.kind;
    Object.keys(cardVals).forEach(function (kk) {
      var c = cardVals[kk], on = kk === k;
      if (on) c.setAttribute('aria-current', 'true'); else c.removeAttribute('aria-current');
      c.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    fade(cardVals.suburb.querySelector('[data-val]'), cur.kind === 'suburb' ? fmt(cur.price) : cur.kind === 'unknown' ? 'уточним' : 'по прайсу');
    fade(cardVals.airport.querySelector('[data-val]'), C.TARIFFS.airport == null ? 'уточним' : fmt(C.TARIFFS.airport));
    var sel = cardVals[k];
    if (sel && sel.parentNode.scrollWidth > sel.parentNode.clientWidth) {
      sel.parentNode.scrollTo({ left: Math.max(0, sel.offsetLeft - sel.parentNode.firstElementChild.offsetLeft), behavior: reduce ? 'auto' : 'smooth' });
    }
    fade(priceLabel, cur.label || 'Стоимость');
    if (cur.price != null) { setNumber(cur.price); }
    else {
      cancelAnimationFrame(tween); shown = null;
      priceVal.textContent = cur.kind === 'wait' ? '\u2026' : 'уточнит диспетчер';
    }
    priceVal.classList.toggle('ask', cur.price == null && cur.kind !== 'wait');
    fade(priceHint, cur.hint);
    if (priceRoute) {
      var rr = realRoute();
      priceRoute.hidden = !rr;
      if (rr) priceRoute.textContent = fmtKm(RT.res.km) + ' \u00b7 ' + fmtMin(RT.res.min);
    }
  }

  var routeBox = $('.route');
  function refresh() {
    cur = calcCur(!typing);
    var url = waUrl();
    $$('[data-wa]').forEach(function (a) { a.href = url; });
    renderPrice();
    routeBox.classList.toggle('drawn', S.from.lat != null && S.to.lat != null);
  }
  window.__order = {
    message: buildMessage, url: waUrl, state: S, calc: function () { return cur; },
    setPoint: function (k, p) { setPoint(k, p, 'pick'); }, tariffs: T,
  };

  /* ---------- точки: поля, карта, булавка ---------- */
  var fromInput = $('#from'), toInput = $('#to');
  var inputs = { from: fromInput, to: toInput };
  var doneBtn = $('#done');
  var picking = 'from';

  /* автоподтверждение: карту отпустили и 1,6 с не трогают = как нажать «Готово».
     Полоска на кнопке показывает отсчёт; любое касание карты или поля его сбрасывает. */
  var AUTO_MS = 1600, autoT = null;
  function autoCancel() { clearTimeout(autoT); autoT = null; doneBtn.classList.remove('auto'); }
  function autoArm() {
    autoCancel();
    if (!picking || doneBtn.hidden) return;
    void doneBtn.offsetWidth;
    doneBtn.style.setProperty('--auto-ms', AUTO_MS + 'ms');
    doneBtn.classList.add('auto');
    autoT = setTimeout(function () { autoT = null; if (picking && !doneBtn.hidden) { vib(8); confirmPick(); } else autoCancel(); }, AUTO_MS);
  }
  function setPicking(k) {
    autoCancel();
    picking = k;
    if (M) M.setPicking(k);
    updateDone();
  }
  function updateDone() {
    doneBtn.hidden = !(picking && S[picking].lat != null);
  }

  var routeHow = '';
  function fitNow() {
    if (!M) return;
    if (realRoute()) M.fit(RT.res.coords.map(function (c) { return { lat: c[0], lon: c[1] }; }));
    else M.fit([S.from, S.to]);
  }
  /* маршрут по дорогам: пока точки меняются или булавку двигают, ничего не запрашиваем (пауза в routing.js),
     старый запрос отменяется; пока ждём ответ или если серверы молчат, рисуется прямая пунктирная линия */
  function syncRoute(how) {
    if (!M) return;
    var k = ptKey(), R = window.Routing;
    if (!k) { if (R) R.cancel(); RT = null; M.drawRoute(null); refresh(); return; }
    if (RT && RT.key === k) return;
    RT = null; routeHow = how || '';
    M.drawRoute(null);
    if (!R || !R.enabled) { RT = { key: k, res: null }; return; }
    R.get({ lat: S.from.lat, lon: S.from.lon }, { lat: S.to.lat, lon: S.to.lon }).then(function (res) {
      if (res === 'stale' || ptKey() !== k) return;
      RT = { key: k, res: res };
      if (res) {
        M.drawRoute(res.coords);
        if (routeHow !== 'pin' && routeHow !== 'tapfit') fitNow();
      }
      refresh();
    });
  }

  var lastKey = '';
  function setPoint(key, p, how) {
    S[key] = { text: p.text || '', lat: p.lat, lon: p.lon };
    inputs[key].value = S[key].text;
    if (M) {
      M.setPoint(key === 'from' ? 'a' : 'b', p.lat != null ? p : null);
      var A = S.from, B = S.to;
      syncRoute(how);
      if (A.lat != null && B.lat != null) {
        M.clearPlace();
        var k2 = [A.lat, A.lon, B.lat, B.lon].join();
        if (how !== 'pin' && how !== 'tapfit' && k2 !== lastKey) M.fit([A, B]);
        lastKey = k2;
      } else {
        lastKey = '';
        if (how === 'pick' || how === 'locate') M.centerOn(p, 15);
      }
    }
    refresh();
    if (how === 'pick') {
      setPicking(key === 'from' && S.to.lat == null ? 'to' : null);
      if (!desk.matches) sheetTo('half');
    } else updateDone();
  }

  /* адрес под булавкой */
  /* у «откуда» и «куда» свои таймер и запрос: новый поиск B не отменяет поиск адреса A */
  var rev = { from: { t: null, c: null, seq: 0 }, to: { t: null, c: null, seq: 0 } };
  function reverse(key, lat, lon) {
    var R = rev[key];
    clearTimeout(R.t);
    if (R.c) R.c.abort();
    var my = ++R.seq;
    var inp = inputs[key];
    inp.value = ''; inp.placeholder = 'Ищем адрес';
    R.t = setTimeout(function () {
      R.c = window.AbortController ? new AbortController() : null;
      G.reverse(lat, lon, { signal: R.c && R.c.signal }).then(function (r) {
        if (my !== R.seq) return;
        inp.placeholder = 'Адрес или место';
        var text = r ? (r.sub ? r.label + ', ' + r.sub : r.label) : 'Точка на карте';
        S[key].text = text; inp.value = text; refresh();
      }, function (err) {
        if (my !== R.seq || (err && err.name === 'AbortError')) return;
        inp.placeholder = 'Адрес или место';
        S[key].text = 'Точка на карте'; inp.value = 'Точка на карте'; refresh();
      });
    }, 350);
  }
  function pinSet(key, ll, how) {
    setPoint(key, { text: '', lat: ll.lat, lon: ll.lon }, how || 'pin');
    reverse(key, ll.lat, ll.lon);
  }

  /* ---------- ленивая загрузка карты (Leaflet, плитки) ---------- */
  var mapPromise = null, mapReady = false;
  function loadScript(src) {
    return new Promise(function (ok, fail) {
      var s = document.createElement('script');
      s.src = src; s.onload = ok; s.onerror = fail;
      document.head.appendChild(s);
    });
  }
  function loadCss(href) {
    return new Promise(function (ok) {
      var l = document.createElement('link');
      l.rel = 'stylesheet'; l.href = href; l.onload = ok; l.onerror = ok;
      document.head.appendChild(l);
    });
  }
  function loadMap() {
    if (mapPromise) return mapPromise;
    var pc = document.createElement('link');
    pc.rel = 'preconnect'; pc.href = 'https://tile.openstreetmap.org'; pc.crossOrigin = '';
    document.head.appendChild(pc);
    mapPromise = Promise.all([loadCss('vendor/leaflet.css'), loadScript('vendor/leaflet.js')]).then(function () {
      return Promise.all([loadScript('routing.js').catch(function () {}), loadScript('map.js')]);
    }).then(function () {
      M = window.MapView || null;
      return M;
    }, function () { M = null; return null; });
    return mapPromise;
  }
  function mapStart() {
    if (mapReady) return;
    if (!M) { $('#pin').hidden = true; return; }
    mapReady = true;
    M.init($('#map'));
    M.on('pinset', function (kind, ll) { pinSet(kind, ll, 'pin'); updateDone(); autoArm(); });
    M.on('touchmap', autoCancel);
    M.on('tap', function (ll) {
      var key = picking || (S.from.lat != null ? 'to' : 'from');
      pinSet(key, ll, 'tapfit');
      if (picking) { M.centerOn(ll); updateDone(); autoArm(); } else setPicking(null);
      vib(8);
    });
    layoutMap();
    ['from', 'to'].forEach(function (k) { if (S[k].lat != null) M.setPoint(k === 'from' ? 'a' : 'b', S[k]); });
    syncRoute('open');
    M.setPicking(picking);
    M.invalidate();
    if (pendingPlace && S.from.lat == null && S.to.lat != null) M.showPlace(pendingPlace);
    else if (S.from.lat != null && S.to.lat != null) fitNow();
    pendingPlace = null;
  }
  var pendingPlace = null;

  /* ---------- шторка ---------- */
  var sheet = $('#sheet'), grab = $('#grab'), appEl = $('#order');
  var state = 'half', curY = 0, drag = null;
  function dims() {
    var H = sheet.offsetHeight, ah = appEl.offsetHeight;
    var peek = 156, end = $('#cta-end');
    var half = Math.min(end.offsetTop + end.offsetHeight + 44, Math.round(ah * 0.74));
    half = Math.max(half, peek + 120);
    return { H: H, ah: ah, vis: { peek: peek, half: half, full: H } };
  }
  function layoutMap() {
    if (!M || !appEl.offsetHeight) return;
    if (desk.matches) { M.setPinY(0); M.setPadBottom(function () { return 0; }); return; }
    var d = dims();
    M.setPinY(Math.round((d.ah - d.vis.half) / 2) + 8);
    M.setPadBottom(function () { return Math.min(d.H - curY, d.vis.half); });
  }
  function sheetTo(st, instant) {
    if (desk.matches || !appEl.offsetHeight) return;
    var d = dims();
    state = st;
    sheet.dataset.state = st;
    $('.map-wrap').style.setProperty('--vis', Math.min(d.vis[st], d.vis.half) + 'px');
    var y = d.H - d.vis[st];
    sheet.style.transition = (instant || reduce) ? 'none' : 'transform 420ms cubic-bezier(.22,1,.36,1)';
    sheet.style.transform = 'translate3d(0,' + y + 'px,0)';
    curY = y;
    layoutMap();
    if (st !== 'full') $('#sheet-body').scrollTop = 0;
  }
  grab.addEventListener('click', function () {
    if (drag && drag.moved) return;
    sheetTo(state === 'peek' ? 'half' : state === 'half' ? 'full' : 'half'); vib(8);
  });
  grab.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowUp') { e.preventDefault(); sheetTo(state === 'peek' ? 'half' : 'full'); }
    if (e.key === 'ArrowDown') { e.preventDefault(); sheetTo(state === 'full' ? 'half' : 'peek'); }
  });
  grab.addEventListener('pointerdown', function (e) {
    if (desk.matches) return;
    var d = dims();
    drag = { y0: e.clientY, s0: curY, last: e.clientY, lt: performance.now(), v: 0, moved: false, max: d.H - d.vis.peek };
    grab.setPointerCapture(e.pointerId);
    sheet.style.transition = 'none';
  });
  grab.addEventListener('pointermove', function (e) {
    if (!drag) return;
    var dy = e.clientY - drag.y0;
    if (Math.abs(dy) > 4) drag.moved = true;
    var y = Math.max(0, Math.min(drag.max, drag.s0 + dy));
    var now = performance.now();
    drag.v = (e.clientY - drag.last) / Math.max(1, now - drag.lt);
    drag.last = e.clientY; drag.lt = now;
    curY = y;
    sheet.style.transform = 'translate3d(0,' + y + 'px,0)';
  });
  function endDrag() {
    if (!drag) return;
    var d = dims(), vis = d.H - curY, moved = drag.moved, target = vis - drag.v * 160;
    var best = 'half', bd = 1e9;
    ['peek', 'half', 'full'].forEach(function (s) {
      var dist = Math.abs(d.vis[s] - target);
      if (dist < bd) { bd = dist; best = s; }
    });
    if (moved) { sheetTo(best); vib(8); }
    setTimeout(function () { drag = null; }, 0);
  }
  grab.addEventListener('pointerup', endDrag);
  grab.addEventListener('pointercancel', endDrag);

  /* ---------- «Я здесь» ---------- */
  var here = $('#here'), loc = $('#loc'), note = $('#geo-note');
  function say(t) { note.textContent = t; note.hidden = !t; }
  function locate(auto) {
    if (auto !== true) vib(10);
    if (!navigator.geolocation) { say('Браузер не умеет определять место. Введите адрес вручную.'); return; }
    var label = here.querySelector('span');
    here.disabled = true; loc.disabled = true; label.textContent = 'Ищем'; say('');
    if (M) M.radar(true);
    function stop() { here.disabled = false; loc.disabled = false; label.textContent = 'Я здесь'; if (M) M.radar(false); }
    navigator.geolocation.getCurrentPosition(function (pos) {
      stop();
      var lat = pos.coords.latitude, lon = pos.coords.longitude;
      setPicking('from');
      setPoint('from', { text: '', lat: lat, lon: lon }, 'locate');
      reverse('from', lat, lon);
    }, function (err) {
      stop();
      if (auto === true && M && S.from.lat == null) M.centerOn({ lat: C.MAP.center[0], lon: C.MAP.center[1] }, C.MAP.zoom);
      if (auto === true && err && err.code === 1) { say('Отметьте, откуда ехать: введите адрес или сдвиньте карту.'); return; }
      say(err && err.code === 1
        ? 'Доступ к месту запрещён. Введите адрес или сдвиньте карту.'
        : 'Не удалось определить место. Введите адрес или сдвиньте карту.');
    }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 });
  }
  here.addEventListener('click', function () { locate(); });
  loc.addEventListener('click', function () { locate(); });
  function confirmPick() {
    autoCancel();
    if (picking === 'from' && S.to.lat == null) { setPicking('to'); return; }
    setPicking(null);
    if (S.from.lat != null && S.to.lat != null && M) fitNow();
  }
  doneBtn.addEventListener('click', function () { vib(10); confirmPick(); });
  $('#to-pick').addEventListener('click', function () {
    vib(8);
    setPicking('to');
    if (!desk.matches) sheetTo('peek');
    if (S.to.lat != null && M) M.centerOn(S.to);
  });

  /* ---------- адресные поля: подсказки ---------- */
  function Combo(input, list, key) {
    var timer = null, ctrl = null, items = [], active = -1, cache = {};
    var seq = 0;

    function close() {
      list.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
      active = -1;
    }
    function setActive(i) {
      var opts = $$('[role=option]', list);
      opts.forEach(function (o, n) { o.setAttribute('aria-selected', n === i ? 'true' : 'false'); });
      active = i;
      if (i >= 0) {
        input.setAttribute('aria-activedescendant', opts[i].id);
        opts[i].scrollIntoView({ block: 'nearest' });
      } else input.removeAttribute('aria-activedescendant');
    }
    function pick(i) {
      var it = items[i];
      if (!it) return;
      var text = it.sub ? it.label + ', ' + it.sub : it.label;
      close();
      vib(10);
      setPoint(key, { text: text, lat: it.lat, lon: it.lon }, 'pick');
      input.blur();
    }
    function render() {
      list.innerHTML = '';
      items.forEach(function (it, i) {
        var li = document.createElement('li');
        li.id = list.id + '-' + i;
        li.setAttribute('role', 'option');
        li.setAttribute('aria-selected', 'false');
        var a = document.createElement('span'); a.className = 'sug-main'; a.textContent = it.label;
        li.appendChild(a);
        if (it.sub) { var b = document.createElement('span'); b.className = 'sug-sub'; b.textContent = it.sub; li.appendChild(b); }
        li.addEventListener('mousedown', function (e) { e.preventDefault(); pick(i); });
        list.appendChild(li);
      });
      list.hidden = !items.length;
      input.setAttribute('aria-expanded', items.length ? 'true' : 'false');
      active = -1;
    }
    function query(q) {
      if (cache[q]) { items = cache[q]; render(); return; }
      if (ctrl) ctrl.abort();
      ctrl = window.AbortController ? new AbortController() : null;
      var my = ++seq;
      G.search(q, { signal: ctrl && ctrl.signal }).then(function (res) {
        if (my !== seq) return;
        cache[q] = res; items = res; render();
      }, function (err) {
        if (err && err.name === 'AbortError') return;
        items = []; render();   /* не получилось: остаётся обычный текст */
      });
    }

    input.addEventListener('input', function () {
      var q = input.value.trim();
      rev[key].seq++; clearTimeout(rev[key].t);
      S[key] = { text: q, lat: null, lon: null };   /* текст изменён, координаты сбрасываем */
      if (M) { M.setPoint(key === 'from' ? 'a' : 'b', null); syncRoute(); lastKey = ''; }
      refresh(); updateDone();
      clearTimeout(timer);
      if (q.length < C.GEOCODER.minChars) { seq++; if (ctrl) ctrl.abort(); items = []; render(); return; }
      timer = setTimeout(function () { query(q); }, C.GEOCODER.debounceMs);
    });
    input.addEventListener('keydown', function (e) {
      var n = items.length;
      if (e.key === 'ArrowDown' && n) { e.preventDefault(); if (list.hidden) { list.hidden = false; input.setAttribute('aria-expanded', 'true'); } setActive((active + 1) % n); }
      else if (e.key === 'ArrowUp' && n) { e.preventDefault(); setActive((active - 1 + n) % n); }
      else if (e.key === 'Enter' && !list.hidden && n) { e.preventDefault(); pick(active >= 0 ? active : 0); }
      else if (e.key === 'Escape' && !list.hidden) { e.preventDefault(); close(); }
    });
    input.addEventListener('blur', function () { typing = false; refresh(); setTimeout(close, 120); });
    input.addEventListener('focus', function () {
      autoCancel();
      typing = true; refresh();
      setPicking(key);
      if (!desk.matches) sheetTo('full');
      if (items.length && input.value.trim().length >= C.GEOCODER.minChars) { list.hidden = false; input.setAttribute('aria-expanded', 'true'); }
    });
  }
  Combo(fromInput, $('#from-list'), 'from');
  Combo(toInput, $('#to-list'), 'to');

  /* ---------- когда ---------- */
  var laterWrap = $('#when-later');
  $$('input[name=when]').forEach(function (r) {
    r.addEventListener('change', function () {
      S.when = r.value; S.touchedWhen = true;
      laterWrap.hidden = S.when !== 'later';
      vib(8);
      refresh();
    });
  });
  $('#day').addEventListener('change', function (e) { S.day = e.target.value; refresh(); });
  $('#time').addEventListener('input', function (e) { S.time = e.target.value; refresh(); });

  /* ---------- WhatsApp: нажатие, «отправка», переход ---------- */
  var waMain = $('#wa-main');
  function openWa() {
    var url = waUrl();
    var w = window.open(url, '_blank');
    if (w) { try { w.opener = null; } catch (e) { /* нет доступа */ } } else window.location.href = url;
  }
  waMain.addEventListener('click', function (e) {
    e.preventDefault();
    vib(14);
    if (waMain.classList.contains('sending')) return;
    if (reduce) { openWa(); return; }
    waMain.classList.add('sending');
    setTimeout(openWa, 620);
    setTimeout(function () { waMain.classList.remove('sending'); }, 1500);
  });
  $('#order-form').addEventListener('submit', function (e) { e.preventDefault(); waMain.click(); });
  $$('[data-wa]').forEach(function (a) { if (a !== waMain) a.addEventListener('click', function () { vib(10); }); });

  /* ---------- тарифы по районам ---------- */
  var plist = $('#plist'), pq = $('#place-q'), pempty = $('#place-empty');
  plist.textContent = '';   /* статические строки для поисковиков заменяются теми же с обработчиками */
  var rows = [];
  function normQ(s) { return String(s || '').toLowerCase().replace(/ё/g, 'е'); }
  Z.PLACES.forEach(function (pl) {
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'prow';
    var has = pl.lat != null;
    b.setAttribute('aria-label', pl.n + ': отвезти ' + pl.d + ', забрать ' + pl.p + (has ? '. Показать на карте' : ''));
    if (!has) b.classList.add('nomap');
    var n = document.createElement('span'); n.className = 'pn'; n.textContent = pl.n;
    var d = document.createElement('span'); d.className = 'pv'; d.textContent = pl.d.toLocaleString('ru-RU');
    var p = document.createElement('span'); p.className = 'pv'; p.textContent = pl.p.toLocaleString('ru-RU');
    b.appendChild(n); b.appendChild(d); b.appendChild(p);
    b.addEventListener('click', function () {
      rows.forEach(function (r) { r.el.classList.remove('sel'); r.el.removeAttribute('aria-pressed'); });
      b.classList.add('sel'); b.setAttribute('aria-pressed', 'true');
      vib(8);
      openOrder({ place: pl });
    });
    plist.appendChild(b);
    rows.push({ el: b, pl: pl, key: normQ(pl.n + ' ' + pl.a.join(' ')) });
  });
  pq.addEventListener('input', function () {
    var q = normQ(pq.value.trim()), n = 0;
    rows.forEach(function (r) {
      var show = !q || r.key.indexOf(q) !== -1;
      r.el.hidden = !show; if (show) n++;
    });
    pempty.hidden = n > 0;
  });

  /* ---------- экран заказа поверх страницы ---------- */
  var ovl = $('#ovl'), closeBtn = $('#close'), hero = $('#hero');
  var isOpen = false, opener = null, firstOpen = true, hideT = 0;
  var inertEls = $$('header.top, main, footer, #bar');

  function setInert(on) {
    inertEls.forEach(function (e) { if (on) e.setAttribute('inert', ''); else e.removeAttribute('inert'); });
  }
  function afterShow() {
    if (desk.matches) { sheet.style.transform = ''; layoutMap(); }
    else sheetTo(state, true);
    if (M) M.invalidate();
  }
  function openOrder(o) {
    o = o || {};
    if (isOpen) return;
    isOpen = true;
    opener = document.activeElement;
    clearTimeout(hideT);
    ovl.hidden = false;
    document.documentElement.classList.add('lock');
    setInert(true);
    void ovl.offsetHeight;
    if (o.place) {
      var pl = o.place;
      pendingPlace = pl.lat != null ? pl : null;
      setPoint('to', { text: pl.n, lat: pl.lat, lon: pl.lon }, 'prefill');
      setPicking('from');
    }
    afterShow();
    try { history.pushState({ order: 1 }, '', location.pathname + location.search + '#order'); } catch (e) { /* file:// */ }
    requestAnimationFrame(function () {
      ovl.classList.add('open'); hero.classList.add('under');
    });
    vib(10);
    if (o.focus && inputs[o.focus]) inputs[o.focus].focus({ preventScroll: true });
    else closeBtn.focus({ preventScroll: true });
    loadMap().then(function () {
      if (!isOpen) return;
      mapStart();
      afterShow();
      if (pendingPlace && M && mapReady) { M.showPlace(pendingPlace); pendingPlace = null; }
    });
    if (firstOpen) {
      firstOpen = false;
      /* Нажали «Заказать»: сразу просим доступ к месту (браузер покажет запрос).
         Если доступ уже запрещён или его не дали, карта остаётся на центре города. */
      var ask = function () { if (S.from.lat == null) locate(true); };
      if (navigator.permissions && navigator.permissions.query) {
        navigator.permissions.query({ name: 'geolocation' }).then(function (r) {
          if (r.state !== 'denied') ask();
        }, ask);
      } else ask();
    }
  }
  function closeOrder() {
    if (!isOpen) return;
    isOpen = false;
    var ae = document.activeElement;
    if (ae && ae.blur && ovl.contains(ae)) ae.blur();
    ovl.classList.remove('open'); hero.classList.remove('under');
    document.documentElement.classList.remove('lock');
    setInert(false);
    if (opener && opener.focus && document.contains(opener)) opener.focus({ preventScroll: true });
    hideT = setTimeout(function () { if (!isOpen) ovl.hidden = true; }, reduce ? 0 : 520);
  }
  function backOrder() {
    if (history.state && history.state.order) history.back(); else closeOrder();
  }
  window.addEventListener('popstate', function () { if (isOpen) closeOrder(); });
  closeBtn.addEventListener('click', function () { vib(8); backOrder(); });
  document.addEventListener('keydown', function (e) {
    if (!isOpen) return;
    if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); backOrder(); return; }
    if (e.key === 'Tab') {
      var f = $$('button,a[href],input,select,textarea,[tabindex]:not([tabindex="-1"])', ovl).filter(function (x) {
        return !x.disabled && !x.hidden && x.offsetParent !== null && !x.closest('[hidden]');
      });
      if (!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if (!ovl.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });
  window.__ovl = { open: openOrder, close: backOrder, isOpen: function () { return isOpen; }, mapReady: function () { return mapReady; } };

  $$('[data-open-order]').forEach(function (b) {
    var warm = function () { loadMap(); };
    b.addEventListener('pointerenter', warm, { once: true });
    b.addEventListener('pointerdown', warm, { once: true });
    b.addEventListener('focus', warm, { once: true });
    b.addEventListener('click', function () { openOrder({ focus: b.dataset.focus || null }); });
  });

  /* ---------- схема зоны города (статичная, из тех же координат, что и карта) ---------- */
  (function drawZone() {
    var svg = $('#zone-svg'), P = Z.ZONE, W = 360, H = 320, pad = 28;
    if (!svg) return; /* схема заменена картинкой карты assets/zone-map-*.webp (tools/zone_map.py) */
    var minLa = 90, maxLa = -90, minLo = 180, maxLo = -180;
    P.forEach(function (p) { minLa = Math.min(minLa, p[0]); maxLa = Math.max(maxLa, p[0]); minLo = Math.min(minLo, p[1]); maxLo = Math.max(maxLo, p[1]); });
    var kx = Math.cos(((minLa + maxLa) / 2) * Math.PI / 180);
    var sc = Math.min((W - 2 * pad) / ((maxLo - minLo) * kx), (H - 2 * pad) / (maxLa - minLa));
    var ox = (W - (maxLo - minLo) * kx * sc) / 2, oy = (H - (maxLa - minLa) * sc) / 2;
    var X = function (lo) { return ox + (lo - minLo) * kx * sc; };
    var Y = function (la) { return oy + (maxLa - la) * sc; };
    var pts = P.map(function (p) { return X(p[1]).toFixed(1) + ',' + Y(p[0]).toFixed(1); }).join(' ');
    var A = [42.8762, 74.6118], B = [42.8425, 74.5875];
    var ax = X(A[1]), ay = Y(A[0]), bx = X(B[1]), by = Y(B[0]);
    var cx = (minLo + maxLo) / 2, cy = (minLa + maxLa) / 2;
    var lab = 'Город: ' + C.TARIFFS.city + ' сом';
    svg.innerHTML =
      '<polygon points="' + pts + '" fill="#e8a33d" fill-opacity=".08" stroke="#e8a33d" stroke-width="2" stroke-dasharray="2 7" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M' + ax.toFixed(1) + ' ' + ay.toFixed(1) + 'L' + bx.toFixed(1) + ' ' + by.toFixed(1) + '" stroke="#e8a33d" stroke-width="3" stroke-linecap="round" class="zline"/>' +
      '<circle cx="' + ax.toFixed(1) + '" cy="' + ay.toFixed(1) + '" r="9" fill="#e8a33d"/><text x="' + ax.toFixed(1) + '" y="' + (ay + 4).toFixed(1) + '" text-anchor="middle" font-size="11" fill="#1c1406">A</text>' +
      '<rect x="' + (bx - 9).toFixed(1) + '" y="' + (by - 9).toFixed(1) + '" width="18" height="18" rx="5" fill="#efe9de"/><text x="' + bx.toFixed(1) + '" y="' + (by + 4).toFixed(1) + '" text-anchor="middle" font-size="11" fill="#161513">B</text>' +
      (C.SHOW_PRICES ? '<g><rect x="' + (X(cx) - 56).toFixed(1) + '" y="' + (Y(cy) + 34).toFixed(1) + '" width="112" height="26" rx="6" fill="#161513" fill-opacity=".85" stroke="#efe9de" stroke-opacity=".1"/><text x="' + (X(cx)).toFixed(1) + '" y="' + (Y(cy) + 52).toFixed(1) + '" text-anchor="middle" font-size="12" fill="#e8a33d">' + lab + '</text></g>' : '');
  })();

  /* ---------- нижняя панель, появление ---------- */
  var bar = $('#bar');
  var revealEls = $$('[data-reveal], [data-reveal-line]');
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(function (es) {
      bar.classList.toggle('show', !es[0].isIntersecting);
    }, { threshold: 0.05 }).observe(hero);
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } });
    }, { threshold: 0.2, rootMargin: '0px 0px -8% 0px' });
    revealEls.forEach(function (e) { io.observe(e); });
  } else {
    revealEls.forEach(function (e) { e.classList.add('in'); });
    bar.classList.add('show');
  }
  setTimeout(function () { hero.classList.add('in'); }, 80);

  /* ---------- запуск ---------- */
  if (window.ResizeObserver) {
    new ResizeObserver(function () {
      if (!isOpen || !appEl.offsetHeight) return;
      if (M) M.invalidate();
      if (desk.matches) { sheet.style.transform = ''; layoutMap(); } else sheetTo(state, true);
    }).observe(appEl);
  }
  if (desk.addEventListener) desk.addEventListener('change', function () { if (M && isOpen) M.invalidate(); });

  var floatEl = $('.sheet-float'), mapWrapEl = $('.map-wrap');
  function placeFloat() { (desk.matches ? mapWrapEl : sheet).appendChild(floatEl); }
  placeFloat();
  if (desk.addEventListener) desk.addEventListener('change', placeFloat);

  setPicking('from');
  refresh();
})();
