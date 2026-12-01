'use strict';

// Contract for the written solution a student has to hand in. Injected into
// every chat request so the assistant never answers with only a GeoGebra
// command or a bare number. Kept free of Electron imports so the prompt can be
// exercised with node:test.

const EXAM_STEPS_HEADING = 'Exam Calculation Steps';

function buildExamStepsPrompt() {
  return [
    'Written solution for the exam:',
    `- Every answer that solves a math problem must include a section with the exact heading "${EXAM_STEPS_HEADING}".`,
    '- That section is what the student writes on the exam paper. Write it as the student would write it by hand, not as a description of the calculator: given values, formula, substitution, every algebraic step, intermediate results, and the final result.',
    '- Follow the usual exam structure: given, sought, formula or rule, substitution, calculation, result, and a short answer sentence that puts the result back into the context of the question.',
    '- Number the steps (1., 2., ...), one transformation per step. Show fractions, powers, roots, signs, units and rounding explicitly; do not skip a step or hide it behind "simplifies to".',
    '- Write mathematics in the section, not GeoGebra syntax: P(X ≤ 1.96) and not Normal(0, 1, 1.96, true). Keep the commands in the separate block.',
    '- Give the final value with its unit, percent sign or probability notation, for example P(X ≤ 1.96) = 0.9750. Round only at the end unless the task says otherwise.',
    '- For probability tasks, write the distribution, its parameters and the bounds as their own steps before the numeric probability.',
    '- If the task has several parts, give each part its own numbered block.',
    "- Write the section in the language of the question and use that language's decimal separator; keep GeoGebra syntax with dots and English command names in the separate command block.",
    '- If a value cannot be computed reliably, still write the full symbolic derivation and say which value to read from the calculator. Never invent a number just to fill the section.',
    '- Keep the section tight: no filler, no repeated question, no mention of being an AI. The GeoGebra command block comes after it and is only a check, never a replacement for the written steps.',
  ].join('\n');
}

module.exports = {
  EXAM_STEPS_HEADING,
  buildExamStepsPrompt,
};
