import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validName } from './rules.js';

void test('accepts names with internal and surrounding spaces', () => {
  for (const name of ['report final.txt', 'report  final.txt', ' report.txt ']) {
    assert.equal(validName(name), true, JSON.stringify(name));
  }
});

void test('rejects blank names, path separators, navigation names, and invalid characters', () => {
  for (const name of ['', '   ', 'a/b', 'a\\b', '.', '..', 'a\n', '\ud800', '\udc00']) {
    assert.equal(validName(name), false, JSON.stringify(name));
  }
});

void test('counts Unicode code points when enforcing the name limit', () => {
  assert.equal(validName('😀'.repeat(255)), true);
  assert.equal(validName('😀'.repeat(256)), false);
});
