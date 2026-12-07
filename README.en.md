# DL24P Console

*[Deutsch](README.md) · English*

A browser interface for the **Atorch DL24P** electronic load over USB.
It shows all measurements live, records them and configures the device – no installation and no need for the manufacturer software BW150.

The interface is available in **German** and **English** (selector in the top right corner).

**Run online:** [fearthedude.github.io/atorch-dl24p-web](https://fearthedude.github.io/atorch-dl24p-web/) – open it in Chrome or Edge, connect the load via USB, done.

![DL24P Console connected to a DL24 during a discharge test: live readings, voltage and MOS temperature history, controls](docs/screenshot.png)

---

## Contents

- [Requirements](#requirements)
- [Starting](#starting)
- [Connecting](#connecting)
- [Interface overview](#interface-overview)
- [Running a test](#running-a-test)
- [Over-temperature protection (OTP)](#over-temperature-protection-otp)
- [History, recording and export](#history-recording-and-export)
- [Evaluating tests](#evaluating-tests)
- [Device settings](#device-settings)
- [Manufacturer limits](#manufacturer-limits)
- [Demo mode](#demo-mode)
- [Troubleshooting](#troubleshooting)
- [Known limitations](#known-limitations)
- [For developers](#for-developers)
- [Links](#links)
- [Author and contact](#author-and-contact)
- [License](#license)

---

## Requirements

| | |
|---|---|
| **Device** | Atorch DL24P with USB port (identifies as USB HID 0483:5750) |
| **Browser** | **Google Chrome** or **Microsoft Edge** on a desktop computer (Windows, macOS, Linux). Firefox and Safari do not support WebHID ([browser support for WebHID](https://caniuse.com/webhid)). |
| **Software** | None – the console runs [online](https://fearthedude.github.io/atorch-dl24p-web/) or from the downloaded project folder. BW150 is not needed and must be **closed** while using the console. |

All data stays on your computer (saved in the browser). The page does not send anything to the internet – not even when you open it online via GitHub Pages.

## Starting

**Option A – online:** open [https://fearthedude.github.io/atorch-dl24p-web/](https://fearthedude.github.io/atorch-dl24p-web/) in Chrome or Edge. Nothing to download or install; updates are included automatically.

**Option B – double-click:** download the project (on GitHub *Code* → *Download ZIP*), unzip it and double-click `index.html` in your file manager. If it opens in a different browser, right-click `index.html` → *Open with* → Chrome or Edge.

**Option C – local web server** (if your browser blocks WebHID for local files):

```powershell
python -m http.server 8024 --bind 127.0.0.1
```

Then open `http://localhost:8024` in the browser.

## Connecting

1. **Close BW150.** If two programs poll the device at the same time, both receive all responses and the values get mixed up. The console detects this and reports it in the log.
2. Plug in the DL24P via USB and switch it on.
3. Click **Connect via USB** and select the DL24P in the browser's device dialog.

The next time you open the page it reconnects automatically to the device you already allowed.
**Disconnect** closes the connection; a test running on the device keeps running.

## Interface overview

### Live values

| Section | Content |
|---|---|
| **Electrical** | Voltage, current, power. Power turns red when it exceeds the manufacturer limit. |
| **Test** | Capacity (mAh), energy (Wh), resistance. The trash can resets the counters on the device to 0 (*Zero All Data*). |
| **Temperatures** | MOS (MOSFET), EXT (external sensor), CPU |
| **Status** | Load ON/OFF/PAUSED, runtime, time limit or remaining time, over-temperature pauses, fan speed |

If the values fade, the device has not responded for a few seconds.

### Collapsible sections

**Device settings**, **Expert** and **Log** are collapsed at start because they are rarely needed. Click the heading to expand them.
If new messages arrive while the log is collapsed, its heading shows how many – in **red** if there are warnings among them.

## Running a test

### 1. Choose the mode

| Mode | Meaning | Setpoint |
|---|---|---|
| **CC** | Constant current | Current in A |
| **CV** | Constant voltage | Voltage in V |
| **CR** | Constant resistance | Resistance in Ω |
| **CP** | Constant power | Power in W |

The mode can only be changed while no test is running. The device stores the setpoint separately for each mode.

> **Note on CV mode:** with a battery connected, usually no current flows in CV mode. The device then ends the test by itself after a few seconds.

### 2. Set the setpoint and stop conditions

- **Cutoff voltage:** the test ends when the voltage drops below this value (e.g. end-of-discharge voltage of a battery).
- **Discharge time:** maximum test duration, up to 99 h 59 min. Presets: *Off, 30 min, 1 h, 2 h, 4 h, 8 h*. *Off* = no time limit. The device does not support seconds.

Changed fields are highlighted. The **floppy disk** saves all changes, the **arrow** discards them.
Next to each field, *Device* shows the value the DL24P actually reports – so you can see whether it was accepted.

If a setpoint is outside the [manufacturer limits](#manufacturer-limits), a red note appears. Saving is still possible; a warning is written to the log.

### 3. Test options (optional)

Below the stop conditions, in the **Test** area. These settings only apply to the console, take effect immediately and are remembered in the browser. They are locked during a test (except the name).

| Option | Meaning |
|---|---|
| **Name (optional)** | e.g. "battery 18650 #3". Shown in the test selection, in the PNG and in the file name. Without a name, tests are called "Test 1", "Test 2" … |
| **Zero counters at test start** | Resets mAh and Wh on the device, waits for confirmation and then starts. The display then shows exactly this test. If the device does not confirm, the test does not start. |
| **Capture test** | Stores the test from start to end as a separate section with key figures (see [Evaluating tests](#evaluating-tests)). |
| **Lead-in / lead-out** | How many seconds before the start and after the end belong to the test (0–600 s). Shows e.g. the rest voltage before and the recovery afterwards. |

Otherwise the device counters keep running across tests and even when switched off. Without zeroing, the console calculates the result as the **difference** between the counter readings at start and end.

### 4. Start and stop

The large button on the right of **Control** starts (▶) or stops (■) the test.
During the test the console counts the **runtime** and – if a discharge time is set – the **remaining** time.

When the test ends, the log shows a summary, for example:

```
Test ended: time limit reached after 01:00:12 · max. MOS 61.3 °C, EXT 24.0 °C
```

Detected reasons for the end of a test: stopped by you, cutoff voltage reached, time limit reached, over-temperature EXT, ended by the device.

## Over-temperature protection (OTP)

The DL24P protects itself. The console detects this and responds accordingly:

| Trigger | Device behaviour | Shown in the console |
|---|---|---|
| **OTP MOS** – MOSFET reaches *Over Temp MOS* | Load and fan off, **automatic restart** after cooling down (about 10 K lower) | Status **PAUSED**, *Pauses* row with count and duration, hatched *OTP MOS* area in the chart |
| **OTP EXT** – external sensor reaches *Over Ext. Temp* | Test is **aborted**, no restart | End of test in the log, dashed line *OTP EXT – abort* in the chart |

During an OTP MOS pause:

- the **runtime** keeps counting while the **remaining** time stands still (the device pauses its time limit too),
- the stop button ends the test and prevents the automatic restart.

> After switching off, the MOSFET temperature keeps rising for a short time because the fan stops as well. This is how the firmware behaves.

## History, recording and export

Recording always runs, also between tests. Tests are sections within it.

**View**
- *Data*: **All** (the entire ongoing recording) or a captured test.
- **Quantity per axis:** above the chart, on the left above the left axis and on the right above the right axis – text and border in the colour of the curve. The right axis is optional (–).
- *Window*: visible time range for *All* – 1, 5, 10, 15, 30 min, 1 h, 2 h or all.
- **Hover over the chart** to see the time, values and load state at that point.

**Recording**
- *Interval*: how often the values are polled (0.25 s to 60 s). The setting is stored in the browser.
- **Pause** stops recording (live values keep updating).
- The **trash can** deletes what is selected under *Data*:
  - with **All**: all data points and all finished tests,
  - with a **test**: this test with its data points (lead-in to lead-out). Data points that also belong to another test are kept. A running test cannot be deleted.

  The copy saved in the browser is deleted as well; the device is not changed. The confirmation shows the number of data points.

**Saved in the browser:** data points and tests are saved in the browser every 5 seconds (IndexedDB) and restored automatically the next time you open the page – also after a reload, crash or closing. At most the last few seconds are lost.

- If a test was running when the page was closed and the device still reports load ON (or an over-temperature pause) after reopening, the **test is resumed**; the gap is noted in the log. If the load is off by then, the test is closed with the reason "unknown (console was closed)".
- While a test is running, the browser asks before closing or reloading.
- The saved data is only deleted with the **trash can**. In an incognito window it is gone when the window is closed.
- The saved data belongs to the browser and the address: the online page, `index.html` opened by double-click and `http://localhost:8024` each keep separate data.

**In the background:** polling runs on its own timer (Web Worker) so Chrome does not throttle it in a minimized or hidden window. If the PC goes to sleep, however, the USB connection ends – turn off sleep mode for long tests. The load itself keeps measuring; only that section is missing from the history.

**Export**
- **CSV**: all data points with timestamps – or, with a test selected, only its data points, with test time and the key figures at the top of the file. German: `;` as separator and decimal comma; English: `,` and decimal point – so Excel opens the file correctly right away.
- **PNG**: image of the current chart with legend and date.

## Evaluating tests

With *Capture test* enabled, every test becomes a separate entry. Select it in the history under **Data**:

- The chart shows the whole test including lead-in and lead-out. The x-axis counts from the test start (−30s … +1h05); start and end are marked with dashed lines.
- Below it are the **key figures**: start, end, duration (with pauses also the time with load), reason for the end, mode and setpoint, cutoff voltage and time limit, **capacity and energy**, voltage (rest → start → end), recovery after the lead-out, max. temperatures, OTP pauses and whether the counters were zeroed.
- You can change the **name** there afterwards. To delete the test, select it and click the **trash can** under *Recording*.
- **CSV** and **PNG** then export only this test, e.g. `dl24p_test3-battery-18650-3_….csv`.

## Device settings

These values correspond to the menu items on the device and in BW150 (number in brackets). Here too: change the values, then save with the floppy disk.

| Group | Setting | Range |
|---|---|---|
| **Display** | Device language (01) | Chinese, English |
| | Display brightness (02) | Level 1–9 |
| | Standby brightness (03) | Level 1–9 |
| | Standby after (04) | 10–60 min |
| **Protection limits** | Over Power | W (manufacturer specification max. 150 W) |
| | Over Ext. Temp (EXT) | °C |
| | Over Temp MOS | °C |
| **Calibration factors** | Voltage (06), current (07), ext. temperature (08) | 0.8–1.2 |

**Calibration:** only change the factors with a reference meter and in small steps. The console asks for confirmation before saving and writes the previous values to the log so you can restore them.

**Zero current offset** (*Zero No-load Current*, 06): takes the current measured now as the zero point. Only use it with the load off and **nothing connected** – the console warns you if a voltage is still present.

## Manufacturer limits

| Quantity | Limit |
|---|---|
| Voltage | 2–200 V |
| Current | 0–20 A |
| Power below 36 V | 150 W |
| Power 36–80 V | 60 W |
| Power 80–200 V | 45 W |

The console warns when these limits are exceeded but does not block. Operating outside these values is at your own risk.

## Demo mode

**Demo** starts a simulated device with a battery – no hardware needed. You can try out the interface, chart, export and even over-temperature pauses (e.g. set *Over Temp MOS* to 30 °C). **Disconnect** ends the demo.

## Troubleshooting

| Problem | Solution |
|---|---|
| *Connect via USB* is greyed out / message "does not support WebHID" | Use Chrome or Edge on a desktop computer. If opening `index.html` by double-click causes problems, use the [local web server](#starting). |
| The DL24P does not appear in the device dialog | Check the USB cable (charge-only cable?), switch the device on, try another USB port. |
| "No response from the device" | Close BW150. If that does not help: *Expert* → enable *Send BW150 start sequence when connecting* and reconnect. |
| "Discarding responses that were not requested" | Another program or a second browser tab is polling the device too – close it. |
| Values are faded | Connection lost. Check the cable, *Disconnect* and connect again. |
| The device does not accept a value | Shown in the log ("Device did not accept"). The value next to *Device* shows the actual state. |
| A test in CV mode ends immediately | Typical with a battery – see [note on CV mode](#1-choose-the-mode). |

For unclear problems, expand the **Log** and use **Copy** to put it on the clipboard.

## Known limitations

- The discharge time can only be set in hours and minutes, not in seconds.
- The firmware does not accept the charge cutoff (*C_Cutoff Volt / Amp* under *Expert*).
- One value in the device settings (byte 32, value 25) has not been identified yet.
- Numbers *in input fields* are formatted by the browser according to its own language, not the language of the interface.
- The load cannot be controlled from a smartphone/tablet (WebHID only exists in desktop Chrome/Edge); only the demo mode works there.
- Very long recordings with a short interval (e.g. 0.25 s over many hours) can slow down the chart.

## For developers

| File | Content |
|---|---|
| `index.html`, `style.css` | Interface |
| `app.js` | Logic: connection, polling, display, chart, demo simulator |
| `protocol.js` | USB HID protocol (derived from BW150 captures, commands and byte layout commented) |
| `i18n/i18n.js` | Translation function and language switching |
| `i18n/de.js`, `i18n/en.js` | Texts per language |
| `tools/check-i18n.js` | Checks the translations for missing or unused texts |

**Adding a language:** copy `i18n/de.js` to `i18n/xx.js`, change `I18N.add('xx', …)` and translate, include it in `index.html` before `protocol.js`. Then check:

```powershell
node tools/check-i18n.js
```

## Links

**Buy the device** (affiliate links\*)

- [Atorch DL24P on AliExpress](https://s.click.aliexpress.com/e/_c4UaW23F)
- [Atorch DL24P on Amazon](https://link.amazon/B0iF2Nmqd)

**Manufacturer**

- [Manufacturer's product page](http://en.atorch.cn/ProDetail.aspx?ProID=13) (page in English, product details only as images in Chinese)
- [User manual (English, PDF)](http://en.atorch.cn/upload/20241224153104.pdf)
- [Manufacturer firmware and software (English)](http://en.atorch.cn/NewsDetail.aspx?ID=87)

**Browser**

- [Browser support for WebHID (caniuse.com)](https://caniuse.com/webhid)

\* Affiliate links: if you buy through one of these links, I receive a small commission. The price stays the same for you.

## Author and contact

**BeKroNet IT-Service** · [bekronet.de](https://bekronet.de)

For questions, bug reports and commercial licensing, please use the contact options on [bekronet.de](https://bekronet.de).

## License

[PolyForm Noncommercial 1.0.0](https://polyformproject.org/licenses/noncommercial/1.0.0) – see [LICENSE](LICENSE).

- **Permitted:** any noncommercial use – personal, hobby, study, research and testing, as well as use by charitable organizations, educational institutions, public research organizations and government institutions.
- You may share and modify it. Pass on the license terms and the `Required Notice: …` line from the LICENSE file.
- **Commercial use**, including internal use within a company, requires prior permission. Please [ask first](#author-and-contact).
- The software comes as is, without any warranty.

This project is not affiliated with Atorch. "Atorch", "DL24P" and "BW150" are names of their respective owners.
