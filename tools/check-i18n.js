#!/usr/bin/env node
/*
 * Prüft die Übersetzungen: node tools/check-i18n.js
 *  - Schlüssel, die in einer Sprache fehlen (verglichen mit Deutsch)
 *  - Schlüssel, die index.html oder app.js benutzen, die es aber nicht gibt
 *  - Schlüssel, die nirgends benutzt werden
 *  - abweichende Platzhalter ({n}, {name} …) zwischen den Sprachen
 * Exit-Code 1, wenn etwas fehlt oder Platzhalter abweichen.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

// Sprachdateien wie im Browser laden
const sandbox = { navigator: { languages: [] }, console };
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(read('i18n/i18n.js'), sandbox);
const langFiles = fs.readdirSync(path.join(root, 'i18n')).filter((f) => /^[a-z]{2}\.js$/.test(f));
for (const f of langFiles) vm.runInContext(read('i18n/' + f), sandbox);
const dicts = sandbox.I18N._dicts;

/** Alle Blatt-Schlüssel; {one, other} und Listen zählen als ein Blatt. */
function flatten(o, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(o)) {
    const key = prefix ? `${prefix}.${k}` : k;
    const leaf = typeof v !== 'object' || Array.isArray(v) || 'one' in v || 'other' in v;
    if (leaf) out[key] = v; else flatten(v, key, out);
  }
  return out;
}
const placeholders = (v) => {
  const text = typeof v === 'string' ? v : Array.isArray(v) ? '' : Object.values(v).join(' ');
  return [...new Set((text.match(/\{\w+\}/g) || []))].sort().join(' ');
};

const flat = Object.fromEntries(Object.entries(dicts).map(([c, d]) => [c, flatten(d)]));
const ref = flat.de;
let problems = 0;
const report = (title, list) => {
  if (!list.length) return;
  console.log(`\n${title} (${list.length}):`);
  list.forEach((l) => console.log('  ' + l));
};

// 1. Vollständigkeit und Platzhalter je Sprache
for (const [code, keys] of Object.entries(flat)) {
  if (code === 'de') continue;
  const missing = Object.keys(ref).filter((k) => !(k in keys));
  const extra = Object.keys(keys).filter((k) => !(k in ref));
  const ph = Object.keys(ref).filter((k) => k in keys && placeholders(ref[k]) !== placeholders(keys[k]))
    .map((k) => `${k}: de [${placeholders(ref[k])}] ≠ ${code} [${placeholders(keys[k])}]`);
  report(`[${code}] fehlt (wird deutsch angezeigt)`, missing);
  report(`[${code}] gibt es nur hier, nicht in de`, extra);
  report(`[${code}] Platzhalter weichen ab`, ph);
  problems += missing.length + ph.length;
}

// 2. Benutzte Schlüssel
const html = read('index.html');
const js = read('app.js');
const used = new Set();
const dynamicPrefixes = new Set();
for (const m of html.matchAll(/data-i18n(?:-[a-z-]+)?="([\w.]+)"/g)) used.add(m[1]);
for (const m of js.matchAll(/\bt[r]?\(\s*'([\w.]+)'/g)) used.add(m[1]);
for (const m of js.matchAll(/\bR\(\s*'([\w.]+)'/g)) used.add(m[1]); // Gründe für das Testende
for (const m of js.matchAll(/\?\s*'([a-z]+\.[\w.]+)'\s*:\s*'([a-z]+\.[\w.]+)'/g)) { used.add(m[1]); used.add(m[2]); }
for (const m of js.matchAll(/labelKey:\s*'([\w.]+)'/g)) used.add(m[1]);
for (const m of js.matchAll(/setStatus\([^,]*,\s*'([\w.]+)'/g)) used.add(m[1]);
for (const m of js.matchAll(/\d:\s*'(dv\.[\w.]+)'/g)) used.add(m[1]);
for (const m of js.matchAll(/t\(`([\w.]+)\.\$\{/g)) dynamicPrefixes.add(m[1] + '.');
// Schlüssel, die i18n.js selbst liest
['meta.name', 'meta.locale', 'meta.title', 'meta.short'].forEach((k) => used.add(k));

const unknown = [...used].filter((k) => !(k in ref));
const unused = Object.keys(ref).filter((k) => !used.has(k) && ![...dynamicPrefixes].some((p) => k.startsWith(p)));
report('Im Code benutzt, aber nicht in de.js', unknown);
report('In de.js, aber anscheinend nicht benutzt', unused);
problems += unknown.length;

console.log(`\n${Object.keys(dicts).join(', ')}: ${Object.keys(ref).length} Schlüssel, ${used.size} direkt benutzt` +
  (dynamicPrefixes.size ? `, dynamisch: ${[...dynamicPrefixes].join(' ')}` : ''));
console.log(problems ? `${problems} Problem(e)` : 'Alles in Ordnung');
process.exit(problems ? 1 : 0);
