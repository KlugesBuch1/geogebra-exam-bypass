'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { DISTRIBUTIONS, buildProbabilityPrompt } = require('../probability');

test('probability prompt covers the calculator workflow', () => {
  const prompt = buildProbabilityPrompt();
  assert.match(prompt, /Probability Calculator/);
  assert.match(prompt, /View menu/);
  assert.match(prompt, /Interval/);
  assert.match(prompt, /Left Sided/);
  assert.match(prompt, /Right Sided/);
  assert.match(prompt, /Two tailed/);
  assert.match(prompt, /Cumulative/);
  assert.match(prompt, /Table button/);
  assert.match(prompt, /4 decimal places/);
  assert.doesNotMatch(prompt, /```geogebra/);
});

test('probability prompt lists every distribution and its command', () => {
  const prompt = buildProbabilityPrompt();
  for (const distribution of DISTRIBUTIONS) {
    assert.ok(prompt.includes(distribution), `missing ${distribution}`);
  }
  for (const command of [
    'Normal(',
    'TDistribution(',
    'ChiSquared(',
    'FDistribution(',
    'Cauchy(',
    'Exponential(',
    'BetaDist(',
    'Gamma(',
    'Weibull(',
    'Logistic(',
    'LogNormal(',
    'BinomialDist(',
    'Pascal(',
    'HyperGeometric(',
    'Poisson(',
  ]) {
    assert.ok(prompt.includes(command), `missing ${command}`);
  }
});

test('probability prompt explains how to reproduce a result', () => {
  const prompt = buildProbabilityPrompt();
  assert.match(prompt, /add true as the last argument/);
  assert.match(prompt, /InverseNormal\(/);
  assert.match(prompt, /difference of two cumulative values/);
  assert.match(prompt, /Do not invent a numerical result/);
});
