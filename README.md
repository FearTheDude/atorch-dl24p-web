# DL24P Konsole

*Deutsch · [English](README.en.md)*

Browser-Oberfläche für die elektronische Last **Atorch DL24P** über USB.
Sie zeigt alle Messwerte live an, zeichnet sie auf und stellt das Gerät ein – ohne Installation und ohne die Herstellersoftware BW150.

Die Oberfläche gibt es auf **Deutsch** und **Englisch** (Auswahl oben rechts).

**Online starten:** [fearthedude.github.io/atorch-dl24p-web](https://fearthedude.github.io/atorch-dl24p-web/) – in Chrome oder Edge öffnen, Last per USB anschließen, fertig.

![DL24P Konsole mit verbundenem DL24 während eines Entladetests: Live-Werte, Verlauf von Spannung und MOS-Temperatur, Steuerung](docs/screenshot-de.png)

---

## Inhalt

- [Voraussetzungen](#voraussetzungen)
- [Starten](#starten)
- [Verbinden](#verbinden)
- [Oberfläche im Überblick](#oberfläche-im-überblick)
- [Einen Test durchführen](#einen-test-durchführen)
- [Übertemperatur-Schutz (OTP)](#übertemperatur-schutz-otp)
- [Verlauf, Aufzeichnung und Export](#verlauf-aufzeichnung-und-export)
- [Tests auswerten](#tests-auswerten)
- [Geräteeinstellungen](#geräteeinstellungen)
- [Herstellergrenzen](#herstellergrenzen)
- [Demo-Modus](#demo-modus)
- [Fehlerbehebung](#fehlerbehebung)
- [Bekannte Einschränkungen](#bekannte-einschränkungen)
- [Für Entwickler](#für-entwickler)
- [Links](#links)
- [Autor und Kontakt](#autor-und-kontakt)
- [Lizenz](#lizenz)

---

## Voraussetzungen

| | |
|---|---|
| **Gerät** | Atorch DL24P mit USB-Anschluss (meldet sich als USB-HID 0483:5750) |
| **Browser** | **Google Chrome** oder **Microsoft Edge** am Desktop (Windows, macOS, Linux). Firefox und Safari unterstützen WebHID nicht ([Browser-Unterstützung für WebHID](https://caniuse.com/webhid)). |
| **Software** | Keine – die Konsole läuft [online](https://fearthedude.github.io/atorch-dl24p-web/) oder aus dem heruntergeladenen Projektordner. BW150 wird nicht benötigt und muss während der Nutzung **geschlossen** sein. |

Alle Daten bleiben auf deinem Rechner (gespeichert im Browser). Die Seite sendet nichts ins Internet – auch nicht, wenn du sie online über GitHub Pages öffnest.

## Starten

**Variante A – online:** [https://fearthedude.github.io/atorch-dl24p-web/](https://fearthedude.github.io/atorch-dl24p-web/) in Chrome oder Edge öffnen. Nichts herunterladen, nichts installieren; Updates sind automatisch dabei.

**Variante B – per Doppelklick:** Projekt herunterladen (auf GitHub *Code* → *Download ZIP*), entpacken und `index.html` im Explorer doppelklicken. Öffnet sich ein anderer Browser, `index.html` mit der rechten Maustaste → *Öffnen mit* → Chrome oder Edge.

**Variante C – über einen lokalen Webserver** (falls dein Browser WebHID für lokale Dateien sperrt):

```powershell
python -m http.server 8024 --bind 127.0.0.1
```

Danach im Browser `http://localhost:8024` öffnen.

## Verbinden

1. **BW150 schließen.** Fragen zwei Programme das Gerät gleichzeitig ab, erhalten beide alle Antworten – die Werte wären vermischt. Die Konsole erkennt das und meldet es im Protokoll.
2. DL24P per USB anstecken und einschalten.
3. **Per USB verbinden** klicken und im Auswahlfenster des Browsers den DL24P wählen.

Beim nächsten Öffnen verbindet sich die Seite automatisch mit dem bereits freigegebenen Gerät.
**Trennen** beendet die Verbindung; ein laufender Test am Gerät läuft dabei weiter.

## Oberfläche im Überblick

### Live-Werte

| Bereich | Inhalt |
|---|---|
| **Elektrisch** | Spannung, Strom, Leistung. Die Leistung wird rot, wenn sie über der Herstellergrenze liegt. |
| **Test** | Kapazität (mAh), Energie (Wh), Widerstand. Der Mülleimer setzt die Zähler am Gerät auf 0 (*Zero All Data*). |
| **Temperaturen** | MOS (MOSFET), EXT (externer Fühler), CPU |
| **Status** | Last EIN/AUS/PAUSE, Laufzeit, Zeitlimit bzw. Restzeit, Übertemperatur-Pausen, Lüfterdrehzahl |

Werden die Werte blass, kommen seit einigen Sekunden keine Antworten mehr vom Gerät.

### Bereiche zum Aufklappen

**Geräteeinstellungen**, **Experten** und **Protokoll** sind beim Start eingeklappt, weil sie selten gebraucht werden. Ein Klick auf die Überschrift klappt sie auf.
Kommen bei eingeklapptem Protokoll neue Meldungen, zeigt die Überschrift ihre Anzahl an – **rot**, wenn Warnungen dabei sind.

## Einen Test durchführen

### 1. Modus wählen

| Modus | Bedeutung | Sollwert |
|---|---|---|
| **CC** | Konstantstrom | Strom in A |
| **CV** | Konstantspannung | Spannung in V |
| **CR** | Konstantwiderstand | Widerstand in Ω |
| **CP** | Konstantleistung | Leistung in W |

Der Modus lässt sich nur wechseln, solange kein Test läuft. Das Gerät speichert den Sollwert für jeden Modus getrennt.

> **Hinweis CV-Modus:** Hängt ein Akku an der Last, fließt im CV-Modus meist kein Strom. Das Gerät beendet den Test dann nach einigen Sekunden selbst.

### 2. Sollwert und Abbruchbedingungen einstellen

- **Abschaltspannung:** Der Test endet, wenn die Spannung darunter fällt (z. B. Entladeschluss eines Akkus).
- **Entladezeit:** maximale Testdauer bis 99 h 59 min. Schnellwahl über die Knöpfe *Aus, 30 min, 1 h, 2 h, 4 h, 8 h*. *Aus* = kein Zeitlimit. Sekunden unterstützt das Gerät nicht.

Geänderte Felder sind farbig markiert. **Diskette** speichert alle Änderungen, der **Pfeil** verwirft sie.
Neben jedem Feld steht unter *Gerät* der Wert, den der DL24P tatsächlich meldet – so siehst du, ob er übernommen wurde.

Liegt ein Sollwert außerhalb der [Herstellergrenzen](#herstellergrenzen), erscheint ein roter Hinweis. Speichern bleibt trotzdem möglich; im Protokoll steht eine Warnung.

### 3. Test-Optionen (optional)

Unter den Abbruchbedingungen, im Bereich **Test**. Diese Einstellungen gelten nur in der Konsole, werden sofort übernommen und im Browser gemerkt. Während eines Tests sind sie gesperrt (außer dem Namen).

| Option | Bedeutung |
|---|---|
| **Name (optional)** | z. B. „Akku 18650 #3“. Erscheint in der Testauswahl, im PNG und im Dateinamen. Ohne Namen heißt der Test „Test 1“, „Test 2“ … |
| **Zähler bei Teststart nullen** | Setzt mAh und Wh am Gerät auf 0, wartet auf die Bestätigung und startet dann. Das Display zeigt so genau diesen Test. Bestätigt das Gerät nicht, startet der Test nicht. |
| **Testrahmen erfassen** | Speichert den Test von Start bis Ende als eigenen Abschnitt mit Kenndaten (siehe [Tests auswerten](#tests-auswerten)). |
| **Vorlauf / Nachlauf** | Wie viele Sekunden vor dem Start und nach dem Ende zum Test gehören (0–600 s). Zeigt z. B. die Ruhespannung vorher und die Erholung danach. |

Die Gerätezähler bleiben sonst über Tests und sogar das Ausschalten hinweg stehen. Ohne Nullen rechnet die Konsole das Ergebnis als **Differenz** zwischen Zählerstand bei Start und Ende.

### 4. Starten und stoppen

Der große Knopf rechts in **Steuerung** startet (▶) bzw. stoppt (■) den Test.
Während des Tests zählt die Konsole **Laufzeit** und – bei gesetzter Entladezeit – die **Restzeit** herunter.

Am Testende steht im Protokoll eine Zusammenfassung, z. B.:

```
Test beendet: Zeitlimit erreicht nach 01:00:12 · max. MOS 61,3 °C, EXT 24,0 °C
```

Erkannte Gründe für ein Testende: eigener Stopp, Abschaltspannung erreicht, Zeitlimit erreicht, Übertemperatur EXT, vom Gerät beendet.

## Übertemperatur-Schutz (OTP)

Der DL24P schützt sich selbst. Die Konsole erkennt das und reagiert passend:

| Auslöser | Verhalten des Geräts | Anzeige in der Konsole |
|---|---|---|
| **OTP MOS** – MOSFET erreicht *Over Temp MOS* | Last und Lüfter aus, **automatischer Neustart** nach dem Abkühlen (ca. 10 K tiefer) | Status **PAUSE**, Zeile *Pausen* mit Anzahl und Dauer, schraffierter Bereich *OTP MOS* im Diagramm |
| **OTP EXT** – externer Fühler erreicht *Over Ext. Temp* | Test wird **abgebrochen**, kein Neustart | Testende im Protokoll, gestrichelte Linie *OTP EXT – Abbruch* im Diagramm |

Während einer OTP-MOS-Pause:

- läuft die **Laufzeit** weiter, die **Restzeit** bleibt stehen (das Gerät hält sein Zeitlimit ebenfalls an),
- beendet der Stopp-Knopf den Test und verhindert den automatischen Neustart.

> Nach dem Abschalten steigt die MOSFET-Temperatur kurz weiter an, weil auch der Lüfter stoppt. Das ist Verhalten der Firmware.

## Verlauf, Aufzeichnung und Export

Die Aufzeichnung läuft immer mit, auch zwischen den Tests. Tests sind Abschnitte darin.

**Anzeige**
- *Daten*: **Alle** (die gesamte laufende Aufzeichnung) oder ein erfasster Test.
- **Messgröße je Achse:** über dem Diagramm, links über der linken und rechts über der rechten Achse – Schrift und Rahmen in der Farbe der Kurve. Rechts ist optional (–).
- *Fenster*: sichtbarer Zeitraum bei *Alle* – 1, 5, 10, 15, 30 min, 1 h, 2 h oder alles.
- **Mit der Maus über das Diagramm fahren** zeigt Uhrzeit, Werte und Laststatus an dieser Stelle.

**Aufzeichnung**
- *Intervall*: wie oft die Messwerte abgefragt werden (0,25 s bis 60 s). Die Einstellung wird im Browser gespeichert.
- **Pause** hält die Aufzeichnung an (die Live-Werte laufen weiter).
- **Mülleimer** löscht, was unter *Daten* gewählt ist:
  - bei **Alle**: alle Messpunkte und alle abgeschlossenen Tests,
  - bei einem **Test**: diesen Test mit seinen Messpunkten (Vor- bis Nachlauf). Messpunkte, die zugleich zu einem anderen Test gehören, bleiben erhalten. Ein laufender Test lässt sich nicht löschen.

  Gelöscht wird jeweils auch die Sicherung im Browser; das Gerät bleibt unverändert. Die Rückfrage nennt die Anzahl der Messpunkte.

**Sicherung im Browser:** Messpunkte und Tests werden alle 5 Sekunden im Browser gespeichert (IndexedDB) und beim nächsten Öffnen der Seite automatisch wiederhergestellt – auch nach Neuladen, Absturz oder Schließen. Verloren gehen höchstens die letzten Sekunden.

- Lief beim Schließen ein Test und meldet das Gerät nach dem Wiederöffnen noch Last EIN (oder eine Übertemperatur-Pause), wird der **Test fortgesetzt**; die Lücke steht im Protokoll. Ist die Last inzwischen aus, wird der Test mit Grund „unbekannt (Konsole war geschlossen)“ abgeschlossen.
- Während ein Test läuft, fragt der Browser beim Schließen oder Neuladen nach.
- Gelöscht wird die Sicherung nur mit dem **Mülleimer**. In einem Inkognito-Fenster ist sie beim Schließen weg.
- Die Sicherung ist an den Browser und die Adresse gebunden: die Online-Seite, `index.html` per Doppelklick und `http://localhost:8024` haben jeweils getrennte Sicherungen.

**Im Hintergrund:** Die Abfragen laufen über einen eigenen Taktgeber (Web Worker), damit Chrome sie in einem minimierten oder verdeckten Fenster nicht drosselt. Schläft der PC ein, endet aber die USB-Verbindung – bei langen Tests den Energiesparmodus abschalten. Die Last selbst misst weiter; im Verlauf fehlt dann nur der Abschnitt.

**Export**
- **CSV**: alle Messpunkte mit Zeitstempel – bzw. bei gewähltem Test nur dessen Messpunkte, mit Testzeit und den Kenndaten oben in der Datei. Deutsch: `;` als Trennzeichen und Dezimalkomma; Englisch: `,` und Dezimalpunkt – öffnet sich so direkt richtig in Excel.
- **PNG**: Bild des aktuellen Diagramms mit Legende und Datum.

## Tests auswerten

Ist *Testrahmen erfassen* aktiv, wird jeder Test ein eigener Eintrag. Wähle ihn im Verlauf unter **Daten** aus:

- Das Diagramm zeigt den ganzen Test mit Vor- und Nachlauf. Die x-Achse zählt ab Teststart (−30s … +1h05), Start und Ende sind gestrichelt markiert.
- Darunter stehen die **Kenndaten**: Start, Ende, Dauer (bei Pausen auch die Zeit mit Last), Grund für das Ende, Modus und Sollwert, Abschaltspannung und Zeitlimit, **Kapazität und Energie**, Spannung (Ruhe → Start → Ende), Erholung nach dem Nachlauf, Höchsttemperaturen, OTP-Pausen und ob die Zähler genullt wurden.
- Den **Namen** kannst du dort nachträglich ändern. Zum Löschen den Test auswählen und den **Mülleimer** bei *Aufzeichnung* klicken.
- **CSV** und **PNG** exportieren dann nur diesen Test, z. B. `dl24p_test3-Akku-18650-3_….csv`.

## Geräteeinstellungen

Diese Werte entsprechen den Menüpunkten am Gerät bzw. in BW150 (Nummer in Klammern). Auch hier gilt: ändern, dann mit der Diskette speichern.

| Gruppe | Einstellung | Bereich |
|---|---|---|
| **Anzeige** | Sprache des Geräts (01) | Chinesisch, Englisch |
| | Display-Helligkeit (02) | Stufe 1–9 |
| | Standby-Helligkeit (03) | Stufe 1–9 |
| | Standby nach (04) | 10–60 min |
| **Schutzgrenzen** | Over Power | W (Herstellerangabe max. 150 W) |
| | Over Ext. Temp (EXT) | °C |
| | Over Temp MOS | °C |
| **Kalibrierfaktoren** | Spannung (06), Strom (07), Ext. Temperatur (08) | 0,8–1,2 |

**Kalibrierung:** Faktoren nur mit einem Referenzmessgerät und in kleinen Schritten ändern. Vor dem Speichern fragt die Konsole nach; die bisherigen Werte werden ins Protokoll geschrieben, damit du sie wiederherstellen kannst.

**Strom-Nullabgleich** (*Zero No-load Current*, 06): übernimmt den aktuell gemessenen Strom als Nullpunkt. Nur ausführen, wenn die Last aus ist und **nichts angeschlossen** ist – die Konsole warnt, wenn noch Spannung anliegt.

## Herstellergrenzen

| Größe | Grenze |
|---|---|
| Spannung | 2–200 V |
| Strom | 0–20 A |
| Leistung unter 36 V | 150 W |
| Leistung 36–80 V | 60 W |
| Leistung 80–200 V | 45 W |

Die Konsole warnt bei Überschreitung, blockiert aber nicht. Betrieb außerhalb dieser Werte geschieht auf eigenes Risiko.

## Demo-Modus

**Demo** startet ein simuliertes Gerät mit Akku – ohne Hardware. Damit lassen sich Oberfläche, Diagramm, Export und sogar Übertemperatur-Pausen ausprobieren (z. B. *Over Temp MOS* auf 30 °C setzen). **Trennen** beendet die Demo.

## Fehlerbehebung

| Problem | Lösung |
|---|---|
| *Per USB verbinden* ist ausgegraut / Hinweis „kein WebHID“ | Chrome oder Edge am Desktop verwenden. Bei Problemen mit `index.html` per Doppelklick den [lokalen Webserver](#starten) nutzen. |
| DL24P erscheint nicht in der Geräteauswahl | USB-Kabel prüfen (reines Ladekabel?), Gerät einschalten, anderen USB-Anschluss probieren. |
| „Keine Antwort vom Gerät“ | BW150 schließen. Hilft das nicht: *Experten* → *Startsequenz wie BW150 senden* aktivieren und neu verbinden. |
| „Nicht angeforderte Antworten werden verworfen“ | Ein anderes Programm oder ein zweiter Browser-Tab fragt das Gerät ebenfalls ab – schließen. |
| Werte sind blass | Verbindung unterbrochen. Kabel prüfen, *Trennen* und neu verbinden. |
| Gerät übernimmt einen Wert nicht | Steht im Protokoll („Gerät hat nicht übernommen“). Der Wert unter *Gerät* zeigt den tatsächlichen Stand. |
| Test im CV-Modus endet sofort | Typisch an einem Akku – siehe [Hinweis CV-Modus](#1-modus-wählen). |

Bei unklaren Problemen das **Protokoll** aufklappen und mit **Kopieren** in die Zwischenablage übernehmen.

## Bekannte Einschränkungen

- Die Entladezeit lässt sich nur in Stunden und Minuten setzen, nicht in Sekunden.
- Die Lade-Abschaltung (*C_Cutoff Volt / Amp* unter *Experten*) übernimmt die Firmware nicht.
- Ein Wert in den Geräteeinstellungen (Byte 32, Wert 25) ist noch nicht zugeordnet.
- Zahlen *in Eingabefeldern* formatiert der Browser nach seiner eigenen Sprache, nicht nach der Sprache der Oberfläche.
- Am Smartphone/Tablet lässt sich die Last nicht ansteuern (WebHID gibt es nur in Chrome/Edge am Desktop); dort funktioniert nur der Demo-Modus.
- Sehr lange Aufzeichnungen mit kurzem Intervall (z. B. 0,25 s über viele Stunden) können die Diagrammanzeige verlangsamen.

## Für Entwickler

| Datei | Inhalt |
|---|---|
| `index.html`, `style.css` | Oberfläche |
| `app.js` | Logik: Verbindung, Abfrage, Anzeige, Diagramm, Demo-Simulator |
| `protocol.js` | USB-HID-Protokoll (aus BW150-Mitschnitten abgeleitet, Befehls- und Byte-Belegung kommentiert) |
| `i18n/i18n.js` | Übersetzungsfunktion und Sprachumschaltung |
| `i18n/de.js`, `i18n/en.js` | Texte je Sprache |
| `tools/check-i18n.js` | Prüft die Übersetzungen auf fehlende oder ungenutzte Texte |

**Weitere Sprache hinzufügen:** `i18n/de.js` nach `i18n/xx.js` kopieren, `I18N.add('xx', …)` anpassen und übersetzen, in `index.html` vor `protocol.js` einbinden. Danach prüfen:

```powershell
node tools/check-i18n.js
```

## Links

**Gerät kaufen** (Affiliate-Links\*)

- [Atorch DL24P bei AliExpress](https://s.click.aliexpress.com/e/_c4UaW23F)
- [Atorch DL24P bei Amazon](https://link.amazon/B0iF2Nmqd)

**Hersteller**

- [Produktseite des Herstellers](http://en.atorch.cn/ProDetail.aspx?ProID=13) (Seite auf Englisch, Produktangaben nur als Bilder auf Chinesisch)
- [Bedienungsanleitung (Englisch, PDF)](http://en.atorch.cn/upload/20241224153104.pdf)
- [Firmware und Software des Herstellers (Englisch)](http://en.atorch.cn/NewsDetail.aspx?ID=87)

**Browser**

- [Browser-Unterstützung für WebHID (caniuse.com)](https://caniuse.com/webhid)

\* Affiliate-Links: Kaufst du über einen dieser Links, erhalte ich eine kleine Provision. Für dich ändert sich der Preis nicht.

## Autor und Kontakt

**BeKroNet IT-Service** · [bekronet.de](https://bekronet.de)

Fragen, Fehlerberichte und Anfragen zur kommerziellen Nutzung gerne über die Kontaktmöglichkeiten auf [bekronet.de](https://bekronet.de).

## Lizenz

[PolyForm Noncommercial 1.0.0](https://polyformproject.org/licenses/noncommercial/1.0.0) – siehe [LICENSE](LICENSE).

- **Erlaubt** ist jede nicht-kommerzielle Nutzung: privat, als Hobby, zum Lernen, für Forschung und Tests, außerdem durch gemeinnützige Organisationen, Schulen, Hochschulen, öffentliche Forschungseinrichtungen und Behörden.
- Weitergeben und verändern ist erlaubt. Dabei müssen die Lizenzbedingungen und die Zeile `Required Notice: …` aus der LICENSE mitgegeben werden.
- **Kommerzielle Nutzung**, auch innerhalb eines Unternehmens, braucht eine vorherige Zustimmung. Bitte dafür [anfragen](#autor-und-kontakt).
- Die Software wird ohne Gewähr bereitgestellt.

Dieses Projekt steht in keiner Verbindung zu Atorch. „Atorch“, „DL24P“ und „BW150“ sind Namen der jeweiligen Inhaber.
