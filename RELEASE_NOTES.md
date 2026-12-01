# Release notes

## 6.2.0 — 2026-12-01

This release adds written exam calculation steps and a master switch for the
build's shortcuts. The Windows build is still a portable `.zip`: extract it and
run `GeoGebra Classic.exe` from inside `GeoGebra Classic-win32-x64\`.

### Exam calculation steps

- Every solved problem now includes an **Exam Calculation Steps**
  section with numbered, copyable written steps: given values, formula,
  substitution, intermediate results and the rounded final result.
- The written steps are separate from the GeoGebra command block, which remains
  a check and never replaces them.

### Shortcut master switch

- **Alt+Shift+0** disables and re-enables all shortcuts added by this build
  (Ctrl+1, Ctrl+2, Ctrl+3).
- While disabled, those keys are swallowed before GeoGebra sees them. The toggle
  itself stays active, so the shortcuts can always be restored.
- A short on-screen message confirms each toggle. Shortcuts start enabled after
  every launch.
- GeoGebra's own keyboard commands are unaffected.

### Upgrading from 6.1.0

Replace the extracted folder with the new build. There is no in-place updater.
The assistant still reads `DS-API-KEY` from the environment, so no settings change
is needed.

## 6.1.0 — 2026-11-30

This release adds the exam bypass controls and the built-in DeepSeek AI assistant.
The Windows build is still a portable `.zip`: extract it and run
`GeoGebra Classic.exe` from inside `GeoGebra Classic-win32-x64\`.

### Exam bypass controls

- **Ctrl+1** toggles the bypass during an exam. It is on by default, so window
  switches are ignored out of the box.
- Exam info shows **`Ok`** while the bypass is on and the stock **`OK`** while it
  is off.
- With the bypass off, leaving and re-entering the window is recorded again, and
  the usual red exam styling returns.
- **Ctrl+2** clears the recorded flags and removes the red styling after an
  accidental leave.
- Both shortcuts work while typing in a text field. Key repeat is ignored, and
  the stock Ctrl+1/Ctrl+2 actions are suppressed while an exam is running.

### AI assistant

- **Ctrl+3** opens or closes the assistant, docked below the Algebra input and
  styled like the rest of GeoGebra.
- Conversations stream from DeepSeek (`deepseek-flash`), with a stop button,
  Markdown rendering, a reasoning section and a new-chat button.
- The **Reasoning** control cycles **Off → Low → High → Max**. The choice is
  remembered between sessions.
- The API key is read from `DS-API-KEY` in the Electron main process. The
  assistant window never receives the key.
- The assistant knows the Probability Calculator: distributions, parameters,
  interval modes, cumulative mode and the matching GeoGebra commands.

### Drawing in GeoGebra

- Drawing is on by default and can be switched off in the assistant.
- The assistant can add points, lines, circles and other constructions to the
  open GeoGebra window.
- Drawings are applied as one undoable step. Every command is validated first,
  and commands that delete objects, run scripts or touch files are refused.
- Failed commands are reported in the chat instead of leaving the construction
  half-drawn.

### Network switching

- Opening the assistant turns airplane mode off and Wi-Fi on; closing it puts
  the machine back into airplane mode and turns Wi-Fi off.
- If the assistant is never opened, the network state is left alone. Closing the
  app also restores the network if the assistant had changed it.
- Set `GGB_DISABLE_NETWORK_TOGGLE=1` to turn this switching off.

### Documentation and tests

- The README now documents the shortcuts, the API key setup, the network toggle
  and the build steps.
- New unit and end-to-end tests cover the assistant, drawing validation, dock
  geometry, network switching and the probability prompt.

### Upgrading from 6.0.0

Replace the extracted folder with the new build. There is no in-place updater.
Set `DS-API-KEY` before launching if you want to use the assistant:

```powershell
[Environment]::SetEnvironmentVariable("DS-API-KEY", "sk-...", "User")
```

Restart GeoGebra after setting the variable.
