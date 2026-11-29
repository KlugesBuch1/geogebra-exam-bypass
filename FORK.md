# geogebra-exam-bypass

A reduced fork of [geogebra/geogebra](https://github.com/geogebra/geogebra) containing
only the **GeoGebra Classic 6** build, plus a desktop shell that packages it as a
clickable `GeoGebra Classic.exe`.

**Status: focus-loss logging is disabled.** Leaving the window during an exam records
nothing, shows no alert, and the exit summary looks like a clean exam. See
[Focus-loss bypass](#focus-loss-bypass).

## Layout

| Path | Why it's here |
| --- | --- |
| `source/web/` | Classic 6 itself: the GWT app (`web`, `web-common`, `renderer-web`, `editor-web`, `keyboard-web`, `canvas-web`, `carota-web`, `gwtutil`, `web-dev`, `gwt-generator`, `uitest`) |
| `source/shared/` | Kernel the web modules compile against |
| `source/build-logic/` | Gradle convention plugins |
| `source/openrewrite/` | Required: `source/shared/settings.gradle.kts` does `includeBuild("../openrewrite")` |
| `gradle/` | `libs.versions.toml` + wrapper (`../../gradle/libs.versions.toml` is a relative path inside the build) |
| `desktop/` | Electron shell: loopback static server + `BrowserWindow` |
| `tools/` | `build-web.ps1`, `package-desktop.ps1`, `make-icon.ps1` |

Not included: `source/desktop/` (that's Classic **5**, the Java/Swing app), `source/web`'s
siblings in the upstream root build, and upstream's own Electron wrapper (it is not in
the public tree; this one replaces it).

## The one thing that will bite you

**GWT must build from a short path.** The compiler is launched with a Gradle-shortened
classpath jar; on Windows, classpath entries whose paths are long (and any containing a
space) drop out of that manifest, and the failure is misleading:

```
Compiling module org.geogebra.web.SuperWeb
   [ERROR] Hint: Check that your module inherits 'com.google.gwt.core.Core' ...
```

Nothing is wrong with the module. Measured directly: the same tree fails under
`C:\Users\<user>\AppData\Local\ggb6-build` and compiles under `C:\ggb6-build`. So it is
depth as much as spaces — the classpath jar stops resolving long entries.

`build-web.ps1` detects a spaced checkout, mirrors the tree to `C:\ggb6-build`, builds
there, and copies the compiled `war` back. If you check out somewhere short and
space-free you can build in place.

The other trap: `-Pgmodule=org.geogebra.web.SuperWeb` on the command line loses the `org`
segment to `cmd.exe` and Gradle reports `Task '.geogebra.web.SuperWeb' not found`. The
scripts pass it as `ORG_GRADLE_PROJECT_gmodule` instead.

## Build

```powershell
pwsh -File tools\build-web.ps1
```

Compiles only `org.geogebra.web.SuperWeb` (produces `war\web3d`, which is what
`classic.html` boots) and runs `:web:copyHtml`. Upstream's default compiles four GWT
modules; this fork ships one app, so it compiles one.

Then:

```powershell
pwsh -File tools\package-desktop.ps1
```

Output: `dist\GeoGebra Classic-win32-x64\GeoGebra Classic.exe`.

Requirements: JDK 17 (Gradle fetches the toolchain), Node 20+, internet for the first
dependency resolve (`repo.geogebra.net` + Maven Central) and the Electron download.

## Focus-loss bypass

One file changes: `source/web/web/src/main/java/org/geogebra/web/full/gui/exam/ExamUtil.java`.
`startCheating()` and `stopCheating()` are the only places that record window focus
transitions, and both are now empty.

How it worked: `blur`, `visibilitychange` and `resize` (leaving fullscreen) called
`startCheating()` → `CheatingEvents.addWindowLeftEvent()`; `focus` called
`stopCheating()` → `addWindowEnteredEvent()`. Each transition appended a timestamped
`CheatingEvent` to the exam's event list.

Everything the exam shows about leaving hangs off that list:

| Consumer | Reads | Effect when empty |
| --- | --- | --- |
| `ExamController.isCheating()` | `!cheatingEvents.isEmpty()` | `false` |
| `ExamUtil.status()` | `isCheating()` | shows `exam_menu_entry: OK`, not `exam_alert` |
| `ExamUtil.makeRed()` / `NavigationRail` | `isCheating()` | no red rail, no `examCheat` style |
| `GlobalHeader` | `isCheating()` | no `cheat` style on the exam badge |
| `ExamLogAndExitDialog` | `isCheating()` | normal panel, no log lines |
| `ExitExamAction` | `isCheating()`, `getCheatingEvents().size()` | green `OK` summary, no activity rows, screenshot height `0 * LINE_HEIGHT + 350` |

So suppressing the two recording calls removes the warning and produces an exit log
identical to an exam that was never left.

Scope note: this covers the in-app handlers. If `hasExternalSecurityCheck()` is true —
locked exam plus a recognised secure browser — GeoGebra does not install these handlers
at all and the surrounding browser owns the reporting; nothing here can affect that.

## What the shell does

`desktop/main.js`:

- serves `war/` over `127.0.0.1` on a random free port — GWT loads module fragments,
  locale properties and assets by relative path, so `file://` does not work;
- loads `classic.html`, pins the window title to `GeoGebra Classic` (the page would
  otherwise set `Classic - GeoGebra`);
- removes Electron's native menu (the app has its own in-page menu bar);
- opens external links in the system browser;
- single-instance lock, so a second launch focuses the first window.

## Verified

| Check | Result |
| --- | --- |
| `:web:gwtCompile` (SuperWeb only) | `BUILD SUCCESSFUL in 2m 57s`, 1 permutation, 129 s compile + 8 s link |
| `:web:copyHtml` | `classic.html` + `web3d\web3d.nocache.js` present |
| Staged `war` | 57.9 MB |
| `electron .` from source | window `GeoGebra Classic`, Classic 6 UI renders (toolbar, algebra input, graphics view, virtual keyboard) |
| `@electron/packager` | 415 MB, `GeoGebra Classic.exe` |
| Packaged exe | launches, process name `GeoGebra Classic`, window `GeoGebra Classic`, app boots |

Icon: `assets\geogebra.ico` (16–256 px) is rendered from the GeoGebra wordmark SVG the
web app ships in `app-header-beta.html`, cropped to the dotted-"o" emblem — so the mark
is the app's own artwork, not a redraw.

## Licence

Source headers in this tree state EUPL 1.2 and that *"the overall GeoGebra software
package is free to use for non-commercial purposes only."* The GeoGebra name and logo
are trademarks of GeoGebra GmbH. This fork is set up for personal, non-distributed use;
publishing the packaged app is a separate licensing question.

## Upstream

```powershell
git remote add upstream https://github.com/geogebra/geogebra.git
git fetch upstream main --depth=1
```
