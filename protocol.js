/*
 * Atorch DL24P – USB-HID-Protokoll
 * Abgeleitet aus Mitschnitten der Herstellersoftware BW150 (Firmware „ATORCH DL24 V1.1.0“).
 *
 * Gerät:   USB-HID, VID 0x0483 / PID 0x5750, Reports ohne ID, je 64 Byte
 * Anfrage: 55 05 <Seq> <Befehl> <4 Byte Wert> EE FF, mit 00 auf 64 Byte aufgefüllt (Seq normalerweise 01)
 * Antwort: AA 05 01 <Typ> … EE FF (64 Byte); Typ 05 = Messwerte, Typ 03 = Einstellungen
 */
(function (root) {
  'use strict';

  const VID = 0x0483;
  const PID = 0x5750;
  const REPORT_SIZE = 64;

  const CMD = {
    SETTINGS: 0x03,   // Einstellungen abfragen (Wert 0B 00 8C wie BW150)
    INIT: 0x04,       // von BW150 beim Start 10× gesendet (Seq 01…0A), Bedeutung unklar
    VALUES: 0x05,     // Messwerte abfragen (Wert 0B 00 8C wie BW150)
    LANGUAGE: 0x20,   // 01 Sprache, Wert im ERSTEN Byte (xx 00 00 00): 1 Chinesisch, 3 Englisch (andere Werte ignoriert das Gerät)
    SETPOINT: 0x21,   // float BE: Sollstrom in A (CC) bzw. Sollspannung in V (CV)
    BRIGHTNESS: 0x22,         // 02 Display-Helligkeit, Wert im letzten Byte (00 00 00 xx)
    STANDBY_BRIGHTNESS: 0x23, // 03 Standby-Helligkeit, Wert im letzten Byte
    STANDBY_TIME: 0x24,       // 04 Enter Standby Time, Wert im letzten Byte
    LOAD: 0x25,
    CAL_TEMP: 0x26,       // float BE: Kalibrierfaktor Ext. Temperatur (Byte 8)   – per Test bestätigt
    CAL_VOLTAGE: 0x27,    // float BE: Kalibrierfaktor Spannung        (Byte 12)  – per Test bestätigt
    CAL_CURRENT: 0x28,    // float BE: Kalibrierfaktor Strom           (Byte 16)  – per Test bestätigt       // 01 = Test starten, 00 = Test stoppen
    CUTOFF: 0x29,     // float BE: Abschaltspannung in V
    FULL_U: 0x2a,     // float BE: Lade-Abschaltspannung in V (BW150 „C_Cutoff Volt“, früher „Full.U“); vom Gerät bisher nicht übernommen
    FULL_I: 0x2b,     // float BE: Lade-Abschaltstrom in A (BW150 „C_Cutoff Amp“, früher „Full.I“); vom Gerät bisher nicht übernommen
    // Ab 0x29 gilt: Befehl 0x29 + k schreibt den float an Byte 20 + 4·k der Einstellungs-Antwort
    OVER_POWER: 0x2d,     // float BE: Over Power in W            (Byte 36)
    OVER_TEMP_EXT: 0x2e,  // float BE: Over Ext. Temp in °C       (Byte 40)
    OVER_TEMP_MOS: 0x2f,  // float BE: Over Temp MOS in °C        (Byte 44)
    TIME: 0x31,
    ZERO_NOLOAD: 0x32,    // 06 Zero No-load Current: Strom-Nullpunkt übernehmen (ohne Wert; nur ohne Last ausführen)
    ZERO_DATA: 0x34,      // 10 Zero All Data: Kapazität, Energie und Gesamtzeit am Gerät auf 0       // <Wert> 00 00 <Feld>: Feld 01 = Stunden, 02 = Minuten
    MODE_EXIT: 0x45,  // Modus verlassen (BW150 sendet das vor jedem Wechsel)
    MODE_CC: 0x47,    // Konstantstrom       → Kennung 00
    MODE_CV: 0x48,    // Konstantspannung    → Kennung 01
    MODE_CR: 0x49,    // Konstantwiderstand  → Kennung 02
    MODE_CP: 0x4a,    // Konstantleistung    → Kennung 03
    // 0x4B Innenwiderstand-, 0x4C Leistungs-, 0x4D Kabeltester: von der Firmware (noch) nicht umgesetzt
  };

  const MODES = { 0: 'CC', 1: 'CV', 2: 'CR', 3: 'CP' };
  const MODE_CMD = { 0: CMD.MODE_CC, 1: CMD.MODE_CV, 2: CMD.MODE_CR, 3: CMD.MODE_CP };

  function frame(cmd, payload = [0, 0, 0, 0], seq = 0x01) {
    const f = new Uint8Array(REPORT_SIZE);
    f.set([0x55, 0x05, seq & 0xff, cmd & 0xff, ...payload.slice(0, 4), 0xee, 0xff]);
    return f;
  }

  function floatBE(v) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setFloat32(0, v, false);
    return Array.from(b);
  }

  /** float BE ohne die Bytes EE/FF (könnten als Endekennung gelesen werden): notfalls um wenige ULP verschieben. */
  function floatBEsafe(v) {
    const dv = new DataView(new ArrayBuffer(4));
    dv.setFloat32(0, v, false);
    const base = dv.getUint32(0, false);
    for (let k = 0; k < 64; k++) {
      for (const cand of k ? [base + k, base - k] : [base]) {
        dv.setUint32(0, cand >>> 0, false);
        const b = [0, 1, 2, 3].map((i) => dv.getUint8(i));
        if (!b.includes(0xee) && !b.includes(0xff)) return b;
      }
    }
    return floatBE(v);
  }

  const POLL_ARG = [0x0b, 0x00, 0x8c];

  const build = {
    pollValues: () => frame(CMD.VALUES, POLL_ARG),
    pollSettings: () => frame(CMD.SETTINGS, POLL_ARG),
    init: (n) => frame(CMD.INIT, [0, 0, 0, 0], n),
    setpoint: (v) => frame(CMD.SETPOINT, floatBE(v)),
    cutoff: (v) => frame(CMD.CUTOFF, floatBE(v)),
    fullU: (v) => frame(CMD.FULL_U, floatBE(v)),
    fullI: (v) => frame(CMD.FULL_I, floatBE(v)),
    timeHours: (h) => frame(CMD.TIME, [h, 0, 0, 0x01]),
    timeMinutes: (m) => frame(CMD.TIME, [m, 0, 0, 0x02]),
    loadOn: () => frame(CMD.LOAD, [1, 0, 0, 0]),
    loadOff: () => frame(CMD.LOAD, [0, 0, 0, 0]),
    mode: (code) => frame(MODE_CMD[code]),
    modeExit: () => frame(CMD.MODE_EXIT),
    calTemp: (v) => frame(CMD.CAL_TEMP, floatBEsafe(v)),
    calVoltage: (v) => frame(CMD.CAL_VOLTAGE, floatBEsafe(v)),
    calCurrent: (v) => frame(CMD.CAL_CURRENT, floatBEsafe(v)),
    zeroNoLoad: () => frame(CMD.ZERO_NOLOAD),
    zeroData: () => frame(CMD.ZERO_DATA),
    overPower: (v) => frame(CMD.OVER_POWER, floatBE(v)),
    overTempExt: (v) => frame(CMD.OVER_TEMP_EXT, floatBE(v)),
    overTempMos: (v) => frame(CMD.OVER_TEMP_MOS, floatBE(v)),
    language: (v) => frame(CMD.LANGUAGE, [v, 0, 0, 0]),
    brightness: (v) => frame(CMD.BRIGHTNESS, [0, 0, 0, v]),
    standbyBrightness: (v) => frame(CMD.STANDBY_BRIGHTNESS, [0, 0, 0, v]),
    standbyTime: (v) => frame(CMD.STANDBY_TIME, [0, 0, 0, v]),
  };

  /** Messwerte (Typ 05): uint32 little endian, meist in Tausendsteln. */
  function decodeValues(d) {
    const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
    const u = (o) => v.getUint32(o, true);
    const ohm = u(20);
    return {
      voltage: u(8) / 1000,           // V
      current: u(12) / 1000,          // A
      power: u(16) / 1000,            // W
      resistance: ohm >= 9999000 ? Infinity : ohm / 1000, // Ω (9999991 = keine Last)
      energy: u(24) / 1000,           // Wh
      capacity: u(28) / 1000,         // mAh
      tempCpu: u(32) / 1000,          // °C
      tempEts: u(36) / 1000,          // °C, externer NTC
      tempMos: u(40) / 1000,          // °C
      fan: u(44) / 1000,              // RPM
      load: u(52) !== 0,
      unknown: { u4: u(4), u48: u(48), u56: u(56), b60: d[60], b61: d[61] },
    };
  }

  /** Einstellungen (Typ 03): float32 big endian + einzelne Bytes. */
  function decodeSettings(d) {
    const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
    const f = (o) => v.getFloat32(o, false);
    return {
      modeCode: d[48],
      mode: MODES[d[48]] || null,
      setpoint: f(4),                 // A (CC), V (CV), Ω (CR), W (CP) – je Modus getrennt gespeichert
      cutoff: f(20),                  // V, Entladen (BW150 „D_Cutoff Volt“)
      chargeCutoffV: f(24),           // V, Laden (BW150 „C_Cutoff Volt“)
      chargeCutoffA: f(28),           // A, Laden (BW150 „C_Cutoff Amp“)
      hours: d[53],
      minutes: d[54],
      // Geräteeinstellungen (am Gerät bzw. in BW150 einstellbar; Schreibbefehle noch unbekannt)
      device: {
        calTemp: f(8),                // 08 Ext_temp Calibration (Faktor)
        calVoltage: f(12),            // 06 Voltage Calibrate (Faktor)
        calCurrent: f(16),            // 07 Current Calibrate (Faktor)
        unknown32: f(32),             // Bedeutung unklar (25)
        overPower: f(36),             // Over Power in W
        overTempExt: f(40),           // Over Ext.Temp in °C
        overTempMos: f(44),           // Over_Temp MOS in °C
        language: d[49],              // 01 Language Style: 1 Chinesisch, 3 Englisch
        brightness: d[50],            // 02 Display-Helligkeit (1–9)
        standbyBrightness: d[51],     // 03 Standby-Helligkeit (1–9)
        standbyTime: d[52],           // 04 Enter Standby Time (bis 60)
      },
      rawTail: d.slice(48, 62),
    };
  }

  /** Zerlegt einen empfangenen Report; null, wenn unbekannt. */
  function parseReport(d) {
    if (d.length < 62 || d[0] !== 0xaa || d[1] !== 0x05) return null;
    if (d[3] === 0x05) return { type: 'values', data: decodeValues(d) };
    if (d[3] === 0x03) return { type: 'settings', data: decodeSettings(d) };
    return null;
  }

  function toHex(bytes) {
    return Array.from(bytes, (x) => x.toString(16).padStart(2, '0').toUpperCase()).join(' ');
  }

  function fromHex(str) {
    const c = str.replace(/[^0-9a-fA-F]/g, '');
    if (!c.length || c.length % 2) throw new Error('Ungültige Hex-Eingabe');
    return Uint8Array.from(c.match(/../g), (h) => parseInt(h, 16));
  }

  /** Nur der relevante Teil (bis einschließlich EE FF) eines 64-Byte-Reports. */
  function trimmed(b) {
    for (let i = 0; i < b.length - 1; i++) if (b[i] === 0xee && b[i + 1] === 0xff) return b.subarray(0, i + 2);
    let n = b.length;
    while (n > 1 && b[n - 1] === 0) n--;
    return b.subarray(0, n);
  }

  const api = { VID, PID, REPORT_SIZE, CMD, MODES, MODE_CMD, frame, floatBE, floatBEsafe, build, parseReport, decodeValues, decodeSettings, toHex, fromHex, trimmed };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DL24 = api;
})(typeof window !== 'undefined' ? window : globalThis);
