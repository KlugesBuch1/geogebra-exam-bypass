# GeoGebra Classic 6 — Exam Bypass

Unofficial Windows build of GeoGebra Classic 6: Exam mode works as usual, but leaving the window no longer flags the session.

## Bypass (Ctrl+1 / Ctrl+2)

During an exam, press **Ctrl+1** to toggle the bypass:
- Bypass on: Exam info shows `Ok` - leaving the window is ignored
- Bypass off: Exam info shows `OK` - leaving the window gets flagged as usual

**Ctrl+2** to clear the recorded flags after an accidental leave.


## Shortcut master switch (Alt+Shift+0)

**Alt+Shift+0** turns this build's shortcuts off and on. Alt+Shift+0 itself keeps working, so the shortcuts can always be turned back on. They start enabled after every launch.

Only the shortcuts added by this build are switched; GeoGebra's own keyboard
commands are not affected.

## AI assistant (Ctrl+3)

Press **Ctrl+3** to open the AI assistant. Press **Ctrl+3** again or the close button to hide it.

Opening the panel turns airplane mode off and Wi-Fi on, so the assistant can reach the API. Hiding the panel turns Wi-Fi off and airplane mode back on. Set `GGB_DISABLE_NETWORK_TOGGLE=1` to disable this mechanism.

The **Reasoning** control cycles **Off → Low → High → Max**.

Every solved problem includes an **Exam Calculation Steps** section:
numbered written steps (given values, formula, substitution, intermediate
results and the rounded final result) that you can copy onto the exam paper.

The API key comes from the `DS-API-KEY` environment variable. It is read by the
Electron main process only; the assistant view never receives the key. Set it for
the current PowerShell session:

```powershell
${env:DS-API-KEY} = "sk-..."
```

To persist it for your Windows user (program restart required):

```powershell
[Environment]::SetEnvironmentVariable("DS-API-KEY", "sk-...", "User")
```

Requests go to `https://api.deepseek.com/chat/completions` with the model `deepseek-flash`. 

With the exam bypass off, focusing the assistant counts as leaving the exam window.

## Download

[Latest release](https://github.com/KlugesBuch1/geogebra-exam-bypass/releases/latest) — `GeoGebra-Classic-6-win64.zip`, Windows x64.


Extract it and run `GeoGebra Classic.exe` from inside `GeoGebra Classic-win32-x64\`.

## Build

JDK 17+ and Node 18+.

```powershell
pwsh -File tools\build-web.ps1        # GWT compile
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
