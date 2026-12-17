import assert from 'node:assert/strict';
import { test } from 'node:test';
import { confidence, nameHasAll, reaches } from '../src/palette/assume.ts';
import type { SearchResult } from '../src/palette/search.ts';

const r = (name: string, score: number) => ({ item: { name }, score }) as unknown as SearchResult;

test('assume: name has all the words', () => {
  assert.ok(nameHasAll('ca-orders-api-prod', ['orders', 'api', 'prod']));
  assert.ok(!nameHasAll('app-orders-web-prod', ['orders', 'api', 'prod']));
  assert.ok(nameHasAll('kv-orders', ['kv-orders']));
  assert.ok(!nameHasAll('ca-orders-api-prod', ['ord']), 'a part of a word is not enough');
  assert.ok(!nameHasAll('x', []));
});

test('assume: confidence levels', () => {
  assert.equal(confidence([], ['x']), null);
  assert.equal(confidence([r('ca-orders-api-prod', 10)], ['ord']), 'high', 'only one result');
  assert.equal(confidence([r('ca-orders-api-prod', 50), r('app-orders-web-prod', 45)], ['orders', 'api', 'prod']), 'high');
  assert.equal(confidence([r('ca-orders-api-prod', 50), r('ca-orders-api-prod-eu', 49)], ['orders', 'api', 'prod']), 'low', 'two names have all the words, close scores');
  assert.equal(confidence([r('ca-orders-api-dev', 60), r('ca-orders-api-prod', 40)], ['orders']), 'medium');
  assert.equal(confidence([r('ca-orders-api-dev', 50), r('ca-orders-api-prod', 48)], ['orders']), 'low');
});

test('assume: the bar', () => {
  assert.ok(reaches('high', 'high'));
  assert.ok(reaches('high', 'low'));
  assert.ok(!reaches('medium', 'high'));
  assert.ok(reaches('medium', 'medium'));
  assert.ok(!reaches('low', 'medium'));
  assert.ok(!reaches(null, 'low'));
});
