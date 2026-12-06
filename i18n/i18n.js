/*
 * DL24P Konsole – Übersetzungen
 *
 * Sprachdateien liegen als JS daneben (i18n/de.js, i18n/en.js …) und rufen I18N.add(code, texte) auf.
 * So funktioniert die Seite auch ohne Webserver (index.html per Doppelklick).
 *
 * Texte:   I18N.t('bereich.schluessel', { platzhalter: wert })  →  "… {platzhalter} …" wird ersetzt
 * Mehrzahl: { one: '{n} Änderung', other: '{n} Änderungen' } – gewählt über params.n
 * HTML:    data-i18n="schluessel" (Text), data-i18n-title, data-i18n-aria-label, data-i18n-placeholder
 * Fehlt ein Schlüssel in einer Sprache, wird der deutsche Text verwendet.
 */
(function (root) {
  'use strict';

  const FALLBACK = 'de';
  const STORAGE_KEY = 'dl24p.lang';
  const dicts = {};
  const listeners = [];
  const ATTRS = [['data-i18n-title', 'title'], ['data-i18n-aria-label', 'aria-label'], ['data-i18n-placeholder', 'placeholder']];

  function lookup(dict, key) {
    return key.split('.').reduce((o, k) => (o != null && o[k] !== undefined ? o[k] : undefined), dict);
  }

  function preferred() {
    let saved = null;
    try { saved = localStorage.getItem(STORAGE_KEY); } catch (e) { /* kein Speicher */ }
    if (saved && dicts[saved]) return saved;
    for (const l of navigator.languages || [navigator.language || '']) {
      const code = String(l).slice(0, 2).toLowerCase();
      if (dicts[code]) return code;
    }
    return FALLBACK;
  }

  const I18N = {
    lang: FALLBACK,

    add(code, dict) { dicts[code] = dict; },

    languages() { return Object.keys(dicts).map((code) => ({ code, name: lookup(dicts[code], 'meta.name') || code })); },

    has(key) { return lookup(dicts[I18N.lang], key) !== undefined || lookup(dicts[FALLBACK], key) !== undefined; },

    t(key, params) {
      let v = lookup(dicts[I18N.lang], key);
      if (v === undefined) v = lookup(dicts[FALLBACK], key);
      if (v === undefined) { console.warn('i18n: Schlüssel fehlt:', key); return key; }
      if (v && typeof v === 'object' && !Array.isArray(v) && ('one' in v || 'other' in v)) {
        v = params && params.n === 1 ? v.one : v.other;
      }
      if (typeof v !== 'string' || !params) return v;
      return v.replace(/\{(\w+)\}/g, (m, k) => (params[k] !== undefined ? params[k] : m));
    },

    /** Gebietsschema für Zahlen und Datum (z. B. de-DE, en-US). */
    locale() { return I18N.t('meta.locale'); },

    /** Alle markierten Elemente unterhalb von root übersetzen. */
    apply(rootEl) {
      const r = rootEl || document;
      r.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = I18N.t(el.dataset.i18n); });
      ATTRS.forEach(([data, attr]) => r.querySelectorAll(`[${data}]`).forEach((el) => el.setAttribute(attr, I18N.t(el.getAttribute(data)))));
      if (!rootEl) {
        document.documentElement.lang = I18N.lang;
        document.title = I18N.t('meta.title');
      }
    },

    set(code) {
      if (!dicts[code] || code === I18N.lang) return;
      I18N.lang = code;
      try { localStorage.setItem(STORAGE_KEY, code); } catch (e) { /* egal */ }
      I18N.apply();
      listeners.forEach((fn) => fn(code));
    },

    onChange(fn) { listeners.push(fn); },

    init() {
      I18N.lang = preferred();
      I18N.apply();
    },

    /** Für das Prüfskript */
    _dicts: dicts,
  };

  root.I18N = I18N;
})(typeof window !== 'undefined' ? window : globalThis);
