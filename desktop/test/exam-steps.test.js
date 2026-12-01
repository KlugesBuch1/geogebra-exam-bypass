'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { EXAM_STEPS_HEADING, buildExamStepsPrompt } = require('../exam-steps');

test('the exam prompt asks for a copyable section with the exact heading', () => {
  const prompt = buildExamStepsPrompt();
  assert.equal(EXAM_STEPS_HEADING, 'Exam Calculation Steps');
  assert.ok(prompt.includes(EXAM_STEPS_HEADING));
  assert.match(prompt, /exact heading/);
  assert.match(prompt, /writes on the exam paper/);
});

test('the exam prompt requires complete visible algebra', () => {
  const prompt = buildExamStepsPrompt();
  assert.match(prompt, /formula or rule, substitution/);
  assert.match(prompt, /every algebraic step/);
  assert.match(prompt, /intermediate results/);
  assert.match(prompt, /one transformation per step/);
  assert.match(prompt, /do not skip a step/);
  assert.match(prompt, /short answer sentence/);
});

test('the exam prompt covers units, rounding, multiple parts and probabilities', () => {
  const prompt = buildExamStepsPrompt();
  assert.match(prompt, /unit, percent sign or probability notation/);
  assert.match(prompt, /Round only at the end/);
  assert.match(prompt, /several parts/);
  assert.match(prompt, /distribution, its parameters and the bounds/);
  assert.match(prompt, /decimal separator/);
});

test('the exam prompt has no German text left', () => {
  assert.doesNotMatch(buildExamStepsPrompt(), /[\u00e4\u00f6\u00fc\u00c4\u00d6\u00dc\u00df]/);
});

test('the exam prompt keeps handwritten maths free of GeoGebra syntax', () => {
  const prompt = buildExamStepsPrompt();
  assert.match(prompt, /not GeoGebra syntax/);
  assert.match(prompt, /and not Normal\(0, 1, 1\.96, true\)/);
});

test('the exam prompt keeps commands separate and forbids invented values', () => {
  const prompt = buildExamStepsPrompt();
  assert.match(prompt, /only a check, never a replacement/);
  assert.match(prompt, /Never invent a number/);
  assert.match(prompt, /full symbolic derivation/);
  assert.doesNotMatch(prompt, /```geogebra/);
});
