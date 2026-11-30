# GeoGebra Classic 6 — Exam Bypass

Unofficial Windows build of GeoGebra Classic 6: Exam mode works as usual, but leaving the window no longer flags the session.

During an exam, press **Ctrl+1** to toggle the bypass. With the bypass on (the
default), leaving the window is ignored and the exam info shows `Ok`; with it
off, leaving the window is recorded as usual and the info shows `OK`. Press
**Ctrl+2** to clear the recorded flags after an accidental leave.

## AI assistant (Ctrl+3)

Press **Ctrl+3** to open a DeepSeek V4.1 Flash chat window beside GeoGebra. The
shortcut works outside exam mode too. The **Reasoning** control cycles
**Off → Low → High → Max**: Off sends a non-thinking request, while Low, High
and Max set the matching reasoning effort.

The API key comes from the `DS-API-KEY` environment variable. It is read by the
Electron main process only; the chat window never receives the key. Set it for
the current PowerShell session:

```powershell
${env:DS-API-KEY} = "sk-..."
```

To persist it for your Windows user, then restart GeoGebra:

```powershell
[Environment]::SetEnvironmentVariable("DS-API-KEY", "sk-...", "User")
```

In `cmd.exe` the equivalent is `setx DS-API-KEY "sk-..."`.

If the variable is missing, the chat window opens with a setup banner and
sending is disabled. Requests go to `https://api.deepseek.com/chat/completions`
with the model `deepseek-flash`. With the exam bypass off, opening the chat
counts as leaving the exam window, like any other focus change.

### Window transparency

The **Transparency** slider under the drawing switch fades the whole chat
window so the GeoGebra window stays visible behind it. It runs from 0%
(opaque) to 80%, and the setting is remembered for the next chat window. The
window still receives clicks and keystrokes at every setting.

### Drawing on the GeoGebra canvas

The **Draw in GeoGebra** switch at the top of the chat window lets the assistant
construct points, lines, circles, polygons and other objects in the GeoGebra
window. It is on by default; turn it off to keep the assistant read-only. The
setting is remembered for the next chat window.

When drawing is on, the assistant receives a short description of the objects
already on the canvas and may reply with a fenced `geogebra` block:

````text
```geogebra
A = (1, 2)
B = (4, 2)
Circle(A, B)
```
````

After the answer finishes, the desktop shell runs those commands through
GeoGebra's applet API. The chat shows what was created and offers **Draw again**;
a failed block shows the error and **Retry**. Commands are limited to 24 per
answer, validated in the main process, and grouped so the whole construction can
be undone. Destructive, scripting and file operations (`Delete`, `Execute`,
`SetValue`, `ExportImage`, …) are refused. The bridge only calls GeoGebra's
command API and never evaluates model output as JavaScript.

### Probability Calculator

The assistant receives a short reference to GeoGebra's Probability Calculator
with every request, whether drawing is on or off. It covers opening the view,
the 15 distributions and their parameters, the **Interval**, **Left Sided**,
**Right Sided** and **Two tailed** modes, cumulative mode, the probability
table and graph styles, and the matching `Normal(...)`, `BinomialDist(...)`
and inverse commands for checking a result in the Input Bar.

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
