/* DL24P Konsole – UI-Logik (USB-HID über WebHID) */
(function () {
  'use strict';
  const P = window.DL24;
  const $ = (id) => document.getElementById(id);
  // Übersetzungen (i18n/*.js); Texte nur über t() holen, damit der Sprachwechsel alles erfasst
  const I18N = window.I18N;
  const t = I18N.t;
  I18N.init();

  // label: Übersetzung unter series.<key>
  const SERIES = {
    voltage:  { unit: 'V',   color: '--c-voltage',  dec: 3 },
    current:  { unit: 'A',   color: '--c-current',  dec: 3 },
    power:    { unit: 'W',   color: '--c-power',    dec: 3 },
    capacity: { unit: 'mAh', color: '--c-capacity', dec: 1 },
    energy:   { unit: 'Wh',  color: '--c-energy',   dec: 3 },
    resistance: { unit: 'Ω', color: '--c-resistance', dec: 2 },
    tempMos:  { unit: '°C',  color: '--c-tempMos',  dec: 1 },
    tempEts:  { unit: '°C',  color: '--c-tempEts',  dec: 1 },
    tempCpu:  { unit: '°C',  color: '--c-tempCpu',  dec: 1 },
    fan:      { unit: 'RPM', color: '--c-fan',      dec: 0 },
  };
  Object.keys(SERIES).forEach((k) => Object.defineProperty(SERIES[k], 'label', { get: () => t(`series.${k}`) }));

  const state = {
    dev: null,          // HIDDevice
    demo: null,         // Demo-Simulator
    pollTimer: null,      // Messwerte
    settingsTimer: null,  // Einstellungen
    lastRx: 0,
    records: [],
    paused: false,
    settings: null,
    baseline: {},       // zuletzt vom Gerät gemeldete Einstellungen (gerundet)
    saving: false,
    pendingMode: null,  // Modus, in den gerade gewechselt wird
    modeCode: null,
    load: null,
    loadOnAt: 0,
    startSentAt: 0,     // Zeitpunkt des letzten „Test starten“ von dieser Seite
    stopSentAt: 0,      // Zeitpunkt des letzten „Test stoppen“ von dieser Seite
    test: null,         // laufender Test: { startAt, pauses: [{from, to, tempFrom, tempTo, sensor}], pause, maxMos, maxEts }
    pauseSpans: [],     // Übertemperatur-Pausen für das Diagramm: { from, to } (to = null, solange sie andauert)
    ambiguousEnd: null, // { test, at, hot }: Testende am Zeitlimit bei heißem MOSFET (evtl. doch eine Pause)
    maxCurrentWhileOn: 0,
    lastSettingsLog: null,
    lastRawSettings: null,
    lastUnknown: null,
    pending: { 3: 0, 5: 0 }, // offene eigene Abfragen je Antworttyp (03 Einstellungen, 05 Messwerte)
    foreign: 0,              // Antworten, die nicht von dieser Seite angefordert wurden
    foreignWarnAt: 0,
    tests: [],          // erfasste Tests (Testrahmen), siehe newTestRecord()
    testSeq: 0,
    starting: false,    // Start läuft (ggf. erst Zähler nullen)
    zeroedAt: 0,        // Zeitpunkt, zu dem die Zähler für den nächsten Start genullt wurden
  };

  // ---------- Hilfsfunktionen ----------
  function fmt(v, dec) {
    if (v == null || Number.isNaN(v)) return '–';
    if (v === Infinity) return '∞';
    return v.toLocaleString(I18N.locale(), { minimumFractionDigits: dec, maximumFractionDigits: dec });
  }
  const pad2 = (n) => String(n).padStart(2, '0');
  function fmtClock(sec) {
    return `${pad2(Math.floor(sec / 3600))}:${pad2(Math.floor(sec / 60) % 60)}:${pad2(sec % 60)}`;
  }
  /** Icon-Knopf umschalten: Symbol aus dem Sprite, Text als Tooltip und für Screenreader. */
  function setIconButton(btn, icon, label) {
    const use = btn.querySelector('use');
    if (use && use.getAttribute('href') !== '#i-' + icon) use.setAttribute('href', '#i-' + icon);
    btn.title = label;
    btn.setAttribute('aria-label', label);
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function log(msg, cls = 'info') {
    const el = $('log');
    const line = document.createElement('div');
    line.className = cls;
    line.textContent = `${new Date().toLocaleTimeString(I18N.locale())}  ${msg}`;
    el.appendChild(line);
    while (el.childNodes.length > 1000) el.removeChild(el.firstChild);
    el.scrollTop = el.scrollHeight;
    // Protokoll eingeklappt: neue Einträge (und Fehler) im Kopf anzeigen
    const card = $('cardLog');
    if (card && card.classList.contains('collapsed')) {
      logUnseen.n++;
      if (cls === 'err') logUnseen.err++;
      renderLogBadge();
    }
  }
  const logUnseen = { n: 0, err: 0 };
  function renderLogBadge() {
    const b = $('logBadge');
    b.hidden = !logUnseen.n;
    b.classList.toggle('err', logUnseen.err > 0);
    b.textContent = logUnseen.err ? t('logcard.badgeWarn', { n: logUnseen.err }) : t('logcard.badgeNew', { n: logUnseen.n });
    b.title = t('logcard.badgeTitle', { n: logUnseen.n });
  }

  // ---------- Sicherung im Browser (IndexedDB) ----------
  // Messpunkte, Tests und Pausen werden gesammelt alle 5 s gesichert und beim Öffnen der Seite
  // wiederhergestellt. Ein Neuladen, Absturz oder Schließen verliert so höchstens die letzten Sekunden.
  const store = (() => {
    let db = null, queue = [], dirty = false, failed = false;
    function open() {
      return new Promise((resolve) => {
        if (!('indexedDB' in window)) { resolve(null); return; }
        let rq;
        try { rq = indexedDB.open('dl24p', 1); } catch (e) { resolve(null); return; }
        rq.onupgradeneeded = () => {
          const d = rq.result;
          if (!d.objectStoreNames.contains('records')) d.createObjectStore('records', { keyPath: 't' });
          if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta');
        };
        rq.onsuccess = () => resolve(rq.result);
        rq.onerror = () => resolve(null);
        rq.onblocked = () => resolve(null);
      });
    }
    const done = (tx) => new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('IndexedDB'));
    });
    const req = (r) => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    /** Laufender Test ohne Verweis auf den Testdatensatz (nur die Nummer) */
    function activeSnapshot() {
      const a = state.test;
      if (!a) return null;
      const { rec, ...rest } = a;
      return { ...rest, recId: rec ? rec.id : null };
    }
    return {
      get ok() { return !!db; },
      async init() {
        db = await open();
        if (db && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
        return !!db;
      },
      add(rec) { if (db) queue.push(rec); },
      touch() { dirty = true; },
      async flush() {
        if (!db || (!queue.length && !dirty)) return;
        const recs = queue;
        queue = [];
        dirty = false;
        try {
          const tx = db.transaction(['records', 'meta'], 'readwrite');
          const rs = tx.objectStore('records');
          recs.forEach((r) => rs.put(r));
          const ms = tx.objectStore('meta');
          ms.put(state.tests, 'tests');
          ms.put(state.pauseSpans, 'pauseSpans');
          ms.put({ testSeq: state.testSeq, active: activeSnapshot(), savedAt: Date.now() }, 'session');
          await done(tx);
          failed = false;
        } catch (e) {
          queue = recs.concat(queue); // beim nächsten Mal erneut versuchen
          dirty = true;
          if (!failed) log(t('log.storeFailed', { msg: e.message || e }), 'err');
          failed = true;
        }
      },
      async load() {
        if (!db) return null;
        const tx = db.transaction(['records', 'meta'], 'readonly');
        const ms = tx.objectStore('meta');
        const [records, tests, pauseSpans, session] = await Promise.all([
          req(tx.objectStore('records').getAll()), req(ms.get('tests')), req(ms.get('pauseSpans')), req(ms.get('session')),
        ]);
        return { records: records || [], tests: tests || [], pauseSpans: pauseSpans || [], session: session || {} };
      },
      /** Messpunkte in den Zeitabschnitten [[von, bis], …] löschen (auch noch nicht gesicherte). */
      async removeParts(parts) {
        queue = queue.filter((r) => !parts.some(([a, b]) => r.t >= a && r.t <= b));
        dirty = true;
        if (!db) return;
        try {
          const tx = db.transaction(['records'], 'readwrite');
          const rs = tx.objectStore('records');
          parts.forEach(([a, b]) => rs.delete(IDBKeyRange.bound(a, b)));
          await done(tx);
        } catch (e) { log(t('log.storeFailed', { msg: e.message || e }), 'err'); }
      },
      async clear() {
        queue = [];
        dirty = false;
        if (!db) return;
        const tx = db.transaction(['records', 'meta'], 'readwrite');
        tx.objectStore('records').clear();
        tx.objectStore('meta').clear();
        await done(tx).catch(() => {});
      },
    };
  })();

  // ---------- Einklappbare Bereiche ----------
  document.querySelectorAll('.card.collapsible').forEach((card) => {
    const btn = card.querySelector('.collapse-btn');
    btn.addEventListener('click', () => {
      const open = card.classList.toggle('collapsed') === false;
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open && card.id === 'cardLog') {
        logUnseen.n = 0; logUnseen.err = 0;
        $('logBadge').hidden = true;
        $('log').scrollTop = $('log').scrollHeight;
      }
    });
  });

  // ---------- Status ----------
  /** kind: '', 'connecting', 'connected', 'demo'; key/params: Übersetzung des Statustexts */
  function setStatus(kind, key, params) {
    state.status = { kind, key, params };
    $('statusDot').className = 'status-dot ' + kind;
    $('statusText').textContent = t(key, params);
    const connected = kind === 'connected' || kind === 'demo';
    $('btnConnect').hidden = connected;
    $('btnDisconnect').hidden = !connected;
    $('btnConnect').disabled = kind === 'connecting' || !('hid' in navigator);
    $('btnDemo').disabled = connected || kind === 'connecting';
    document.querySelectorAll('.ctl').forEach((b) => (b.disabled = !connected));
    if (!connected) { state.load = null; updateToggle(); }
    updateDirty();
    updateDvDirty();
  }

  // ---------- Senden ----------
  let sendChain = Promise.resolve();

  /** Sendet einen 64-Byte-Report. label = null → nicht loggen (z. B. Abfragen). */
  function send(frame, label) {
    if (label) log(t('tx.line', { label, hex: P.toHex(P.trimmed(frame)) }), 'tx');
    const cmd = frame[3];
    if (cmd in state.pending) state.pending[cmd] = Math.min(state.pending[cmd] + 1, 3);
    if (state.demo) { state.demo.handle(frame); return Promise.resolve(); }
    if (!state.dev) return Promise.resolve();
    sendChain = sendChain.then(async () => {
      try {
        await state.dev.sendReport(0, frame);
      } catch (e) {
        log(t('log.sendFailed', { label: label ? ` (${label})` : '', msg: e.message }), 'err');
      }
    });
    return sendChain;
  }

  // ---------- Verbindung ----------
  async function connect() {
    if (!('hid' in navigator)) { $('hidWarning').hidden = false; return; }
    try {
      setStatus('connecting', 'status.choose');
      const devs = await navigator.hid.requestDevice({ filters: [{ vendorId: P.VID, productId: P.PID }] });
      if (!devs.length) { setStatus('', 'status.disconnected'); log(t('log.noDevice')); return; }
      await openDevice(devs[0]);
    } catch (e) {
      log(t('log.connectFailed', { msg: e.message }), 'err');
      setStatus('', 'status.disconnected');
    }
  }

  async function openDevice(dev) {
    if (state.dev) {
      // Nie zwei Abfrageschleifen bzw. Empfänger gleichzeitig
      stopPolling();
      state.dev.removeEventListener('inputreport', onInputReport);
    }
    setStatus('connecting', 'status.connecting', { name: dev.productName });
    if (!dev.opened) await dev.open();
    state.dev = dev;
    dev.addEventListener('inputreport', onInputReport);
    resetSession();
    setStatus('connected', 'status.connected', { name: dev.productName });
    log(t('log.connected', { name: dev.productName }), 'rx');
    await startPolling();
  }

  function onInputReport(e) {
    if (e.device !== state.dev) return;
    onReportBytes(new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength));
  }

  async function disconnect() {
    stopPolling();
    finishTest(R('reason.disconnected'));
    if (state.demo) {
      state.demo.stop();
      state.demo = null;
      log(t('log.demoEnded'));
    } else if (state.dev) {
      state.dev.removeEventListener('inputreport', onInputReport);
      try { await state.dev.close(); } catch (e) { /* ignorieren */ }
      state.dev = null;
      log(t('log.disconnected'));
    }
    sendChain = Promise.resolve();
    setStatus('', 'status.disconnected');
  }

  if ('hid' in navigator) {
    navigator.hid.addEventListener('disconnect', (e) => {
      if (e.device === state.dev) {
        log(t('log.unplugged'), 'err');
        stopPolling();
        finishTest(R('reason.unplugged'));
        state.dev.removeEventListener('inputreport', onInputReport);
        state.dev = null;
        setStatus('', 'status.disconnected');
      }
    });
  }

  // ---------- Einstellungen bearbeiten (ein Speichern-Knopf) ----------
  const FIELDS = [
    { id: 'inSet', key: 'setpoint', dec: 3 },
    { id: 'inCut', key: 'cutoff', dec: 2 },
    { id: 'inHour', key: 'hours', dec: 0 },
    { id: 'inMin', key: 'minutes', dec: 0 },
  ];
  const roundTo = (v, dec) => Math.round(v * 10 ** dec) / 10 ** dec;
  const inputValue = (f) => roundTo(parseFloat($(f.id).value), f.dec);

  function changedFields() {
    return FIELDS.filter((f) => state.baseline[f.key] !== undefined && inputValue(f) !== state.baseline[f.key]);
  }

  function updateDirty() {
    updatePresets();
    const changed = changedFields();
    FIELDS.forEach((f) => $(f.id).classList.toggle('dirty', changed.includes(f)));
    const canSave = changed.length > 0 && isConnected() && !state.saving;
    $('btnSave').disabled = !canSave;
    $('btnRevert').disabled = changed.length === 0 || state.saving;
    $('saveHint').textContent = state.saving ? t('control.saving')
      : changed.length ? t('control.unsaved', { n: changed.length }) : '';
  }

  function revert() {
    FIELDS.forEach((f) => {
      if (state.baseline[f.key] !== undefined) $(f.id).value = state.baseline[f.key].toFixed(f.dec);
    });
    updateDirty();
  }

  async function save() {
    const changed = changedFields();
    if (!changed.length) return;
    const info = modeInfo();
    const r = setpointRange(state.settings ? state.settings.modeCode : 0);
    // Harte Grenzen nur gegen unsinnige Eingaben; die Herstellerangabe wird nur gewarnt, nicht erzwungen
    const limits = { setpoint: [0, Infinity], cutoff: [0, MAX_VOLTAGE], hours: [0, 99], minutes: [0, 59] };
    const names = { setpoint: info.label, cutoff: t('control.cutoffName'), hours: t('control.hours'), minutes: t('control.minutes') };
    for (const f of changed) {
      const v = inputValue(f);
      const [min, max] = limits[f.key];
      if (!(v >= min && v <= max)) {
        const range = Number.isFinite(max) ? t('log.rangeTo', { min: fmt(min, 0), max: fmt(max, 0) }) : t('log.rangeOrMore', { min: fmt(min, 0) });
        log(t('log.invalid', { name: names[f.key], range }), 'err');
        $(f.id).focus();
        return;
      }
      if (f.key === 'setpoint' && (v < r.min - 1e-9 || v > r.max + 1e-9)) {
        const why = r.byPower ? t('log.whyPower', { pl: r.pl, at: r.known ? t('control.atU', { u: fmt(r.u, 2) }) : '' }) : t('log.whyRange');
        log(t('log.outOfSpec', { name: names.setpoint, v: fmt(v, 3), unit: info.unit, why }), 'err');
      }
    }
    state.saving = true;
    updateDirty();
    for (const f of changed) {
      const v = inputValue(f);
      if (f.key === 'setpoint') await send(P.build.setpoint(v), `${names.setpoint} ${v} ${info.unit}`);
      if (f.key === 'cutoff') await send(P.build.cutoff(v), t('tx.cutoff', { v }));
      if (f.key === 'hours') await send(P.build.timeHours(v), t('tx.hours', { v }));
      if (f.key === 'minutes') await send(P.build.timeMinutes(v), t('tx.minutes', { v }));
      await sleep(200);
    }
    // Rückmeldung abwarten: das Gerät meldet die neuen Werte über die Einstellungs-Abfrage
    await sleep(1500);
    state.saving = false;
    const notApplied = changedFields().filter((f) => changed.includes(f));
    if (notApplied.length) log(t('log.notApplied', { list: notApplied.map((f) => names[f.key]).join(', ') }), 'err');
    else log(t('log.saved'), 'rx');
    updateDirty();
  }

  function isConnected() { return !!(state.dev || state.demo); }

  function resetSession() {
    state.baseline = {};
    state.saving = false;
    state.pendingMode = null;
    state.settings = null;
    state.modeCode = null;
    state.load = null;
    if (state.test) finishTest(R('reason.newConnection'));
    state.ambiguousEnd = null;
    state.lastSettingsLog = null;
    state.lastRawSettings = null;
    state.lastUnknown = null;
    state.dvBaseline = {};
    state.settingsRaw = null;
    state.pending = { 3: 0, 5: 0 };
    state.foreign = 0;
    state.foreignWarnAt = 0;
  }

  // ---------- Abfrage ----------
  // Messwerte im gewählten Intervall, Einstellungen fest jede Sekunde (für schnelle Rückmeldung
  // beim Speichern und Moduswechsel). BW150 fragt beides abwechselnd alle 0,5 s ab.
  const SETTINGS_INTERVAL = 1000;
  const pollInterval = () => parseInt($('pollInterval').value, 10) || 1000;

  // Taktgeber in einem Worker: Timer im Hauptfenster drosselt Chrome in verdeckten Tabs
  // (nach einigen Minuten bis auf einmal pro Minute), Timer in Workern nicht.
  // Der Worker sendet nur „jetzt“; die Abfrage selbst läuft im Hauptfenster (WebHID gibt es nur dort).
  const ticker = (() => {
    const fns = {}, fallback = {};
    let worker = null;
    try {
      const src = 'const T={};onmessage=(e)=>{const{cmd,id,ms}=e.data;clearInterval(T[id]);delete T[id];'
        + 'if(cmd==="start")T[id]=setInterval(()=>postMessage(id),ms);};';
      worker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
      worker.onmessage = (e) => { if (fns[e.data]) fns[e.data](); };
      worker.onerror = () => { useFallback(); };
    } catch (e) { worker = null; }
    function useFallback() {
      if (!worker) return;
      worker.terminate();
      worker = null;
      log(t('log.tickerFallback'), 'err');
      Object.keys(fns).forEach((id) => { fallback[id] = setInterval(fns[id], fns[id].ms); });
    }
    return {
      get mode() { return worker ? 'worker' : 'main'; },
      every(id, ms, fn) {
        this.stop(id);
        fn.ms = ms;
        fns[id] = fn;
        if (worker) worker.postMessage({ cmd: 'start', id, ms });
        else fallback[id] = setInterval(fn, ms);
      },
      stop(id) {
        if (worker) worker.postMessage({ cmd: 'stop', id });
        clearInterval(fallback[id]);
        delete fallback[id];
        delete fns[id];
      },
    };
  })();

  async function startPolling() {
    stopPolling();
    if ($('optInit').checked) {
      for (let n = 1; n <= 10; n++) { await send(P.build.init(n)); await sleep(150); }
      log(t('log.initSent'));
    }
    const startedAt = Date.now();
    startValueTimer();
    ticker.every('settings', SETTINGS_INTERVAL, () => send(P.build.pollSettings()));
    state.settingsTimer = true;
    send(P.build.pollSettings());
    setTimeout(() => {
      if (state.pollTimer && state.lastRx < startedAt) {
        log(t('log.noAnswer'), 'err');
      }
    }, Math.max(3000, pollInterval() + 2000));
  }

  function startValueTimer() {
    ticker.every('values', pollInterval(), () => send(P.build.pollValues()));
    state.pollTimer = true;
    send(P.build.pollValues());
  }

  function stopPolling() {
    ticker.stop('values');
    ticker.stop('settings');
    state.pollTimer = null;
    state.settingsTimer = null;
  }

  // ---------- Empfangen ----------
  function onReportBytes(bytes) {
    const r = P.parseReport(bytes);
    if (!r) { log(t('log.rxUnknown', { hex: P.toHex(P.trimmed(bytes)) }), 'err'); return; }
    // Nur Antworten auf eigene Abfragen verarbeiten. Fragt ein anderes Programm (BW150) oder ein
    // zweiter Browser-Tab das Gerät ebenfalls ab, bekommt jeder Empfänger alle Antworten.
    const key = r.type === 'values' ? 5 : 3;
    if (state.pending[key] > 0) {
      state.pending[key]--;
    } else {
      state.foreign++;
      const now = Date.now();
      if (now - state.foreignWarnAt > 30000) {
        state.foreignWarnAt = now;
        log(t('log.foreign', { n: state.foreign }), 'err');
      }
      return;
    }
    if ($('optLogRx').checked) log(t(r.type === 'values' ? 'log.rxValues' : 'log.rxSettings', { hex: P.toHex(P.trimmed(bytes)) }), 'rx');
    if (r.type === 'values') onValues(r.data);
    else {
      state.settingsRaw = bytes.slice(0, 64);
      state.settingsSeq = (state.settingsSeq || 0) + 1;
      onSettings(r.data);
    }
  }

  function onValues(d) {
    const now = Date.now();
    state.lastValues = d;
    state.lastRx = now;

    // Laststatus verfolgen. Das Gerät meldet keinen eigenen Übertemperatur-Status (Mitschnitt usbdump7):
    // Bei Übertemperatur geht nur Byte 52 (Last) auf 0 und nach dem Abkühlen von selbst wieder auf 1.
    const recent = (ts) => ts && now - ts < pollInterval() + 3000;
    const tr = I18N.t; // 't' ist hier der laufende Test
    if (state.load === null && state.resume) resumeAfterReload(d, now);
    const t = state.test;
    if (t) {
      t.maxMos = Math.max(t.maxMos, d.tempMos);
      t.maxEts = Math.max(t.maxEts, d.tempEts);
    }
    let resumed = false;
    if (state.load === null && t && t.rec && t.rec.resumedAt === now) {
      state.load = d.load; // fortgesetzter Test: für diese Meldung keinen neuen anlegen
      resumed = true;
    }
    if (state.load !== null && d.load !== state.load) {
      const at = `U=${fmt(d.voltage, 3)} V, I=${fmt(d.current, 3)} A`;
      if (d.load) {
        const amb = state.ambiguousEnd;
        if (t && t.pause && !recent(state.startSentAt)) {
          resumeTest(d, now);
          resumed = true;
        } else if (!t && amb && !recent(state.startSentAt) && now - amb.at < 180000) {
          reviveTest(d, now, amb);
          resumed = true;
        } else {
          log(tr('log.loadOn', { at }), 'rx');
          if (t) finishTest(R('reason.restarted'));
        }
      } else if (recent(state.stopSentAt)) {
        log(tr('log.loadOff', { at }), 'rx');
        finishTest(R('reason.stopped'));
      } else {
        // Zuerst bekannte Endbedingungen prüfen: Läuft das Zeitlimit ab, während der MOSFET heiß ist,
        // ist das ein Testende und keine Übertemperatur-Pause.
        // OTP EXT bricht den Test ab (kein automatischer Neustart), OTP MOS pausiert ihn nur.
        const known = knownStopReason(d);
        const hot = overTempMos(d);
        const ext = known ? null : overTempExt(d);
        if (ext) {
          log(tr('log.otpExt', { temp: fmt(ext.temp, 1), limit: fmt(ext.limit, 0) }), 'err');
          state.pauseSpans.push({ from: now, to: now, sensor: 'EXT', abort: true });
          finishTest(R('reason.otpExt'));
          // War gleichzeitig der MOSFET heiß und startet das Gerät gleich wieder, war es doch OTP MOS
          if (hot && t) state.ambiguousEnd = { test: t, at: now, hot };
        } else if (hot && t && !known) {
          pauseTest(d, now, hot);
        } else {
          log(tr('log.loadOff', { at }), 'err');
          if (state.maxCurrentWhileOn < 0.001) {
            log(tr('log.noCurrent'), 'info');
          }
          finishTest(known || R('reason.byDevice'));
          // Zeitlimit fast erreicht UND heiß: nicht eindeutig. Startet das Gerät gleich von selbst
          // wieder, war es doch eine Übertemperatur-Pause (siehe reviveTest).
          if (known && hot && t) state.ambiguousEnd = { test: t, at: now, hot };
        }
      }
    }
    if (d.load && !state.load && !resumed) {
      // Startzeit: eigener Startbefehl, wenn er zu dieser Meldung passt, sonst Empfangszeitpunkt
      // (bei Start am Gerät also höchstens ein Messintervall zu spät).
      const startAt = recent(state.startSentAt) ? state.startSentAt : now;
      state.loadOnAt = startAt;
      state.maxCurrentWhileOn = 0;
      state.test = { startAt, pauses: [], pause: null, maxMos: d.tempMos, maxEts: d.tempEts };
      if ($('optCapture').checked) state.test.rec = newTestRecord(d, startAt);
    }
    if (d.load) {
      state.startSentAt = 0;
      state.ambiguousEnd = null;
      if (state.test) state.test.pause = null;
    } else state.stopSentAt = 0;
    if (d.load) state.maxCurrentWhileOn = Math.max(state.maxCurrentWhileOn, d.current);
    state.load = d.load;
    checkStalePause(d);

    // Unbekannte Felder beobachten
    const unk = `@4=${d.unknown.u4} @48=${d.unknown.u48} @56=${d.unknown.u56} Byte60=0x${d.unknown.b60.toString(16)} Byte61=0x${d.unknown.b61.toString(16)}`;
    if (state.lastUnknown !== null && unk.replace(/Byte60=0x(0|80)/, '') !== state.lastUnknown.replace(/Byte60=0x(0|80)/, '')) {
      log(tr('log.unknownFields', { v: unk }), 'info');
    }
    state.lastUnknown = unk;

    const rec = {
      t: now,
      voltage: d.voltage, current: d.current, power: d.power,
      capacity: d.capacity, energy: d.energy, resistance: d.resistance,
      tempMos: d.tempMos, tempEts: d.tempEts, tempCpu: d.tempCpu, fan: d.fan,
      load: d.load,
    };
    if (!state.paused) {
      state.records.push(rec);
      store.add(rec);
      renderRecCount();
    }
    if (state.test) store.touch();
    if (state.test && state.test.rec) updateTestRecord(state.test.rec, d);
    renderValues(d, now);
    scheduleChart();
    if (selectedTest()) renderTestInfo();
  }

  // ---------- Übertemperatur-Pausen ----------
  // Gerät schaltet bei Over Temp MOS bzw. Over Ext. Temp ab (Lüfter ebenfalls aus) und startet nach dem
  // Abkühlen um rund 10 K selbst wieder. Erkannt wird: Last AUS ohne eigenen Stoppbefehl bei einer
  // Temperatur nahe der eingestellten Grenze.
  const OVERTEMP_MARGIN = 5; // K unter der Grenze (die MOS-Anzeige aktualisiert sich träge)

  /** OTP MOS: Gerät pausiert und startet nach dem Abkühlen selbst wieder. */
  function overTempMos(d) {
    const dev = state.settings && state.settings.device;
    if (dev && dev.overTempMos > 0 && d.tempMos >= dev.overTempMos - OVERTEMP_MARGIN) return { sensor: 'MOS', key: 'tempMos', temp: d.tempMos, limit: dev.overTempMos };
    return null;
  }
  /** OTP EXT: Gerät bricht den Test ab (am Gerät beobachtet). */
  function overTempExt(d) {
    const dev = state.settings && state.settings.device;
    if (dev && dev.overTempExt > 0 && d.tempEts >= dev.overTempExt - OVERTEMP_MARGIN) return { sensor: 'EXT', key: 'tempEts', temp: d.tempEts, limit: dev.overTempExt };
    return null;
  }

  /** Summe der Pausen eines Tests in ms (eine laufende Pause zählt bis jetzt). */
  function pausedMs(t, now) {
    return t.pauses.reduce((sum, p) => sum + ((p.to || now) - p.from), 0);
  }
  /** Zeit mit eingeschalteter Last in s (ohne Pausen). */
  const activeSec = (t, now) => Math.max(0, Math.floor((now - t.startAt - pausedMs(t, now)) / 1000));

  /** Abschaltspannung oder Zeitlimit als Grund für ein Last-AUS vom Gerät; sonst null. */
  function knownStopReason(d) {
    const s = state.settings;
    if (s && s.cutoff > 0 && d.voltage <= s.cutoff + 0.05) return R('reason.cutoff', { v: s.cutoff });
    const limit = s ? s.hours * 3600 + s.minutes * 60 : 0;
    const test = state.test;
    if (limit && test) {
      // Toleranz: Abfrageintervall plus Ungenauigkeit je Pause (Beginn/Ende nur im Abfragetakt bekannt)
      const tol = 2 + Math.ceil(pollInterval() / 1000) * (1 + test.pauses.length);
      if (activeSec(test, Date.now()) >= limit - tol) return R('reason.timeLimit');
    }
    return null;
  }

  /** Vermeintliches Testende war doch eine Übertemperatur-Pause: Test wieder aufnehmen. */
  function reviveTest(d, now, amb) {
    const test = amb.test, h = amb.hot;
    const p = { from: amb.at, to: now, sensor: h.sensor, key: h.key, tempFrom: h.temp, tempTo: d[h.key] };
    test.pauses.push(p);
    state.pauseSpans.push({ from: amb.at, to: now, sensor: h.sensor });
    state.test = test;
    state.ambiguousEnd = null;
    if (test.rec) { test.rec.endAt = null; test.rec.reason = null; fillSourceSelect(); }
    log(t('log.revived', { sensor: h.sensor, temp: fmt(h.temp, 1), tempTo: fmt(p.tempTo, 1), dur: fmtClock(Math.round((now - p.from) / 1000)) }), 'rx');
  }

  /** Notbremse: Pause, aus der das Gerät nicht zurückkommt, obwohl der Fühler längst abgekühlt ist. */
  function checkStalePause(d) {
    const test = state.test;
    if (!test || !test.pause || d.load) return;
    const dev = state.settings && state.settings.device;
    const limit = dev && (test.pause.sensor === 'MOS' ? dev.overTempMos : dev.overTempExt);
    if (limit && d[test.pause.key] < limit - 18 && Date.now() - test.pause.from > 30000) {
      log(t('log.stalePause', { sensor: test.pause.sensor, temp: fmt(d[test.pause.key], 1) }), 'err');
      finishTest(R('reason.byDevice'));
    }
  }

  function pauseTest(d, now, hot) {
    const test = state.test;
    test.pause = { from: now, to: null, sensor: hot.sensor, key: hot.key, tempFrom: hot.temp, tempTo: null };
    test.pauses.push(test.pause);
    state.pauseSpans.push({ from: now, to: null, sensor: hot.sensor });
    log(t('log.otpPause', { sensor: hot.sensor, temp: fmt(hot.temp, 1), limit: fmt(hot.limit, 0) }), 'err');
  }

  function closeSpan(now) {
    const sp = state.pauseSpans[state.pauseSpans.length - 1];
    if (sp && sp.to == null) sp.to = now;
  }

  function resumeTest(d, now) {
    const test = state.test, p = test.pause;
    p.to = now;
    p.tempTo = d[p.key];
    closeSpan(now);
    test.pause = null;
    log(t('log.resumed', { sensor: p.sensor, temp: fmt(p.tempTo, 1), dur: fmtClock(Math.round((now - p.from) / 1000)) }), 'rx');
  }

  /** Grund für ein Testende: Schlüssel und Parameter, übersetzt erst bei der Anzeige (Sprachwechsel). */
  function R(key, params) { return { key, params }; }
  function reasonText(r) {
    if (!r) return '';
    if (typeof r === 'string') return r; // ältere Sicherungen
    const p = { ...(r.params || {}) };
    if (typeof p.v === 'number') p.v = fmt(p.v, 2);
    return t(r.key, p);
  }

  /** reason: Grund als R('reason.…') */
  function finishTest(reason) {
    const test = state.test;
    if (!test) return;
    const now = Date.now();
    if (test.pause) { test.pause.to = now; closeSpan(now); test.pause = null; }
    state.test = null;
    const total = Math.round((now - test.startAt) / 1000);
    let msg = t('log.testEnd', { reason: reasonText(reason), total: fmtClock(total) });
    if (test.pauses.length) {
      msg += t('log.testEndPauses', {
        active: fmtClock(activeSec(test, now)),
        pauses: t('log.pauses', { n: test.pauses.length }),
        paused: fmtClock(Math.round(pausedMs(test, now) / 1000)),
      });
    }
    msg += t('log.testEndMax', { mos: fmt(test.maxMos, 1), ext: fmt(test.maxEts, 1) });
    log(msg, 'info');
    if (test.rec) {
      const r = test.rec;
      r.endAt = now;
      r.reason = reason;
      r.activeSec = activeSec(test, now);
      r.pauses = test.pauses.length;
      r.pausedSec = Math.round(pausedMs(test, now) / 1000);
      if (state.lastValues) { r.capEnd = state.lastValues.capacity; r.enEnd = state.lastValues.energy; }
      log(t('test.logEnd', { label: testLabel(r), result: testResult(r) }), 'rx');
      store.touch();
      fillSourceSelect();
      renderTestInfo();
    }
    updateToggle();
    scheduleChart();
  }

  // ---------- Wiederherstellen nach Neuladen ----------
  /** Testdatensatz abschließen, dessen Ende die Konsole nicht beobachtet hat. */
  function closeUnobserved(r, at) {
    r.endAt = at;
    r.reason = R('reason.interrupted');
    store.touch();
  }

  async function restoreSaved() {
    if (!(await store.init())) { log(t('log.storeUnavailable'), 'err'); return; }
    let data;
    try { data = await store.load(); } catch (e) { log(t('log.storeFailed', { msg: e.message || e }), 'err'); return; }
    if (!data || (!data.records.length && !data.tests.length)) return;
    const { session } = data;
    const last = data.records.length ? data.records[data.records.length - 1].t : session.savedAt || Date.now();
    state.records = data.records.concat(state.records);
    state.tests = data.tests;
    state.testSeq = Math.max(session.testSeq || 0, ...state.tests.map((r) => r.id), 0);
    state.pauseSpans = data.pauseSpans.map((sp) => (sp.to == null ? { ...sp, to: last } : sp));
    // Ein beim Schließen laufender Test wird fortgesetzt, wenn das Gerät gleich wieder meldet,
    // dass die Last noch an ist (oder er in einer Übertemperatur-Pause war).
    const a = session.active;
    state.tests.filter(testRunning).forEach((r) => {
      if (a && a.recId === r.id) state.resume = { test: a, rec: r, last };
      else closeUnobserved(r, last);
    });
    if (state.resume) {
      setTimeout(() => {
        if (!state.resume) return;
        closeUnobserved(state.resume.rec, state.resume.last);
        state.resume = null;
        fillSourceSelect(); renderTestInfo();
      }, 120000);
    }
    log(t('log.restored', { points: t('log.restoredPoints', { n: state.records.length }), tests: t('log.restoredTests', { n: state.tests.length }), at: new Date(last).toLocaleString(I18N.locale()) }), 'rx');
    fillSourceSelect();
    renderRecCount();
    scheduleChart();
  }

  /** Erster Messwert nach dem Wiederherstellen: offenen Test fortsetzen oder als unterbrochen abschließen. */
  function resumeAfterReload(d, now) {
    const { test, rec, last } = state.resume;
    state.resume = null;
    const inPause = !!test.pause;
    if (d.load || inPause) {
      const { recId, ...rest } = test;
      state.test = { ...rest, rec };
      if (state.test.pause) {
        const p = state.test.pauses[state.test.pauses.length - 1] || state.test.pause;
        state.test.pause = p;
        const sp = [...state.pauseSpans].reverse().find((x) => !x.abort);
        if (d.load) {
          // Gerät hat die Pause inzwischen selbst beendet: Ende ungefähr jetzt
          p.to = now; p.tempTo = d[p.key];
          if (sp && sp.to === last) sp.to = now;
          state.test.pause = null;
        } else if (sp && sp.to === last) sp.to = null; // Pause dauert noch an
      }
      rec.resumedAt = now;
      state.loadOnAt = test.startAt;
      log(t('log.resumedAfterReload', { label: testLabel(rec), gap: fmtClock(Math.round((now - last) / 1000)) }), 'rx');
    } else {
      closeUnobserved(rec, last);
      log(t('log.endedWhileClosed', { label: testLabel(rec) }), 'err');
    }
    fillSourceSelect();
    renderTestInfo();
    return d.load || inPause;
  }

  // ---------- Tests (Testrahmen): Kenndaten je Test ----------
  /** Neuer Test beim Last-EIN; Kenndaten aus Einstellungen und erstem Messwert. */
  function newTestRecord(d, startAt) {
    const s = state.settings;
    const info = s ? (MODE_INFO[s.modeCode] || MODE_INFO[0]) : null;
    const pre = Math.max(0, Math.min(600, parseInt($('preRoll').value, 10) || 0)) * 1000;
    const post = Math.max(0, Math.min(600, parseInt($('postRoll').value, 10) || 0)) * 1000;
    // Letzter Messpunkt ohne Last kurz vor dem Start: Ruhespannung und Zählerstand bei Start
    // (der erste Messwert mit Last enthält schon ein Intervall Entladung)
    let before = null;
    for (let i = state.records.length - 1; i >= 0; i--) {
      const r = state.records[i];
      if (r.t >= startAt) continue;
      if (!r.load && startAt - r.t < 30000) before = r;
      break;
    }
    const zeroed = !!state.zeroedAt && startAt - state.zeroedAt < 15000;
    const cap0 = zeroed ? 0 : before ? before.capacity : d.capacity;
    const en0 = zeroed ? 0 : before ? before.energy : d.energy;
    const rec = {
      id: ++state.testSeq,
      name: $('testName').value.trim(),
      startAt, endAt: null, pre, post,
      mode: info ? info.name : '', unit: info ? info.unit : '', setpoint: s ? s.setpoint : null,
      cutoff: s ? s.cutoff : null, limitMin: s ? s.hours * 60 + s.minutes : 0,
      zeroed, cap0, en0, capEnd: d.capacity, enEnd: d.energy,
      vRest: before ? before.voltage : null, vStart: d.voltage, vEnd: d.voltage,
      maxMos: d.tempMos, maxEts: d.tempEts,
      reason: null, activeSec: 0, pauses: 0, pausedSec: 0,
    };
    state.zeroedAt = 0;
    state.tests.push(rec);
    store.touch();
    log(t('test.logStart', { label: testLabel(rec) }), 'rx');
    fillSourceSelect();
    return rec;
  }

  function updateTestRecord(r, d) {
    r.capEnd = d.capacity;
    r.enEnd = d.energy;
    if (d.load) r.vEnd = d.voltage;
    r.maxMos = Math.max(r.maxMos, d.tempMos);
    r.maxEts = Math.max(r.maxEts, d.tempEts);
  }

  /** Ergebnis als Differenz der Gerätezähler (die Zähler laufen über Tests hinweg weiter). */
  function testDelta(r) {
    // Zähler während des Tests am Gerät genullt: dann zählt nur der Endstand
    const cap = r.capEnd >= r.cap0 ? r.capEnd - r.cap0 : r.capEnd;
    const en = r.enEnd >= r.en0 ? r.enEnd - r.en0 : r.enEnd;
    return { cap, en };
  }
  const testRunning = (r) => r.endAt == null;
  function testDurSec(r) {
    return Math.max(0, Math.round(((r.endAt || Date.now()) - r.startAt) / 1000));
  }
  function testLabel(r) {
    return r.name ? `#${r.id} ${r.name}` : t('test.defaultName', { n: r.id });
  }
  function testResult(r) {
    const { cap, en } = testDelta(r);
    return `${fmt(cap, 1)} mAh · ${fmt(en, 3)} Wh · ${fmtClock(testDurSec(r))}`;
  }
  const selectedTest = () => {
    const v = $('chartSource').value;
    return v && v !== 'live' ? state.tests.find((x) => String(x.id) === v) || null : null;
  };
  /** Messpunkte und Zeitraum eines Tests einschließlich Vor- und Nachlauf. */
  function testRange(r) {
    const from = r.startAt - r.pre;
    const end = r.endAt == null ? Infinity : r.endAt + r.post;
    return { from, end };
  }
  /** Spannung nach dem Nachlauf (Erholung), sobald Messpunkte danach vorliegen. */
  function testRecovery(r) {
    if (r.endAt == null || !r.post) return null;
    const { end } = testRange(r);
    let v = null;
    for (const rec of state.records) {
      if (rec.t > r.endAt && rec.t <= end && !rec.load) v = rec;
    }
    return v ? { v: v.voltage, after: Math.round((v.t - r.endAt) / 1000) } : null;
  }

  function fillSourceSelect() {
    const sel = $('chartSource');
    const cur = sel.value || 'live';
    const dt = (ms) => new Date(ms).toLocaleTimeString(I18N.locale(), { hour: '2-digit', minute: '2-digit' });
    const opts = [`<option value="live">${t('chart.live')}</option>`];
    [...state.tests].reverse().forEach((r) => {
      const res = testRunning(r) ? t('test.running') : `${fmt(testDelta(r).cap, 0)} mAh`;
      const o = document.createElement('option');
      o.value = r.id;
      o.textContent = `${testLabel(r)} · ${dt(r.startAt)} · ${res}`;
      opts.push(o.outerHTML);
    });
    sel.innerHTML = opts.join('');
    sel.value = [...sel.options].some((o) => o.value === cur) ? cur : 'live';
    $('chartWindow').disabled = sel.value !== 'live';
    renderClearButton();
  }

  function renderTestInfo() {
    const r = selectedTest();
    $('testInfo').hidden = !r;
    if (!r) return;
    if (document.activeElement !== $('testInfoName')) $('testInfoName').value = r.name;
    const st = $('testInfoState');
    st.textContent = testRunning(r) ? t('test.running') : t('test.finished');
    st.classList.toggle('running', testRunning(r));
    const when = (ms) => new Date(ms).toLocaleString(I18N.locale(), { dateStyle: 'short', timeStyle: 'medium' });
    const { cap, en } = testDelta(r);
    const live = state.test && state.test.rec === r ? state.test : null;
    const pauses = live ? live.pauses.length : r.pauses;
    const pausedSec = live ? Math.round(pausedMs(live, Date.now()) / 1000) : r.pausedSec;
    const rec = testRecovery(r);
    const facts = [
      [t('test.start'), when(r.startAt)],
      [t('test.end'), r.endAt ? when(r.endAt) : '–'],
      [t('test.duration'), fmtClock(testDurSec(r)) + (pauses ? ` <small>${t('test.activeOf', { active: fmtClock(live ? activeSec(live, Date.now()) : r.activeSec) })}</small>` : '')],
      [t('test.reason'), reasonText(r.reason) || (testRunning(r) ? t('test.running') : '–')],
      [t('test.mode'), r.mode ? `${r.mode} ${fmt(r.setpoint, 3)} ${r.unit}` : '–'],
      [t('test.stops'), `${r.cutoff != null ? fmt(r.cutoff, 2) + ' V' : '–'} · ${r.limitMin ? `${pad2(Math.floor(r.limitMin / 60))}:${pad2(r.limitMin % 60)} h` : t('control.timeOff')}`],
      [t('test.capacity'), `${fmt(cap, 1)} mAh`],
      [t('test.energy'), `${fmt(en, 3)} Wh`],
      [t('test.voltage'), `${r.vRest != null ? fmt(r.vRest, 3) + ' → ' : ''}${fmt(r.vStart, 3)} → ${fmt(r.vEnd, 3)} V`
        + ` <small>${t(r.vRest != null ? 'test.voltageNote3' : 'test.voltageNote2')}</small>`],
      [t('test.recovery'), rec ? `${fmt(rec.v, 3)} V <small>${t('test.recoveryAfter', { s: rec.after })}</small>` : '–'],
      [t('test.maxTemp'), `MOS ${fmt(r.maxMos, 1)} °C · EXT ${fmt(r.maxEts, 1)} °C`],
      [t('test.otp'), pauses ? `${pauses}× ${fmtDur(pausedSec)}` : t('test.none')],
      [t('test.counters'), `${t(r.zeroed ? 'test.zeroedYes' : 'test.zeroedNo')} <small>${fmt(r.cap0, 1)} → ${fmt(r.capEnd, 1)} mAh</small>`],
      [t('test.frame'), `${t('test.pre')} ${r.pre / 1000} s · ${t('test.post')} ${r.post / 1000} s`],
    ];
    $('testFacts').innerHTML = facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
  }

  function renderValues(d, now) {
    $('metrics').classList.remove('stale');
    $('mVoltage').textContent = fmt(d.voltage, 3);
    $('mCurrent').textContent = fmt(d.current, 3);
    $('mPower').textContent = fmt(d.power, 3);
    $('mCapacity').textContent = fmt(d.capacity, 1);
    $('mEnergy').textContent = fmt(d.energy, 3);
    $('mResistance').textContent = fmt(d.resistance, 2);
    $('mTempMos').textContent = fmt(d.tempMos, 1);
    $('mTempEts').textContent = fmt(d.tempEts, 1);
    $('mTempCpu').textContent = fmt(d.tempCpu, 1);
    $('mFan').textContent = fmt(d.fan, 0);
    $('mLoad').textContent = t(d.load ? 'metrics.on' : 'metrics.off');
    $('mLoad').classList.toggle('on', d.load);
    updateToggle();
    renderTimer();
    renderSetLimit();
    // Live-Prüfung gegen die Herstellergrenze
    const over = d.load && d.power > powerLimit(d.voltage);
    document.querySelector('.mrow[data-key=power]').classList.toggle('over-limit', over);
    if (over && !state.overLimitWarned) {
      state.overLimitWarned = true;
      log(t('log.overLimit', { p: fmt(d.power, 1), u: fmt(d.voltage, 2), pl: powerLimit(d.voltage) }), 'err');
    }
    if (!d.load) state.overLimitWarned = false;
  }

  /** Laufzeit und Countdown bis zum Ende der Entladezeit (vom PC gezählt, jede Sekunde). */
  function renderTimer() {
    const s = state.settings;
    const limit = s ? s.hours * 3600 + s.minutes * 60 : 0; // 0 = kein Zeitlimit
    const test = state.test;
    const paused = !!(test && test.pause);
    const running = !!state.load || paused;
    let limitLabel = t('metrics.limit'), limitText = '–', limitState = '';
    let runtimeText = '–';
    if (running && test) {
      // Laufzeit läuft über Pausen weiter; die Restzeit zählt nur Zeit mit Last
      // (am Gerät bestätigt: Gesamtzeit und Zeitlimit stehen während der Pause).
      const now = Date.now();
      runtimeText = fmtClock(Math.max(0, Math.floor((now - test.startAt) / 1000)));
      if (limit) {
        const rest = Math.max(0, limit - activeSec(test, now));
        limitLabel = t('metrics.remaining');
        limitText = fmtClock(rest);
        limitState = rest <= 10 ? 'ending' : 'on';
      } else limitText = t('metrics.limitOff');
    } else if (s && isConnected()) {
      limitText = limit ? fmtClock(limit) : t('metrics.limitOff');
    }
    $('mRuntime').textContent = runtimeText;
    $('mLimitLabel').textContent = limitLabel;
    $('mLimit').textContent = limitText;
    const mark = (id, st) => { $(id).classList.toggle('state-on', st === 'on'); $(id).classList.toggle('state-ending', st === 'ending'); };
    if (paused) {
      $('mLoad').textContent = t('metrics.pause');
      $('mLoad').classList.remove('on');
    }
    $('rowLoad').title = paused ? t('metrics.pauseTitle', { sensor: test.pause.sensor }) : '';
    const nP = test && running ? test.pauses.length : 0;
    $('rowPause').hidden = !nP;
    if (nP) $('mPause').textContent = `${nP}× ${fmtDur(Math.round(pausedMs(test, Date.now()) / 1000))}`;
    mark('rowLoad', running && !paused ? 'on' : '');
    $('rowLoad').classList.toggle('state-pause', paused);
    mark('rowRuntime', running ? 'on' : '');
    mark('rowLimit', limitState);
  }

  function updateToggle() {
    const running = !!state.load || !!(state.test && state.test.pause);
    setIconButton($('btnToggle'), running ? 'stop' : 'play', t(running ? 'control.stop' : 'control.start'));
    $('btnToggle').classList.toggle('running', running);
    $('btnToggle').disabled = !isConnected() || state.starting;
    ['optZero', 'optCapture', 'preRoll', 'postRoll'].forEach((id) => ($(id).disabled = running || state.starting));
    $('rollFields').classList.toggle('off', !$('optCapture').checked);
    $('btnZeroNoLoad').disabled = !isConnected() || running;
    $('btnZeroNoLoad').title = running ? t('dv.zeroNoLoadRunning') : 'BW150: 06 Zero No-load Current';
    updateTabs();
  }

  // ---------- Modus-Tabs ----------
  const MODE_INFO = {
    0: { name: 'CC', labelKey: 'control.setCurrent', unit: 'A', max: 20 },
    1: { name: 'CV', labelKey: 'control.setVoltage', unit: 'V', max: 200 },
    2: { name: 'CR', labelKey: 'control.setResistance', unit: 'Ω', max: 9999 },
    3: { name: 'CP', labelKey: 'control.setPower', unit: 'W', max: 200 },
  };
  Object.values(MODE_INFO).forEach((m) => Object.defineProperty(m, 'label', { get: () => t(m.labelKey) }));
  // Herstellerangaben: max. Leistung abhängig von der Spannung (Schutz vor Schäden)
  //   U < 36 V: 150 W · 36–80 V: 60 W · 80–200 V: 45 W; Spannung 2–200 V; Strom max. 20 A; Over Power max. 150 W
  const MAX_VOLTAGE = 200;
  const MIN_VOLTAGE = 2;   // Arbeitsbereich der Last laut Hersteller
  function powerLimit(u) {
    if (u > 80) return 45;
    if (u > 36) return 60;
    return 150;
  }
  /** Zulässiger Bereich des Sollwerts im Modus m bei der aktuell gemessenen Spannung. */
  function setpointRange(m) {
    const info = MODE_INFO[m] || MODE_INFO[0];
    const u = state.lastValues ? state.lastValues.voltage : 0;
    const pl = powerLimit(u);
    const known = u >= 0.5; // ohne angeschlossene Quelle lässt sich die Leistung nicht abschätzen
    switch (m) {
      // byPower: die Leistungsgrenze (nicht Strom-/Spannungsbereich) ist die engere Grenze
      case 0: return { min: 0, max: known ? Math.min(info.max, pl / u) : info.max, u, pl, known, byPower: known && pl / u < info.max };
      case 1: return { min: MIN_VOLTAGE, max: MAX_VOLTAGE, u, pl, known, byPower: false };
      case 2: return { min: known ? (u * u) / pl : 0, max: info.max, u, pl, known, byPower: known };
      case 3: return { min: 0, max: pl, u, pl, known, byPower: true };
      default: return { min: 0, max: info.max, u, pl, known, byPower: false };
    }
  }
  function renderSetLimit() {
    const m = state.settings ? state.settings.modeCode : null;
    if (m == null || !MODE_INFO[m]) { $('setLimit').textContent = ''; return; }
    const r = setpointRange(m), info = MODE_INFO[m];
    // Hinweis nur, wenn der eingegebene Sollwert außerhalb der Herstellerangabe liegt
    const v = parseFloat($('inSet').value);
    const outside = Number.isFinite(v) && (v < r.min - 1e-9 || v > r.max + 1e-9);
    $('setLimit').classList.toggle('danger', outside);
    if (!outside) { $('setLimit').textContent = ''; return; }
    const at = r.known ? t('control.atUPower', { u: fmt(r.u, 2), pl: r.pl }) : '';
    const detail =
      m === 0 ? t('control.ccMax', { max: fmt(r.max, 3), at: r.byPower ? at : '' }) :
      m === 1 ? t('control.cvRange', { min: MIN_VOLTAGE, max: MAX_VOLTAGE }) :
      m === 2 ? t('control.crMin', { min: fmt(r.min, 2), at }) :
      t('control.cpMax', { pl: r.pl, at: r.known ? t('control.atU', { u: fmt(r.u, 2) }) : '' });
    $('setLimit').textContent = t('control.outside', { detail });
  }

  const modeInfo = () => (state.settings && MODE_INFO[state.settings.modeCode]) || MODE_INFO[0];

  function updateTabs() {
    const connected = isConnected();
    const running = !!state.load;
    const known = state.settings ? state.settings.modeCode : null;
    document.querySelectorAll('#modeTabs .tab').forEach((tab) => {
      const m = Number(tab.dataset.mode);
      tab.classList.toggle('active', m === known);
      tab.classList.toggle('pending', m === state.pendingMode && m !== known);
      tab.setAttribute('aria-selected', m === known ? 'true' : 'false');
      tab.disabled = !connected || running || state.pendingMode != null || m === known;
    });
    let hint = '';
    if (connected && running) hint = t('control.tabRunning');
    else if (state.pendingMode != null) hint = t('control.tabSwitching', { mode: MODE_INFO[state.pendingMode].name });
    else if (connected && known != null && !MODE_INFO[known]) hint = t('control.tabUnknown', { code: known.toString(16) });
    $('tabHint').textContent = hint;
  }

  async function switchMode(m) {
    if (state.load || state.pendingMode != null || !isConnected()) return;
    if (changedFields().length) {
      if (!confirm(t('control.confirmMode'))) return;
      revert();
    }
    state.pendingMode = m;
    updateTabs();
    // wie BW150: erst Modus verlassen, dann den neuen Modus öffnen
    await send(P.build.modeExit(), t('tx.modeExit'));
    await sleep(300);
    await send(P.build.mode(m), t('tx.mode', { mode: MODE_INFO[m].name }));
    // Bestätigung kommt über die Einstellungs-Abfrage; nach 3 s aufgeben
    const t0 = Date.now();
    while (Date.now() - t0 < 3000 && !(state.settings && state.settings.modeCode === m)) await sleep(100);
    if (!(state.settings && state.settings.modeCode === m)) log(t('log.modeFailed', { mode: MODE_INFO[m].name }), 'err');
    state.pendingMode = null;
    updateTabs();
  }

  setInterval(() => {
    if (state.lastRx && Date.now() - state.lastRx > Math.max(3000, pollInterval() * 2.5)) $('metrics').classList.add('stale');
    renderTimer();
  }, 1000);

  /** Geräteeinstellungen (nur lesen) */
  function renderDevice(g) {
    const set = (id, txt) => { $(id).textContent = txt; };
    syncDeviceInputs(g);
    set('dvUnknown', t('dv.unknown32', { v: fmt(g.unknown32, 2) }));
  }

  // ---------- Geräteeinstellungen (Anzeige) bearbeiten: eigener Speichern-Knopf ----------
  const LANGS = { 1: 'dv.chinese', 3: 'dv.english' }; // andere Werte nimmt das Gerät nicht an
  // name: Übersetzung unter dv.names.<key>
  var DV_FIELDS = [
    { id: 'dvLanguage', key: 'language', allowed: [1, 3], build: (v) => P.build.language(v), show: (v) => (LANGS[v] ? t(LANGS[v]) : t('dv.unknownLang', { v })) },
    { id: 'dvBright', key: 'brightness', min: 1, max: 9, build: (v) => P.build.brightness(v), show: (v) => t('dv.level', { v }) },
    { id: 'dvStandbyBright', key: 'standbyBrightness', min: 1, max: 9, build: (v) => P.build.standbyBrightness(v), show: (v) => t('dv.level', { v }) },
    { id: 'dvStandbyTime', key: 'standbyTime', min: 10, max: 60, build: (v) => P.build.standbyTime(v), show: (v) => `${v} min` },
    { id: 'dvCalV', key: 'calVoltage', min: 0.8, max: 1.2, dec: 8, cal: true, build: (v) => P.build.calVoltage(v), show: (v) => fmt(v, 8) },
    { id: 'dvCalI', key: 'calCurrent', min: 0.8, max: 1.2, dec: 8, cal: true, build: (v) => P.build.calCurrent(v), show: (v) => fmt(v, 8) },
    { id: 'dvCalT', key: 'calTemp', min: 0.8, max: 1.2, dec: 8, cal: true, build: (v) => P.build.calTemp(v), show: (v) => fmt(v, 8) },
    { id: 'dvOverPower', key: 'overPower', min: 1, max: 250, spec: 150, build: (v) => P.build.overPower(v), show: (v) => `${fmt(v, 0)} W` },
    { id: 'dvOverTempExt', key: 'overTempExt', min: 1, max: 100, build: (v) => P.build.overTempExt(v), show: (v) => `${fmt(v, 0)} °C` },
    { id: 'dvOverTempMos', key: 'overTempMos', min: 1, max: 100, build: (v) => P.build.overTempMos(v), show: (v) => `${fmt(v, 0)} °C` },
  ];
  DV_FIELDS.forEach((f) => Object.defineProperty(f, 'name', { get: () => t(`dv.names.${f.key}`) }));
  // Anzeige neben den Schiebereglern und Zustand der Sprach-Chips
  function renderDvControls() {
    DV_FIELDS.forEach((f) => {
      const out = $(f.id + 'Out');
      const known = state.dvBaseline && state.dvBaseline[f.key] !== undefined;
      if (out) out.textContent = known ? f.show(dvVal(f)) : '–';
    });
    const lang = $('dvLanguage').value;
    document.querySelectorAll('#dvLanguageChips .chip').forEach((c) => {
      c.classList.toggle('on', c.dataset.value === lang);
      c.disabled = !isConnected();
    });
  }
  document.querySelectorAll('#dvLanguageChips .chip').forEach((c) => c.addEventListener('click', () => {
    $('dvLanguage').value = c.dataset.value;
    updateDvDirty();
  }));
  let dvSaving = false;
  const dvRound = (f, v) => { const k = 10 ** (f.dec || 0); return Math.round(v * k) / k; };
  const dvVal = (f) => dvRound(f, parseFloat($(f.id).value));      // ganzzahlig bzw. f.dec Nachkommastellen
  const dvSame = (f, a, b) => Math.abs(a - b) < 0.5 / 10 ** (f.dec || 0);

  /** Gerätewerte übernehmen; bearbeitete Felder bleiben, bis gespeichert oder verworfen. */
  function syncDeviceInputs(g) {
    const base = state.dvBaseline || (state.dvBaseline = {});
    DV_FIELDS.forEach((f) => {
      const el = $(f.id);
      const v = dvRound(f, g[f.key]);
      const edited = base[f.key] !== undefined && !dvSame(f, dvVal(f), base[f.key]);
      if (!edited || dvSaving) el.value = f.dec ? v.toFixed(f.dec) : v;
      base[f.key] = v;
    });
    updateDvDirty();
  }

  function dvChanged() {
    const base = state.dvBaseline || {};
    return DV_FIELDS.filter((f) => base[f.key] !== undefined && !dvSame(f, dvVal(f), base[f.key]));
  }

  function updateDvDirty() {
    if (!DV_FIELDS) return;
    const changed = dvChanged();
    DV_FIELDS.forEach((f) => { $(f.id).classList.toggle('dirty', changed.includes(f)); $(f.id).disabled = !isConnected(); });
    $('dvLanguageChips').classList.toggle('dirty', changed.some((f) => f.key === 'language'));
    renderDvControls();
    $('btnDvSave').disabled = !changed.length || !isConnected() || dvSaving;
    $('btnDvRevert').disabled = !changed.length || dvSaving;
    $('dvSaveHint').textContent = dvSaving ? t('control.saving')
      : changed.length ? t('control.unsaved', { n: changed.length }) : '';
  }

  function dvRevert() {
    const base = state.dvBaseline || {};
    DV_FIELDS.forEach((f) => { if (base[f.key] !== undefined) $(f.id).value = base[f.key]; });
    updateDvDirty();
  }

  async function dvSave() {
    const changed = dvChanged();
    if (!changed.length || dvSaving) return;
    for (const f of changed) {
      const v = dvVal(f);
      if (f.allowed ? !f.allowed.includes(v) : !(v >= f.min && v <= f.max)) {
        const range = f.allowed ? f.allowed.map(f.show).join(', ') : t('log.rangeTo', { min: f.show(f.min), max: f.show(f.max) });
        log(t('log.dvRange', { name: f.name, range }), 'err'); $(f.id).focus(); return;
      }
      if (f.spec != null && v > f.spec) log(t('log.dvSpec', { name: f.name, v: f.show(v), spec: f.show(f.spec) }), 'err');
    }
    const cal = changed.filter((f) => f.cal);
    if (cal.length) {
      const base = state.dvBaseline;
      if (!confirm(t('dv.confirmCal') + '\n\n' + cal.map((f) => `${f.name}: ${f.show(base[f.key])} → ${f.show(dvVal(f))}`).join('\n') +
        '\n\n' + t('dv.confirmCalFoot'))) return;
      const raw = state.settingsRaw;
      const OFF = { calTemp: 8, calVoltage: 12, calCurrent: 16 };
      log(t('log.calBefore', { list: cal.map((f) =>
        `${f.name} ${fmt(state.settings.device[f.key], 7)}${raw ? ` (${P.toHex(raw.slice(OFF[f.key], OFF[f.key] + 4))})` : ''}`).join(', ') }), 'info');
    }
    dvSaving = true; updateDvDirty();
    const wanted = changed.map((f) => [f, dvVal(f)]);
    for (const [f, v] of wanted) { await send(f.build(v), `${f.name} ${f.show(v)}`); await sleep(200); }
    await sleep(1500);
    dvSaving = false;
    const dev = state.settings ? state.settings.device : {};
    const failed = wanted.filter(([f, v]) => dev[f.key] === undefined || !dvSame(f, dev[f.key], v));
    if (!failed.length) log(t('log.dvSaved'), 'rx');
    else {
      const list = failed.map(([f, v]) => t('log.dvReports', { name: f.name, v: f.show(v), dev: dev[f.key] === undefined ? '–' : f.show(dev[f.key]) })).join(', ');
      log(t('log.notApplied', { list }), 'err');
      failed.forEach(([f]) => { if (dev[f.key] !== undefined) $(f.id).value = dev[f.key]; });
    }
    updateDvDirty();
  }

  DV_FIELDS.forEach((f) => {
    $(f.id).addEventListener('input', updateDvDirty);
    $(f.id).addEventListener('change', updateDvDirty);
    $(f.id).addEventListener('keydown', (e) => { if (e.key === 'Enter' && !$('btnDvSave').disabled) dvSave(); });
  });
  $('btnDvSave').addEventListener('click', dvSave);
  $('btnDvRevert').addEventListener('click', dvRevert);

  // ---------- Nullsetzen ----------
  $('btnZeroData').addEventListener('click', async () => {
    const d = state.lastValues;
    const now = d ? t('confirm.zeroDataNow', { mah: fmt(d.capacity, 1), wh: fmt(d.energy, 3) }) : '';
    if (!confirm(t('confirm.zeroData', { now }))) return;
    if (d) log(t('log.zeroBefore', { mah: fmt(d.capacity, 1), wh: fmt(d.energy, 3) }), 'info');
    await send(P.build.zeroData(), t('tx.zeroData'));
  });

  $('btnZeroNoLoad').addEventListener('click', async () => {
    if (state.load) return;
    const d = state.lastValues;
    let msg = t('confirm.zeroNoLoad');
    if (d && d.voltage > 0.1) msg += t('confirm.zeroNoLoadVolt', { u: fmt(d.voltage, 3) });
    if (!confirm(msg)) return;
    if (d) log(t('log.zeroNoLoadBefore', { i: fmt(d.current, 3), u: fmt(d.voltage, 3) }), 'info');
    await send(P.build.zeroNoLoad(), t('tx.zeroNoLoad'));
  });

  /** Gerätewerte der Lade-Abschaltung anzeigen; Eingabe nur nachführen, solange sie nicht bearbeitet wurde. */
  const chargeShown = {};
  function syncCharge(s) {
    [['inFullU', 'curFullU', s.chargeCutoffV, 2, 'V'], ['inFullI', 'curFullI', s.chargeCutoffA, 3, 'A']].forEach(([inp, cur, val, dec, unit]) => {
      $(cur).textContent = `${fmt(val, dec)} ${unit}`;
      const txt = (+val.toFixed(dec)).toString();
      if (chargeShown[inp] === undefined || $(inp).value === chargeShown[inp]) $(inp).value = txt;
      chargeShown[inp] = txt;
    });
  }

  function onSettings(s) {
    state.settings = s;
    const info = MODE_INFO[s.modeCode] || MODE_INFO[0];
    const unit = info.unit;
    const modeName = s.mode || t('log.unknownMode', { code: s.modeCode.toString(16) });

    $('setLabel').textContent = `${info.label} (${unit})`;
    renderSetLimit();
    syncCharge(s);
    const cv = s.modeCode === 1;
    $('cutSetting').classList.toggle('muted', cv);
    $('cutHint').classList.toggle('warn', cv);
    $('cutHint').textContent = t(cv ? 'control.cutHintCv' : 'control.cutHint');
    $('curSet').textContent = `${fmt(s.setpoint, 3)} ${unit}`;
    updateTabs();
    $('curCut').textContent = `${fmt(s.cutoff, 2)} V`;
    $('curTime').textContent = s.hours || s.minutes ? `${pad2(s.hours)}:${pad2(s.minutes)} h` : t('control.timeOff');

    // Eingabefelder nachführen: nur Felder, die der Benutzer nicht gerade geändert hat
    const modeChanged = s.modeCode !== state.modeCode;
    for (const f of FIELDS) {
      const devVal = roundTo(s[f.key], f.dec);
      const old = state.baseline[f.key];
      const notEdited = old === undefined || inputValue(f) === old;
      if (notEdited || (f.key === 'setpoint' && modeChanged)) $(f.id).value = devVal.toFixed(f.dec);
      state.baseline[f.key] = devVal;
    }
    state.modeCode = s.modeCode;
    updateDirty();

    // Änderungen protokollieren – zeigt, ob das Gerät einen Befehl übernommen hat
    // (Vergleich sprachunabhängig, damit ein Sprachwechsel keine Meldung auslöst)
    const sig = [s.modeCode, s.setpoint.toFixed(3), s.cutoff.toFixed(2), s.hours, s.minutes].join('|');
    if (sig !== state.lastSettingsLog) {
      const summary = t('log.summary', { mode: modeName, set: fmt(s.setpoint, 3), unit, cut: fmt(s.cutoff, 2), time: `${pad2(s.hours)}:${pad2(s.minutes)}` });
      log(t(state.lastSettingsLog === null ? 'log.settings' : 'log.settingsChanged', { summary }), 'rx');
      state.lastSettingsLog = sig;
    }
    renderDevice(s.device);
    const raw = Object.entries(s.device).map(([k, v]) => `${k}=${+v.toFixed(4)}`).join(' ') + ' | Byte 55–61: ' + P.toHex(s.rawTail.slice(7));
    if (state.lastRawSettings !== null && raw !== state.lastRawSettings) {
      log(t('log.dvChanged', { raw }), 'info');
    }
    state.lastRawSettings = raw;
  }

  // ---------- Demo-Simulator (antwortet mit echten Protokoll-Reports) ----------
  function createDemo() {
    const s = {
      mode: 0, set: { 0: 0.5, 1: 5.0, 2: 5.0, 3: 5.0 }, cutoff: 3.0, hours: 0, minutes: 0,
      overPower: 185, overTempExt: 75, overTempMos: 100,
      calTemp: 1, calVoltage: 0.9917052388191223, calCurrent: 0.9750142097473145,
      language: 3, brightness: 9, standbyBrightness: 3, standbyTime: 60,
      load: false, hot: false, onAt: 0, runSec: 0, mAh: 0, mWh: 0, v: 4.15, i: 0,
      tempMos: 24, tempCpu: 30, tempEts: 21.3, fan: 0, last: Date.now(),
    };
    function step() {
      const now = Date.now();
      const dt = Math.min(2, (now - s.last) / 1000);
      s.last = now;
      const soc = Math.max(0, 1 - s.mAh / 2500);
      const ocv = 3.0 + 1.2 * Math.pow(soc, 0.5);
      let target = 0;
      if (s.load) {
        if (s.mode === 0) target = s.set[0];
        if (s.mode === 2) target = s.set[2] > 0 ? s.v / s.set[2] : 0;
        if (s.mode === 3) target = s.v > 0.5 ? s.set[3] / s.v : 0;
        target = Math.min(target, 15);
        // CV an einem Akku: Gerät zieht keinen Strom (wie beim echten DL24P beobachtet)
      }
      s.i += (target - s.i) * Math.min(1, dt * 3);
      s.v = Math.max(0, ocv - s.i * 0.08 + (Math.random() - 0.5) * 0.002);
      if (s.load) {
        s.mAh += (s.i * 1000 * dt) / 3600;
        s.mWh += (s.v * s.i * 1000 * dt) / 3600;
        s.runSec += dt; // Gesamtzeit steht wie am Gerät während einer Übertemperatur-Pause
        const secs = s.runSec;
        if (s.mode !== 1 && s.v < s.cutoff) s.load = false;
        if (s.mode === 1 && secs > 8) s.load = false;
        if ((s.hours || s.minutes) && secs >= s.hours * 3600 + s.minutes * 60) s.load = false;
      }
      const heat = s.v * s.i;
      s.tempMos += ((24 + heat * 6) - s.tempMos) * dt * (s.hot ? 0.12 : 0.05);
      // Übertemperatur wie beim echten Gerät: Last und Lüfter aus, Neustart rund 10 K tiefer
      if (s.load && s.tempMos >= s.overTempMos) { s.load = false; s.hot = true; }
      else if (s.hot && s.tempMos <= s.overTempMos - Math.min(10, (s.overTempMos - 24) / 2)) { s.hot = false; s.load = true; }
      // Externer Fühler: erwärmt sich leicht mit; OTP EXT bricht den Test ab (kein Neustart)
      s.tempEts += ((21.3 + heat * 0.8) - s.tempEts) * dt * 0.05;
      if (s.load && s.tempEts >= s.overTempExt) s.load = false;
      s.fan += (((s.load ? 950 : 0) + (Math.random() - 0.5) * 30) - s.fan) * Math.min(1, dt * 0.6);
      if (!s.load && s.fan < 5) s.fan = 0;
    }
    function reply(type, fill) {
      const b = new Uint8Array(64);
      b.set([0xaa, 0x05, 0x01, type]);
      fill(new DataView(b.buffer), b);
      b[62] = 0xee; b[63] = 0xff;
      setTimeout(() => onReportBytes(b), 3);
    }
    function values() {
      step();
      reply(0x05, (v, b) => {
        const u = (o, x) => v.setUint32(o, Math.max(0, Math.round(x)), true);
        u(8, s.v * 1000); u(12, s.i * 1000); u(16, s.v * s.i * 1000);
        u(20, s.i > 0.0005 ? (s.v / s.i) * 1000 : 9999991);
        u(24, s.mWh); u(28, s.mAh * 1000);
        u(32, s.tempCpu * 1000); u(36, s.tempEts * 1000); u(40, s.tempMos * 1000); u(44, s.fan * 1000);
        u(52, s.load ? 1 : 0);
        b[60] = s.i > 0.001 ? 0x80 : 0;
      });
    }
    function settings() {
      reply(0x03, (v, b) => {
        const f = (o, x) => v.setFloat32(o, x, false);
        f(4, s.set[s.mode]);
        [s.calTemp, s.calVoltage, s.calCurrent].forEach((x, k) => f(8 + k * 4, x));
        f(20, s.cutoff);
        [36, 0.05, 25, s.overPower, s.overTempExt, s.overTempMos].forEach((x, k) => f(24 + k * 4, x));
        b.set([s.mode, s.language, s.brightness, s.standbyBrightness, s.standbyTime, s.hours, s.minutes], 48);
      });
    }
    return {
      stop() {},
      handle(fr) {
        const v = new DataView(fr.buffer, fr.byteOffset, fr.byteLength);
        const fl = () => v.getFloat32(4, false);
        switch (fr[3]) {
          case P.CMD.VALUES: return values();
          case P.CMD.SETTINGS: return settings();
          case P.CMD.SETPOINT: s.set[s.mode] = fl(); return undefined;
          case P.CMD.ZERO_DATA: s.mAh = 0; s.mWh = 0; return undefined;
          case P.CMD.ZERO_NOLOAD: return undefined;
          case P.CMD.CAL_TEMP: s.calTemp = fl(); return undefined;
          case P.CMD.CAL_VOLTAGE: s.calVoltage = fl(); return undefined;
          case P.CMD.CAL_CURRENT: s.calCurrent = fl(); return undefined;
          case P.CMD.CUTOFF: s.cutoff = fl(); return undefined;
          case P.CMD.LANGUAGE: if (fr[4] === 1 || fr[4] === 3) s.language = fr[4]; return undefined;
          case P.CMD.OVER_POWER: s.overPower = fl(); return undefined;
          case P.CMD.OVER_TEMP_EXT: s.overTempExt = fl(); return undefined;
          case P.CMD.OVER_TEMP_MOS: s.overTempMos = fl(); return undefined;
          case P.CMD.BRIGHTNESS: s.brightness = fr[7]; return undefined;
          case P.CMD.STANDBY_BRIGHTNESS: s.standbyBrightness = fr[7]; return undefined;
          case P.CMD.STANDBY_TIME: s.standbyTime = fr[7]; return undefined;
          case P.CMD.TIME: if (fr[7] === 1) s.hours = fr[4]; else if (fr[7] === 2) s.minutes = fr[4]; return undefined;
          case P.CMD.LOAD: s.load = fr[4] === 1; s.hot = false; if (s.load) { s.onAt = Date.now(); s.runSec = 0; } return undefined;
          case P.CMD.MODE_CC: s.mode = 0; return undefined;
          case P.CMD.MODE_CV: s.mode = 1; return undefined;
          case P.CMD.MODE_CR: s.mode = 2; return undefined;
          case P.CMD.MODE_CP: s.mode = 3; return undefined;
          default: return undefined;
        }
      },
    };
  }

  async function startDemo() {
    state.demo = createDemo();
    resetSession();
    setStatus('demo', 'status.demo');
    log(t('log.demoStarted'));
    await startPolling();
  }

  // ---------- Diagramm ----------
  const canvas = $('chart');
  const ctx = canvas.getContext('2d');
  let chartQueued = false;

  function scheduleChart() {
    if (chartQueued) return;
    chartQueued = true;
    requestAnimationFrame(() => { chartQueued = false; drawChart(); });
  }

  function cssVar(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }

  function niceRange(min, max) {
    if (!isFinite(min) || !isFinite(max)) return [0, 1];
    if (min === max) { const d = Math.abs(min) * 0.1 || 1; return [min - d, max + d]; }
    const pad = (max - min) * 0.08;
    return [min - pad, max + pad];
  }

  function fmtDur(s) {
    if (s < 60) return `${s}s`;
    if (s < 3600) return `${Math.floor(s / 60)}m${s % 60 ? pad2(s % 60) + 's' : ''}`;
    return `${Math.floor(s / 3600)}h${pad2(Math.floor(s / 60) % 60)}`;
  }

  // OTP = Over Temperature Protection; MOS = MOSFET, EXT = externer Fühler
  const otpLabel = (sn) => `OTP ${sn}`;
  const otpColor = (sn) => cssVar(sn === 'EXT' ? '--c-tempEts' : '--c-tempMos');
  const otpSensors = () => ['MOS', 'EXT'].filter((sn) => state.pauseSpans.some((sp) => (sp.sensor || 'MOS') === sn));
  const otpLegend = (sn) => t(sn === 'EXT' ? 'chart.otpAbort' : 'chart.otpPause', { otp: otpLabel(sn) });
  const legendText = (k, i) => t('chart.legend', { label: SERIES[k].label, unit: SERIES[k].unit, side: t(i ? 'chart.sideRight' : 'chart.sideLeft') });

  /** Was das Diagramm zeigt: Live-Fenster oder ein Test mit Vor- und Nachlauf. */
  function chartView() {
    const all = state.records;
    const last = all.length ? all[all.length - 1].t : Date.now();
    const test = selectedTest();
    if (test) {
      const { from, end } = testRange(test);
      const data = all.filter((r) => r.t >= from && r.t <= end);
      const t1 = Math.max(test.startAt + 1000, Math.min(end, last));
      return { data, t0: from, t1, ref: test.startAt, test };
    }
    const win = parseInt($('chartWindow').value, 10) * 1000;
    const data = win ? all.filter((r) => r.t >= last - win) : all;
    return { data, t0: win ? last - win : null, t1: last, ref: null, test: null };
  }
  /** Dauer mit Vorzeichen, z. B. +5m, −30s, 0 */
  function signedDur(ms) {
    const s = Math.round(ms / 1000);
    return s === 0 ? '±0' : `${s < 0 ? '−' : '+'}${fmtDur(Math.abs(s))}`;
  }
  function axisLabel(tm, t1, ref) {
    if (ref != null) return signedDur(tm - ref);
    const secAgo = Math.round((t1 - tm) / 1000);
    return secAgo === 0 ? t('chart.now') : `−${fmtDur(secAgo)}`;
  }

  function drawChart() {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) { canvas.width = w * dpr; canvas.height = h * dpr; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const leftKey = $('chartLeft').value;
    const rightKey = $('chartRight').value;
    const view = chartView();
    const { data, t0: v0, t1: v1, ref } = view;

    const pad = { l: 60, r: rightKey ? 60 : 16, t: 12, b: 28 };
    const pw = w - pad.l - pad.r, ph = h - pad.t - pad.b;
    const muted = cssVar('--muted'), grid = cssVar('--grid');
    ctx.font = '11px system-ui, sans-serif';

    // Achsauswahl in der Farbe der jeweiligen Kurve
    [['chartLeft', leftKey], ['chartRight', rightKey]].forEach(([id, k]) => {
      const lab = $(id).parentElement;
      lab.style.setProperty('--axis-color', k ? cssVar(SERIES[k].color) : '');
      lab.classList.toggle('empty', !k);
    });
    const leg = $('chartLegend');
    leg.innerHTML = '';
    otpSensors().forEach((sn) => {
      const span = document.createElement('span');
      span.title = t(sn === 'MOS' ? 'chart.otpPauseTitle' : 'chart.otpAbortTitle');
      span.innerHTML = `<i style="background:${otpColor(sn)};opacity:.5"></i>${otpLegend(sn)}`;
      leg.appendChild(span);
    });

    if (data.length < 2) {
      chartGeo = null;
      $('chartTip').hidden = true;
      ctx.fillStyle = muted;
      ctx.textAlign = 'center';
      ctx.fillText(t('chart.noData'), w / 2, h / 2);
      return;
    }

    const t0 = v0 != null ? v0 : data[0].t;
    const t1 = v1;
    const x = (t) => pad.l + ((t - t0) / Math.max(1, t1 - t0)) * pw;

    ctx.strokeStyle = grid; ctx.lineWidth = 1;
    ctx.fillStyle = muted; ctx.textAlign = 'center';
    for (let i = 0; i <= 5; i++) {
      const gx = pad.l + (pw * i) / 5;
      ctx.beginPath(); ctx.moveTo(gx, pad.t); ctx.lineTo(gx, pad.t + ph); ctx.stroke();
      ctx.fillText(axisLabel(t0 + ((t1 - t0) * i) / 5, t1, ref), gx, h - 8);
    }
    for (let i = 0; i <= 4; i++) {
      const gy = pad.t + (ph * i) / 4;
      ctx.beginPath(); ctx.moveTo(pad.l, gy); ctx.lineTo(pad.l + pw, gy); ctx.stroke();
    }

    // Übertemperatur-Pausen schraffiert hinterlegen, Farbe/Beschriftung je Fühler
    for (const sp of state.pauseSpans) {
      const warn = otpColor(sp.sensor);
      if (sp.abort) {
        if (sp.from < t0 || sp.from > t1) continue;
        const xa = x(sp.from);
        ctx.save();
        ctx.strokeStyle = warn; ctx.lineWidth = 2; ctx.setLineDash([5, 4]);
        ctx.beginPath(); ctx.moveTo(xa, pad.t); ctx.lineTo(xa, pad.t + ph); ctx.stroke();
        ctx.restore();
        ctx.fillStyle = warn; ctx.textAlign = xa > pad.l + pw - 60 ? 'right' : 'left';
        ctx.fillText(t('chart.otpAbortMark', { otp: otpLabel(sp.sensor) }), xa + (ctx.textAlign === 'right' ? -4 : 4), pad.t + 12);
        continue;
      }
      const a = Math.max(sp.from, t0), b = Math.min(sp.to == null ? t1 : sp.to, t1);
      if (b <= a) continue;
      const xa = x(a), xb = Math.max(x(b), xa + 2);
      ctx.save();
      ctx.beginPath(); ctx.rect(xa, pad.t, xb - xa, ph); ctx.clip();
      ctx.globalAlpha = 0.12; ctx.fillStyle = warn; ctx.fillRect(xa, pad.t, xb - xa, ph);
      ctx.globalAlpha = 0.45; ctx.strokeStyle = warn; ctx.lineWidth = 1;
      ctx.beginPath();
      for (let k = xa - ph; k < xb; k += 8) { ctx.moveTo(k, pad.t + ph); ctx.lineTo(k + ph, pad.t); }
      ctx.stroke();
      ctx.restore();
      if (xb - xa > 34) {
        ctx.fillStyle = warn; ctx.textAlign = 'center';
        ctx.fillText(otpLabel(sp.sensor), (xa + xb) / 2, pad.t + 12);
      }
    }

    // Teststart und -ende in der Testansicht markieren
    if (view.test) {
      const r = view.test;
      [[r.startAt, t('test.start')], [r.endAt, t('test.end')]].forEach(([tm, label]) => {
        if (tm == null || tm < t0 || tm > t1) return;
        const xm = x(tm);
        ctx.save();
        ctx.strokeStyle = muted; ctx.lineWidth = 1; ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.moveTo(xm, pad.t); ctx.lineTo(xm, pad.t + ph); ctx.stroke();
        ctx.restore();
        ctx.fillStyle = muted; ctx.textAlign = xm > pad.l + pw - 40 ? 'right' : 'left';
        ctx.fillText(label, xm + (ctx.textAlign === 'right' ? -4 : 4), pad.t + ph - 6);
      });
    }

    const scales = [];
    function series(key, side) {
      const s = SERIES[key];
      const vals = data.map((r) => r[key]).filter((v) => v != null && isFinite(v));
      const [mn, mx] = niceRange(Math.min(...vals), Math.max(...vals));
      const y = (v) => pad.t + ph - ((v - mn) / (mx - mn)) * ph;
      const color = cssVar(s.color);
      scales.push({ key, y, color });
      ctx.fillStyle = color;
      ctx.textAlign = side === 'l' ? 'right' : 'left';
      for (let i = 0; i <= 4; i++) {
        const v = mn + ((mx - mn) * (4 - i)) / 4;
        ctx.fillText(fmt(v, s.dec), side === 'l' ? pad.l - 6 : pad.l + pw + 6, pad.t + (ph * i) / 4 + 4);
      }
      ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.lineJoin = 'round';
      ctx.beginPath();
      let started = false;
      for (const r of data) {
        if (r[key] == null || !isFinite(r[key])) continue;
        const px = x(r.t), py = y(r[key]);
        if (!started) { ctx.moveTo(px, py); started = true; } else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
    series(leftKey, 'l');
    if (rightKey) series(rightKey, 'r');
    chartGeo = { t0, t1, x, pad, pw, ph, data, scales, ref };
    drawHover();
  }

  // ---------- Diagramm: Werte unter dem Mauszeiger ----------
  let chartGeo = null;  // Geometrie der letzten Zeichnung
  let hoverX = null;    // Mausposition (CSS-Pixel im Canvas) oder null

  /** Messpunkt mit der nächstgelegenen Zeit (binäre Suche, data ist zeitlich sortiert). */
  function nearestRecord(data, t) {
    let lo = 0, hi = data.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (data[mid].t < t) lo = mid; else hi = mid;
    }
    return Math.abs(data[lo].t - t) <= Math.abs(data[hi].t - t) ? data[lo] : data[hi];
  }

  function drawHover() {
    const tip = $('chartTip');
    const g = chartGeo;
    if (hoverX == null || !g || hoverX < g.pad.l || hoverX > g.pad.l + g.pw) { tip.hidden = true; return; }
    const tAt = g.t0 + ((hoverX - g.pad.l) / g.pw) * (g.t1 - g.t0);
    const r = nearestRecord(g.data, tAt);
    const px = g.x(r.t);
    // senkrechte Linie und Punkte auf den Kurven
    ctx.save();
    ctx.strokeStyle = cssVar('--muted'); ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.moveTo(px, g.pad.t); ctx.lineTo(px, g.pad.t + g.ph); ctx.stroke();
    ctx.setLineDash([]);
    for (const sc of g.scales) {
      const v = r[sc.key];
      if (v == null || !isFinite(v)) continue;
      ctx.fillStyle = sc.color; ctx.strokeStyle = cssVar('--card'); ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(px, sc.y(v), 4, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    ctx.restore();
    // Tooltip
    const clock = new Date(r.t).toLocaleTimeString(I18N.locale());
    let rel;
    if (g.ref != null) rel = `T${signedDur(r.t - g.ref)}`;
    else { const ago = Math.round((g.t1 - r.t) / 1000); rel = ago ? `−${fmtDur(ago)}` : ''; }
    let html = `<div class="tt-time">${clock}${rel ? ` · ${rel}` : ''}</div>`;
    for (const sc of g.scales) {
      const s = SERIES[sc.key];
      html += `<div><i style="background:${sc.color}"></i>${s.label}: <b>${fmt(r[sc.key], s.dec)}</b> ${s.unit}</div>`;
    }
    const sp = state.pauseSpans.find((p) => !p.abort && r.t >= p.from && r.t <= (p.to == null ? Infinity : p.to));
    html += `<div class="tt-note">${sp ? t('chart.otpPause', { otp: otpLabel(sp.sensor) }) : ''}</div>`;
    if (!sp) html += `<div style="color:var(--muted)">${t('chart.loadState', { state: t(r.load ? 'metrics.on' : 'metrics.off') })}</div>`;
    tip.innerHTML = html.replace('<div class="tt-note"></div>', '');
    tip.hidden = false;
    // neben den Cursor setzen, am Rand auf die andere Seite
    const ox = canvas.offsetLeft, oy = canvas.offsetTop;
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let left = ox + px + 12;
    if (left + tw > ox + g.pad.l + g.pw) left = ox + px - 12 - tw;
    tip.style.left = `${Math.max(ox, left)}px`;
    tip.style.top = `${oy + Math.max(g.pad.t, Math.min(g.pad.t + g.ph - th, g.pad.t + 8))}px`;
  }

  canvas.addEventListener('mousemove', (e) => { hoverX = e.offsetX; drawChart(); });
  canvas.addEventListener('mouseleave', () => { hoverX = null; drawChart(); });

  function fillChartSelects() {
    const left = $('chartLeft').value || 'voltage';
    const right = $('chartLeft').options.length ? $('chartRight').value : 'current';
    const opts = Object.entries(SERIES).map(([k, s]) => `<option value="${k}">${s.label}</option>`).join('');
    $('chartLeft').innerHTML = opts;
    $('chartRight').innerHTML = '<option value="">–</option>' + opts;
    $('chartLeft').value = left;
    $('chartRight').value = right;
  }

  // ---------- Verlauf als PNG ----------
  function exportChartPng() {
    const view = chartView();
    if (view.data.length < 2) { log(t('log.noChartData'), 'err'); return; }
    drawChart();
    const test = view.test;
    const dpr = window.devicePixelRatio || 1;
    const head = (test ? 62 : 44) * dpr, foot = 30 * dpr;
    const out = document.createElement('canvas');
    out.width = canvas.width;
    out.height = canvas.height + head + foot;
    const c = out.getContext('2d');
    c.fillStyle = cssVar('--card');
    c.fillRect(0, 0, out.width, out.height);
    c.scale(dpr, dpr);
    const w = out.width / dpr;
    c.fillStyle = cssVar('--text');
    c.font = '600 15px system-ui, sans-serif';
    c.textBaseline = 'middle';
    c.fillText(test ? `${t('chart.pngTitle')} · ${testLabel(test)}` : t('chart.pngTitle'), 12, 22);
    c.fillStyle = cssVar('--muted');
    c.font = '12px system-ui, sans-serif';
    if (test) {
      const parts = [testResult(test), test.mode ? `${test.mode} ${fmt(test.setpoint, 3)} ${test.unit}` : '', reasonText(test.reason) || t('test.running')];
      c.fillText(parts.filter(Boolean).join(' · '), 12, 44);
    }
    c.textAlign = 'right';
    c.fillText(new Date(test ? test.startAt : Date.now()).toLocaleString(I18N.locale()), w - 12, 22);
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.drawImage(canvas, 0, head);
    c.scale(dpr, dpr);
    // Legende
    c.textAlign = 'left';
    let x = 12;
    const y = (head + canvas.height) / dpr + 15;
    [$('chartLeft').value, $('chartRight').value].filter(Boolean).forEach((k, i) => {
      const s = SERIES[k];
      c.fillStyle = cssVar(s.color);
      c.fillRect(x, y - 2, 14, 3);
      c.fillStyle = cssVar('--muted');
      const text = legendText(k, i);
      c.fillText(text, x + 20, y);
      x += 20 + c.measureText(text).width + 24;
    });
    otpSensors().forEach((sn) => {
      c.fillStyle = otpColor(sn);
      c.globalAlpha = 0.5; c.fillRect(x, y - 5, 14, 10); c.globalAlpha = 1;
      c.fillStyle = cssVar('--muted');
      const text = otpLegend(sn);
      c.fillText(text, x + 20, y);
      x += 20 + c.measureText(text).width + 24;
    });
    c.textAlign = 'right';
    c.fillStyle = cssVar('--muted');
    c.fillText(t('footer.png'), w - 12, y);
    out.toBlob((blob) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = exportName(t('chart.pngFile'), test, 'png');
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      log(t('log.pngSaved'));
    }, 'image/png');
  }

  /** Dateiname: Präfix, ggf. Testname/-nummer, Zeitstempel */
  function exportName(prefix, test, ext) {
    const stamp = new Date(test ? test.startAt : Date.now()).toISOString().replace(/[:.]/g, '-').slice(0, 19);
    let part = '';
    if (test) {
      const slug = (test.name || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
      part = `_${t('csv.testPrefix')}${test.id}${slug ? '-' + slug : ''}`;
    }
    return `${prefix}${part}_${stamp}.${ext}`;
  }

  // ---------- CSV ----------
  function exportCsv() {
    const view = chartView();
    const test = view.test;
    const records = test ? view.data : state.records;
    if (!records.length) { log(t('log.noExport'), 'err'); return; }
    // Trenn- und Dezimalzeichen je Sprache, damit Excel die Datei direkt richtig öffnet
    const sep = t('csv.sep'), dec = t('csv.dec');
    const num = (v, d) => (v == null ? '' : v === Infinity ? '' : v.toFixed(d).replace('.', dec));
    const cell = (v) => (String(v).includes(sep) || /["\n]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : v);
    const head = (test ? [t('csv.relTime')] : []).concat(t('csv.head')).join(sep);
    const rows = records.map((r) => (test ? [num((r.t - test.startAt) / 1000, 1)] : []).concat([
      new Date(r.t).toISOString(), num(r.voltage, 3), num(r.current, 3), num(r.power, 3), num(r.resistance, 3),
      num(r.capacity, 3), num(r.energy, 3), num(r.tempMos, 3), num(r.tempEts, 3), num(r.tempCpu, 3), num(r.fan, 0), r.load ? 1 : 0,
    ]).join(sep));
    // Kenndaten des Tests oberhalb der Tabelle
    let meta = '';
    if (test) {
      const { cap, en } = testDelta(test);
      const lines = [
        [t('test.title'), testLabel(test)],
        [t('test.start'), new Date(test.startAt).toISOString()],
        [t('test.end'), test.endAt ? new Date(test.endAt).toISOString() : ''],
        [t('test.duration'), fmtClock(testDurSec(test))],
        [t('test.reason'), reasonText(test.reason) || t('test.running')],
        [t('test.mode'), test.mode ? `${test.mode} ${num(test.setpoint, 3)} ${test.unit}` : ''],
        [t('test.capacity') + ' (mAh)', num(cap, 1)],
        [t('test.energy') + ' (Wh)', num(en, 3)],
        [t('test.counters'), t(test.zeroed ? 'test.zeroedYes' : 'test.zeroedNo')],
      ];
      meta = lines.map(([k, v]) => `${cell(k)}${sep}${cell(v)}`).join('\n') + '\n\n';
    }
    const blob = new Blob(['﻿' + meta + head + '\n' + rows.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = exportName(t('csv.file'), test, 'csv');
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ---------- Bedienelemente ----------
  function readNum(id, min, max, label) {
    const v = parseFloat($(id).value);
    if (!(v >= min && v <= max)) { log(t('log.numRange', { name: label, min, max }), 'err'); return null; }
    return v;
  }

  $('btnConnect').addEventListener('click', connect);
  $('btnDisconnect').addEventListener('click', disconnect);
  $('btnDemo').addEventListener('click', startDemo);

  document.querySelectorAll('#modeTabs .tab').forEach((t) =>
    t.addEventListener('click', () => switchMode(Number(t.dataset.mode))));
  // Ein Knopf: richtet sich nach dem vom Gerät gemeldeten Laststatus
  $('btnToggle').addEventListener('click', () => {
    if (state.load) { state.stopSentAt = Date.now(); send(P.build.loadOff(), t('tx.stop')); }
    else if (state.test && state.test.pause) {
      // Last ist schon aus; Stopp soll den automatischen Neustart nach dem Abkühlen verhindern
      send(P.build.loadOff(), t('tx.stopPause'));
      finishTest(R('reason.stoppedInPause'));
      updateToggle();
      renderTimer();
    } else startTest();
  });

  /** Test starten; optional vorher die Gerätezähler nullen und auf die Bestätigung warten. */
  async function startTest() {
    if (state.starting) return;
    state.starting = true;
    updateToggle();
    try {
      if ($('optZero').checked) {
        const d = state.lastValues;
        if (d) log(t('log.zeroBefore', { mah: fmt(d.capacity, 1), wh: fmt(d.energy, 3) }), 'info');
        const sentAt = Date.now();
        await send(P.build.zeroData(), t('tx.zeroData'));
        const until = sentAt + 3000 + 2 * pollInterval();
        let ok = false;
        while (Date.now() < until && isConnected()) {
          await sleep(100);
          const v = state.lastValues;
          if (v && state.lastRx > sentAt && v.capacity < 0.05 && v.energy < 0.0005) { ok = true; break; }
        }
        if (!ok) { log(t('test.zeroFailed'), 'err'); return; }
        state.zeroedAt = Date.now();
        log(t('test.zeroed'), 'rx');
      }
      if (!isConnected()) return;
      state.startSentAt = Date.now();
      await send(P.build.loadOn(), t('tx.start'));
    } finally {
      state.starting = false;
      updateToggle();
    }
  }

  // ---------- Testoptionen: im Browser merken ----------
  const TEST_OPTS = 'dl24p.testOptions';
  try {
    const o = JSON.parse(localStorage.getItem(TEST_OPTS) || '{}');
    if (typeof o.zero === 'boolean') $('optZero').checked = o.zero;
    if (typeof o.capture === 'boolean') $('optCapture').checked = o.capture;
    if (Number.isFinite(o.pre)) $('preRoll').value = o.pre;
    if (Number.isFinite(o.post)) $('postRoll').value = o.post;
  } catch (e) { /* kein Speicher verfügbar */ }
  function saveTestOpts() {
    ['preRoll', 'postRoll'].forEach((id) => {
      const v = parseInt($(id).value, 10);
      $(id).value = Number.isFinite(v) ? Math.max(0, Math.min(600, v)) : 0;
    });
    const o = { zero: $('optZero').checked, capture: $('optCapture').checked, pre: +$('preRoll').value, post: +$('postRoll').value };
    try { localStorage.setItem(TEST_OPTS, JSON.stringify(o)); } catch (e) { /* egal */ }
    updateToggle();
  }
  ['optZero', 'optCapture', 'preRoll', 'postRoll'].forEach((id) => $(id).addEventListener('change', saveTestOpts));
  // Name gilt für den nächsten Test und – solange er läuft – auch für den aktuellen
  $('testName').addEventListener('input', () => {
    const r = state.test && state.test.rec;
    if (r) { r.name = $('testName').value.trim(); store.touch(); fillSourceSelect(); renderTestInfo(); }
  });
  $('testInfoName').addEventListener('input', () => {
    const r = selectedTest();
    if (!r) return;
    r.name = $('testInfoName').value.trim();
    store.touch();
    if (state.test && state.test.rec === r) $('testName').value = r.name;
    fillSourceSelect();
  });
  $('chartSource').addEventListener('change', () => {
    $('chartWindow').disabled = $('chartSource').value !== 'live';
    renderClearButton();
    renderTestInfo();
    drawChart();
  });

  // ---------- Entladezeit: Schnellwahl und Minuten-Übertrag ----------
  const timeFieldMinutes = () => (parseInt($('inHour').value, 10) || 0) * 60 + (parseInt($('inMin').value, 10) || 0);
  function setTimeFields(total) {
    total = Math.max(0, Math.min(total, 99 * 60 + 59));
    $('inHour').value = Math.floor(total / 60);
    $('inMin').value = total % 60;
    updateDirty();
  }
  function updatePresets() {
    const total = timeFieldMinutes();
    document.querySelectorAll('#timePresets .chip').forEach((c) =>
      c.classList.toggle('on', Number(c.dataset.min) === total));
  }
  document.querySelectorAll('#timePresets .chip').forEach((c) =>
    c.addEventListener('click', () => setTimeFields(Number(c.dataset.min))));
  // 90 min → 1 h 30 min (beim Verlassen des Felds)
  $('inMin').addEventListener('change', () => {
    const m = parseInt($('inMin').value, 10) || 0;
    if (m > 59 || m < 0) setTimeFields(timeFieldMinutes());
  });

  FIELDS.forEach((f) => {
    $(f.id).addEventListener('input', updateDirty);
    $(f.id).addEventListener('keydown', (e) => { if (e.key === 'Enter' && !$('btnSave').disabled) save(); });
  });
  $('inSet').addEventListener('input', renderSetLimit);
  $('btnSave').addEventListener('click', save);
  $('btnRevert').addEventListener('click', revert);
  $('btnChartPng').addEventListener('click', exportChartPng);
  // Lade-Abschaltung: setzen und prüfen, ob das Gerät den Wert übernimmt
  async function setCharge(key, inputId, max, name, unit, dec, build) {
    const v = readNum(inputId, 0, max, name);
    if (v == null) return;
    await send(build(v), `${name} ${fmt(v, dec)} ${unit}`);
    await sleep(1500);
    const now = state.settings && state.settings[key];
    if (now != null && Math.abs(now - v) < 10 ** -dec / 2) log(t('log.chargeOk', { name, v: `${fmt(now, dec)} ${unit}` }), 'rx');
    else log(t('log.chargeFailed', { name, v: now == null ? '–' : `${fmt(now, dec)} ${unit}` }), 'err');
  }
  $('btnFullU').addEventListener('click', () => setCharge('chargeCutoffV', 'inFullU', 200, t('expert.chargeU'), 'V', 2, P.build.fullU));
  $('btnFullI').addEventListener('click', () => setCharge('chargeCutoffA', 'inFullI', 40, t('expert.chargeI'), 'A', 3, P.build.fullI));
  $('btnTx').addEventListener('click', () => {
    let bytes;
    try { bytes = P.fromHex($('txHex').value); } catch (e) { log(t('expert.badHex'), 'err'); return; }
    if (bytes.length > P.REPORT_SIZE) { log(t('expert.max64'), 'err'); return; }
    const f = new Uint8Array(P.REPORT_SIZE);
    f.set(bytes);
    send(f, t('tx.raw'));
  });

  // Messintervall: merken (nur in diesem Browser) und bei laufender Abfrage sofort übernehmen
  try {
    const saved = localStorage.getItem('dl24p.pollInterval');
    if (saved && [...$('pollInterval').options].some((o) => o.value === saved)) $('pollInterval').value = saved;
  } catch (e) { /* kein Speicher verfügbar */ }
  $('pollInterval').addEventListener('change', () => {
    try { localStorage.setItem('dl24p.pollInterval', $('pollInterval').value); } catch (e) { /* egal */ }
    if (state.pollTimer) startValueTimer();
    log(t('log.interval', { v: $('pollInterval').selectedOptions[0].textContent }));
  });

  function renderPauseButton() {
    setIconButton($('btnPause'), state.paused ? 'play' : 'pause', t(state.paused ? 'chart.resume' : 'chart.pause'));
    $('btnPause').setAttribute('aria-pressed', state.paused ? 'true' : 'false');
  }
  $('btnPause').addEventListener('click', () => {
    state.paused = !state.paused;
    renderPauseButton();
  });
  $('btnExport').addEventListener('click', exportCsv);
  // ---------- Löschen: je nach Auswahl unter „Daten“ ein Test (mit Messpunkten) oder alles ----------
  /** Zeitabschnitte eines Tests, die keinem anderen Test gehören (Vor-/Nachlauf können sich überschneiden). */
  function exclusiveParts(r) {
    const { from, end } = testRange(r);
    let parts = [[from, end]];
    state.tests.filter((x) => x !== r).forEach((o) => {
      const { from: a, end: b } = testRange(o);
      parts = parts.flatMap(([p, q]) => {
        if (b < p || a > q) return [[p, q]];
        const out = [];
        if (a > p) out.push([p, a - 1]);
        if (b < q) out.push([b + 1, q]);
        return out;
      });
    });
    return parts;
  }
  const inParts = (tm, parts) => parts.some(([a, b]) => tm >= a && tm <= b);

  function renderClearButton() {
    const r = selectedTest();
    const btn = $('btnClear');
    const label = !r ? t('chart.clearAll') : testRunning(r) ? t('chart.clearRunning') : t('chart.clearTest', { label: testLabel(r) });
    btn.title = label;
    btn.setAttribute('aria-label', label);
    btn.disabled = !!(r && testRunning(r));
  }

  function deleteTest(r) {
    if (testRunning(r)) return;
    const parts = exclusiveParts(r);
    const n = state.records.reduce((k, x) => k + (inParts(x.t, parts) ? 1 : 0), 0);
    if (!confirm(t('test.confirmDelete', { label: testLabel(r), points: t('chart.pointsWith', { n }) }))) return;
    state.records = state.records.filter((x) => !inParts(x.t, parts));
    state.pauseSpans = state.pauseSpans.filter((sp) => sp.to == null || !inParts(sp.from, parts));
    state.tests = state.tests.filter((x) => x !== r);
    store.removeParts(parts);
    log(t('log.testDeleted', { label: testLabel(r), points: t('chart.pointsWith', { n }) }));
    $('chartSource').value = 'live';
    fillSourceSelect();
  }

  function clearAll() {
    const kept = state.tests.filter((r) => testRunning(r));
    const nTests = state.tests.length - kept.length;
    if ((state.records.length || nTests) && !confirm(t('chart.confirmClear', { points: t('chart.points', { n: state.records.length }), tests: t('log.restoredTests', { n: nTests }) }))) return;
    state.records = [];
    state.pauseSpans = state.pauseSpans.filter((sp) => sp.to == null);
    state.tests = kept;
    if (!kept.length) state.testSeq = 0; // Nummerierung beginnt wieder bei 1
    store.clear().then(() => store.touch());
    log(t('log.clearedAll'));
    fillSourceSelect();
  }

  $('btnClear').addEventListener('click', () => {
    const r = selectedTest();
    if (r) deleteTest(r); else clearAll();
    renderTestInfo();
    renderRecCount();
    drawChart();
  });
  $('btnLogClear').addEventListener('click', () => ($('log').innerHTML = ''));
  $('btnLogCopy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('log').innerText); log(t('log.copied')); }
    catch (e) { log(t('log.copyFailed', { msg: e.message }), 'err'); }
  });

  ['chartLeft', 'chartRight', 'chartWindow'].forEach((id) => $(id).addEventListener('change', drawChart));
  new ResizeObserver(scheduleChart).observe(canvas);
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', scheduleChart);

  // ---------- Sprache der Oberfläche ----------
  function renderRecCount() {
    $('recCount').textContent = t('chart.points', { n: state.records.length });
  }
  function fillLangSelect() {
    $('uiLang').innerHTML = I18N.languages().map((l) => `<option value="${l.code}">${l.name}</option>`).join('');
    $('uiLang').value = I18N.lang;
  }
  $('uiLang').addEventListener('change', () => I18N.set($('uiLang').value));
  /** Nach einem Sprachwechsel alles neu beschriften, was nicht über data-i18n läuft. */
  I18N.onChange(() => {
    $('uiLang').value = I18N.lang;
    if (state.status) setStatus(state.status.kind, state.status.key, state.status.params);
    fillChartSelects();
    fillSourceSelect();
    renderTestInfo();
    renderRecCount();
    renderPauseButton();
    renderLogBadge();
    updateToggle();
    renderTimer();
    updateDirty();
    updateDvDirty();
    if (state.settings) onSettings(state.settings);
    if (state.lastValues) renderValues(state.lastValues, Date.now());
    else { $('setLimit').textContent = ''; }
    drawChart();
    log(t('log.language'));
  });

  // ---------- Start ----------
  fillLangSelect();
  fillChartSelects();
  fillSourceSelect();
  renderRecCount();
  renderPauseButton();
  setStatus('', 'status.disconnected');
  drawChart();
  ticker.every('store', 5000, () => store.flush());
  // Beim Verlassen der Seite und beim Wechsel in den Hintergrund sofort sichern
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') store.flush(); });
  window.addEventListener('pagehide', () => store.flush());
  window.addEventListener('beforeunload', (e) => {
    store.flush();
    if (state.test || state.starting) { e.preventDefault(); e.returnValue = ''; }
  });
  restoreSaved().finally(startup);
  function startup() {
  if (!('hid' in navigator)) {
    $('hidWarning').hidden = false;
    log(t('log.noWebHid'), 'err');
  } else {
    // Bereits erlaubtes Gerät automatisch verbinden
    navigator.hid.getDevices().then((list) => {
      const d = list.find((x) => x.vendorId === P.VID && x.productId === P.PID);
      if (d) {
        log(t('log.autoConnect'));
        openDevice(d).catch((e) => { log(t('log.connectFailed', { msg: e.message }), 'err'); setStatus('', 'status.disconnected'); });
      } else {
        log(t('log.ready', { connect: t('top.connect') }));
      }
    });
  }
  }
})();
