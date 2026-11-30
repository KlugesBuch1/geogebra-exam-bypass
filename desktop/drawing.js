'use strict';

// Shared drawing helpers for the AI sidekick. This file runs in the Electron
// main process (CommonJS) and in the chat renderer (as window.geoDrawing), so it
// has no Node or Electron dependencies.
//
// The model describes a construction as a ```geogebra block. The main process
// validates the commands again before handing them to the GeoGebra applet.

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.geoDrawing = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const MAX_COMMANDS = 24;
  const MAX_COMMAND_CHARS = 500;
  const MAX_TOTAL_CHARS = 6000;
  const MAX_BLOCKS = 4;
  const MAX_CANVAS_OBJECTS = 60;
  const MAX_CANVAS_NAME_CHARS = 40;

  // These operations do not draw: they delete, rewrite, run scripts, or touch
  // the file system. The assistant is told not to use them and the bridge
  // refuses them even if the model ignores that instruction.
  const RESTRICTED_COMMAND = /^(Delete\w*|Execute\w*|SetValue\w*|SetText\w*|SetPerspective\w*|SetActiveView\w*|SetMode\w*|SetXML\w*|EvalXML\w*|RunClickScript\w*|RunUpdateScript\w*|StartAnimation\w*|Play\w*|Export\w*|Print\w*|Save\w*|OpenFile\w*)\b/i;

  function normalizeLineEndings(text) {
    return String(text == null ? '' : text).replace(/\r\n?/g, '\n');
  }

  function parseCommands(code) {
    const commands = [];
    for (const rawLine of normalizeLineEndings(code).split('\n')) {
      let line = rawLine.trim();
      if (!line || line.startsWith('#') || line.startsWith('//')) {
        continue;
      }
      while (line.endsWith(';')) {
        line = line.slice(0, -1).trim();
      }
      if (line) {
        commands.push(line);
      }
    }
    return commands;
  }

  /**
   * Return every complete ```geogebra block in a markdown answer, in order.
   * Fences in other languages are ignored, and an unterminated block is not
   * returned because its commands may still be streaming.
   */
  function extractGeoGebraBlocks(markdown) {
    const lines = normalizeLineEndings(markdown).split('\n');
    const blocks = [];
    let inFence = false;
    let language = '';
    let body = [];

    for (const line of lines) {
      const fence = line.match(/^\s*```([A-Za-z0-9_+-]*)\s*$/);
      if (fence) {
        if (!inFence) {
          inFence = true;
          language = fence[1].toLowerCase();
          body = [];
        } else {
          if (language === 'geogebra' && blocks.length < MAX_BLOCKS) {
            const code = body.join('\n');
            blocks.push({ code, commands: parseCommands(code) });
          }
          inFence = false;
          language = '';
          body = [];
        }
        continue;
      }
      if (inFence) {
        body.push(line);
      }
    }

    return blocks;
  }

  function validateCommands(rawCommands) {
    if (!Array.isArray(rawCommands) || rawCommands.length === 0) {
      return { ok: false, commands: [], error: 'The drawing has no commands.' };
    }
    if (rawCommands.length > MAX_COMMANDS) {
      return {
        ok: false,
        commands: [],
        error: `A drawing can have at most ${MAX_COMMANDS} commands.`,
      };
    }

    const commands = [];
    let total = 0;
    for (let i = 0; i < rawCommands.length; i += 1) {
      const raw = rawCommands[i];
      if (typeof raw !== 'string') {
        return { ok: false, commands: [], error: `Command ${i + 1} is not text.` };
      }
      const command = raw.trim().replace(/;+$/, '').trim();
      if (!command) {
        return { ok: false, commands: [], error: `Command ${i + 1} is empty.` };
      }
      if (/[\r\n\0]/.test(command)) {
        return {
          ok: false,
          commands: [],
          error: `Command ${i + 1} must fit on one line.`,
        };
      }
      if (command.length > MAX_COMMAND_CHARS) {
        return {
          ok: false,
          commands: [],
          error: `Command ${i + 1} is longer than ${MAX_COMMAND_CHARS} characters.`,
        };
      }
      if (RESTRICTED_COMMAND.test(command)) {
        return {
          ok: false,
          commands: [],
          error: `Command ${i + 1} uses an operation that is not allowed for drawing.`,
        };
      }
      total += command.length;
      if (total > MAX_TOTAL_CHARS) {
        return { ok: false, commands: [], error: 'The drawing is too large.' };
      }
      commands.push(command);
    }

    return { ok: true, commands, error: '' };
  }

  function validateDrawRequest(payload) {
    if (!payload || typeof payload !== 'object') {
      throw new Error('No drawing was provided.');
    }
    const result = validateCommands(payload.commands);
    if (!result.ok) {
      throw new Error(result.error);
    }
    return result.commands;
  }

  function normalizeCanvas(canvas) {
    if (!Array.isArray(canvas)) {
      return [];
    }
    const objects = [];
    for (const item of canvas) {
      if (!item || typeof item !== 'object') {
        continue;
      }
      const name = String(item.name == null ? '' : item.name)
        .replace(/[^A-Za-z0-9_]/g, '')
        .slice(0, MAX_CANVAS_NAME_CHARS);
      if (!name) {
        continue;
      }
      const type = String(item.type == null ? '' : item.type)
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '')
        .slice(0, 20);
      objects.push({ name, type });
      if (objects.length >= MAX_CANVAS_OBJECTS) {
        break;
      }
    }
    return objects;
  }

  function canvasSummary(canvas) {
    const objects = normalizeCanvas(canvas);
    if (objects.length === 0) {
      return 'The GeoGebra canvas is currently empty.';
    }
    const list = objects
      .map((object) => (object.type ? `${object.name} (${object.type})` : object.name))
      .join(', ');
    return `Objects already on the GeoGebra canvas: ${list}.`;
  }

  function buildDrawingPrompt(canvas) {
    return [
      'You are the assistant inside GeoGebra Classic 6 and you can construct objects on the open GeoGebra canvas.',
      '',
      'When a construction helps, put the commands in one fenced code block tagged geogebra, for example:',
      '```geogebra',
      'A = (1, 2)',
      'B = (4, 2)',
      'Circle(A, B)',
      '```',
      '',
      'Rules for that block:',
      '- Use one valid GeoGebra command per line. No comments, numbering or prose inside the block.',
      '- Give every new object a unique label and do not reuse a label that already exists.',
      '- Build on the existing canvas objects when the user refers to them.',
      '- Construction commands include A = (1, 2), Segment(A, B), Line(A, B), Circle(A, B), Polygon(A, B, C), Midpoint(A, B), PerpendicularLine(C, Segment(A, B)), Intersect(c, d) and f(x) = x^2.',
      `- Use at most ${MAX_COMMANDS} commands. Do not delete or modify existing objects and do not run scripts, export or print.`,
      '- Put the explanation outside the block. The app applies the block after the answer, so do not claim an object was drawn earlier.',
      '- If the user only asks a question, answer normally without a block. If the user asks you to draw or construct something, include the block.',
      '',
      canvasSummary(canvas),
    ].join('\n');
  }

  return {
    MAX_BLOCKS,
    MAX_CANVAS_OBJECTS,
    MAX_COMMAND_CHARS,
    MAX_COMMANDS,
    MAX_TOTAL_CHARS,
    buildDrawingPrompt,
    canvasSummary,
    extractGeoGebraBlocks,
    normalizeCanvas,
    parseCommands,
    validateCommands,
    validateDrawRequest,
  };
});
