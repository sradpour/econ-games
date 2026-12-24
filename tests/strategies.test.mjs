// The ready-made strategies that stand in for the AI translator.
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.document = { baseURI: 'http://localhost/' };
const { READY_MADE, readyMade } = await import('../site/lib/pd.js');
const { readTranslation } = await import('../supabase/functions/translate-strategy/translation.js');

/** Plays a strategy against a fixed list of moves. */
function play(code, theirs) {
  const f = new Function(`${code}; return strategy;`)();
  const mine = [];
  theirs.forEach((_, i) => { const m = f(mine.slice(), theirs.slice(0, i), i + 1); assert.ok(m === 'C' || m === 'D'); mine.push(m); });
  return mine.join('');
}
const T = (s) => [...s];

test('every ready-made strategy and every setting runs and explains itself', () => {
  for (const kind of READY_MADE) {
    const combos = kind.fields.reduce((list, f) => list.flatMap((v) => f.options.map(([x]) => ({ ...v, [f.key]: x }))), [{}]);
    for (const v of combos) {
      const r = readyMade(kind.id, v);
      assert.ok(r.code.includes('function strategy'));
      assert.match(r.explanation, /^1\. /);
      assert.ok(!/undefined|NaN/.test(r.code + r.explanation), r.code);
      assert.equal(play(r.code, T('CDCDDCCDDDCCCCDCDCDC')).length, 20);
    }
  }
});

test('ready-made strategies do what their explanation says', () => {
  assert.equal(play(readyMade('copy', { first: 'D', forgive: '0' }).code, T('CDCC')), 'DCDC');
  assert.equal(play(readyMade('punish', { after: '1', length: '2' }).code, T('CDCCCC')), 'CCDDCC');
  assert.equal(play(readyMade('punish', { after: '2', length: '99' }).code, T('CDCDCCCC')), 'CCCCDDDD');
  assert.equal(play(readyMade('fixed', { coop: '100' }).code, T('DDD')), 'CCC');
  assert.equal(play(readyMade('fixed', { coop: '0' }).code, T('CCC')), 'DDD');
  assert.equal(play(readyMade('share', { first: 'C', min: '50' }).code, T('CDDDC')), 'CCCDD');
  assert.equal(readyMade('nope', { first: 'x' }).values.first, 'C', 'unknown choices fall back to the first one');
});

test('the translator\'s explanation reaches the student whether it comes as text, as a list or as a list of objects', () => {
  const code = 'function strategy() { return "C"; }', read = (x) => readTranslation(JSON.stringify({ code, ...x }));
  assert.equal(read({ explanation: '1. Cooperate.\n2. Copy.' }).explanation, '1. Cooperate.\n2. Copy.', 'text stays as it is');
  assert.equal(read({ explanation: ['Cooperate.', 'Copy.'] }).explanation, '1. Cooperate.\n2. Copy.', 'a list gets numbers');
  assert.equal(read({ explanation: ['1. Cooperate.', '2. Copy.'] }).explanation, '1. Cooperate.\n2. Copy.', 'numbers are not doubled');
  assert.equal(read({ explanation: [{ step: 1, text: 'Cooperate.' }, { step: 2, text: 'Copy.' }] }).explanation.split('\n').length, 2);
  assert.match(read({ explanation: { 1: 'Cooperate.', 2: 'Copy.' } }).explanation, /Cooperate\.\n.*Copy\./);
  assert.equal(read({ explanation: ['- Cooperate.', '- Copy.'] }).explanation, '1. Cooperate.\n2. Copy.');
  assert.equal(read({ explanation: ['Always cooperate.'] }).explanation, 'Always cooperate.');
  for (const none of [undefined, null, '', [], ['']]) assert.equal(read({ explanation: none }).explanation, '');
  assert.deepEqual(read({ assumptions: 'It forgives.' }).assumptions, ['It forgives.']);
  assert.deepEqual(read({ assumptions: ['One.', { note: 'Two.' }] }).assumptions, ['One.', 'Two.']);
  assert.deepEqual(read({}).assumptions, []);
  assert.equal(readTranslation('```json\n' + JSON.stringify({ code, explanation: ['A', 'B'] }) + '\n```').explanation, '1. A\n2. B');
  assert.throws(() => readTranslation('{"code":"return 1"}')); assert.throws(() => readTranslation('not json'));
});
