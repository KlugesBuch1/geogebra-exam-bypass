# GeoGebra Classic 6 — Exam Bypass

Unofficial Windows build of GeoGebra Classic 6: Exam mode works as usual, but leaving the window no longer flags the session.

## Download

[Latest release](https://github.com/KlugesBuch1/geogebra-exam-bypass/releases/latest) — `GeoGebra-Classic-6-win64.zip`, Windows x64.


Extract it and run `GeoGebra Classic.exe` from inside `GeoGebra Classic-win32-x64\`.

## Build

JDK 17+ and Node 18+.

```powershell
pwsh -File tools\build-web.ps1        # GWT compile, stage the war
pwsh -File tools\package-desktop.ps1  # Electron package -> dist\
```

For a dev server instead of a packaged build:

```
./gradlew -p source/web :web:run
```

## License

Not affiliated with GeoGebra. The code keeps GeoGebra's license, EUPL 1.2 and
free for non-commercial use (https://www.geogebra.org/license); the name and
logo are GeoGebra trademarks.
