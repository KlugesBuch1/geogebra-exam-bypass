# GeoGebra Classic 6 — desktop app

GeoGebra Classic 6, built from GeoGebra's own source code and packaged as a normal
Windows program. You download it, double-click it, and it opens like any other
app: same window title, same icon, same menus, same tools.

The one difference is in exam mode. In the stock app, clicking outside the window
while an exam is running shows a warning and writes an entry into the exam log.
Here it doesn't. You can switch to another window and come back, and the session
looks like one where you never left.

## What still works

Exam mode itself is untouched. It starts and ends the usual way, the restrictions
it normally applies stay in place, and the summary you get at the end is the
normal one. The only change is that no "left the window" event is recorded, so
the exit screen shows an empty activity log instead of a list of warnings.

Everything else is stock Classic 6: graphing, geometry, 3D, CAS, spreadsheet,
probability, and the virtual keyboard.

## Download and run it

Grab the latest release:

**https://github.com/KlugesBuch1/geogebra-exam-bypass/releases/latest**

Download the `.zip`, extract it anywhere, and run `GeoGebra Classic.exe` from the
extracted folder. Keep the folder together: the exe needs the files next to it.

Windows x64. This is an unofficial build, not a GeoGebra release. It is not
code-signed, so the first launch may show Windows SmartScreen — choose
**More info → Run anyway**.

To get a shortcut on your desktop, right-click the `.exe` and choose
**Send to → Desktop (create shortcut)**. The icon travels with it.

## Build it yourself

You need a JDK (17 or newer) and Node.js 18 or newer.

```powershell
# compiles the Classic 6 web app with GWT and stages it for the shell
pwsh -File tools\build-web.ps1

# wraps the staged app in Electron and writes the .exe
pwsh -File tools\package-desktop.ps1
```

`build-web.ps1` does one surprising thing on purpose: GWT's compiler fails when
the checkout path is long or contains a space, so it mirrors the tree to
`C:\ggb6-build`, builds there, and copies the output back. Nothing to configure.

For a live dev server instead of a packaged app:

```
./gradlew -p source/web :web:run
```

- Unofficial and not affiliated with GeoGebra. The code keeps GeoGebra's license
  (see https://www.geogebra.org/license); the name and logo are GeoGebra
  trademarks.
