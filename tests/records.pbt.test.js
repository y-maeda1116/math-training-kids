'use strict';

// プロパティベーステスト（fast-check）。node --test tests/*.test.js で実行する。
// 性質は、別途の検証で証明したものと同じ。境界の値（上限ちょうど、重複、÷1 のだん）は生成器に混ぜる。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fc = require('fast-check');
const R = require('../records.js');

const NUM_RUNS = 300;
const UNITS = ['addEasy', 'add', 'sub', 'mul', 'div'];
const range = (f, t) => Array.from({ length: t - f + 1 }, (_, i) => f + i);
const keyOf = (e) => `${e.type}|${e.a}|${e.b}`;

/** モデル: main.js が出しうる問題（ランダム出題とじゅんばんモードの和、297 問） */
const GENERATED = [
  ...range(1, 3).flatMap((a) => range(1, 3).map((b) => ({ type: 'addEasy', a, b }))),
  ...range(1, 9).flatMap((a) => range(1, 9).map((b) => ({ type: 'add', a, b }))),
  ...range(1, 9).flatMap((a) => range(1, 9).map((b) => ({ type: 'mul', a, b }))),
  ...range(1, 9).flatMap((a) => range(1, a).map((b) => ({ type: 'sub', a, b }))),
  ...range(1, 9).flatMap((d) => range(1, 9).map((q) => ({ type: 'div', a: d * q, b: d }))),
];

/** モデル: 問題として成立するか */
const validModel = ({ type, a, b }) => {
  switch (type) {
    case 'addEasy': return a >= 1 && a <= 3 && b >= 1 && b <= 3;
    case 'add': case 'mul': return a >= 1 && a <= 9 && b >= 1 && b <= 9;
    case 'sub': return a >= 1 && a <= 9 && b >= 1 && b <= 9 && b <= a;
    case 'div': return a >= 1 && a <= 81 && b >= 1 && b <= 9 && a % b === 0 && a / b <= 9;
    default: return false;
  }
};

// 成立する問題（出しうる問題）
const validEntry = fc.constantFrom(...GENERATED);
// 範囲の少し外まで含む任意の問題（÷1 のだん、上限ちょうど・上限の次、割り切れない、0 を含む）
const anyEntry = fc.record({
  type: fc.constantFrom(...UNITS),
  a: fc.integer({ min: 0, max: 82 }),
  b: fc.integer({ min: 0, max: 10 }),
});
const entry = fc.oneof(
  { weight: 3, arbitrary: validEntry },
  { weight: 2, arbitrary: anyEntry },
  { weight: 1, arbitrary: fc.constantFrom({ type: 'div', a: 3, b: 1 }, { type: 'div', a: 81, b: 9 }, { type: 'div', a: 10, b: 1 }, { type: 'sub', a: 1, b: 2 }) },
);
// 型の違う値や、余計なプロパティを持つ値も混ぜる
const junk = fc.oneof(
  fc.constant(null), fc.integer(), fc.string(), fc.constant([]),
  fc.record({ type: fc.constantFrom('x', 'mix', '__proto__'), a: fc.integer(), b: fc.integer() }),
  fc.record({ type: fc.constantFrom(...UNITS), a: fc.double(), b: fc.constantFrom(1, 1.5, NaN, '1') }),
);
const rawEntry = fc.oneof({ weight: 4, arbitrary: entry }, { weight: 1, arbitrary: junk });
// 25 件を超える長さと、同じ問題の繰り返しを含む入力
const rawList = fc.oneof(
  fc.array(rawEntry, { maxLength: 60 }),
  fc.array(validEntry, { minLength: 21, maxLength: 60 }),
  fc.array(fc.constantFrom(...GENERATED.slice(0, 4)), { maxLength: 30 }),
);

// 保存してよい形: すべて成立し、重複が無く、20 件以下
const assertGood = (w) => {
  assert.ok(Array.isArray(w));
  assert.ok(w.length <= R.MAX_WRONG, `length ${w.length}`);
  assert.equal(new Set(w.map(keyOf)).size, w.length, 'duplicates');
  w.forEach((e) => assert.equal(validModel(e), true, JSON.stringify(e)));
};

test('isValidWrongEntry: 問題として成立するかのモデルと一致する', () => {
  fc.assert(fc.property(entry, (e) => R.isValidWrongEntry(e) === validModel(e)), { numRuns: NUM_RUNS });
});

test('main.js が出しうる 297 問は、どれも検証を通る（÷1 のだんを含む）', () => {
  assert.equal(GENERATED.length, 297);
  GENERATED.forEach((e) => assert.equal(R.isValidWrongEntry(e), true, JSON.stringify(e)));
  // 反例だった ÷1 のだん
  range(1, 9).forEach((q) => assert.equal(R.isValidWrongEntry({ type: 'div', a: q, b: 1 }), true));
  // 割り切れない・商が 10 以上・0 で割るは通さない
  [{ type: 'div', a: 7, b: 2 }, { type: 'div', a: 20, b: 1 }, { type: 'div', a: 0, b: 0 }].forEach(
    (e) => assert.equal(R.isValidWrongEntry(e), false),
  );
});

test('parseData: どんな入力でも、成立する問題だけ・重複なし・20 件以下で、先に出たものを残して末尾 20 件', () => {
  fc.assert(fc.property(rawList, (list) => {
    const { wrong } = R.parseData(JSON.stringify({ records: {}, wrong: list }));
    assertGood(wrong);
    // モデル: 成立するものだけを先に出たものを残して重複除去し、末尾 20 件
    const seen = new Set();
    const expected = [];
    list.filter((e) => validModel(e ?? {})).forEach((e) => {
      if (!seen.has(keyOf(e))) { seen.add(keyOf(e)); expected.push({ type: e.type, a: e.a, b: e.b }); }
    });
    assert.deepEqual(wrong, expected.slice(-R.MAX_WRONG));
  }), { numRuns: NUM_RUNS });
});

test('addWrong: 保存してよい形を保ち、成立する問題は末尾に来る。成立しない問題は無視する', () => {
  fc.assert(fc.property(rawList, entry, (list, e) => {
    const w = R.parseData(JSON.stringify({ wrong: list })).wrong;
    const next = R.addWrong(w, e);
    assertGood(next);
    if (validModel(e)) {
      assert.deepEqual(next[next.length - 1], { type: e.type, a: e.a, b: e.b });
      // モデル: 同じ問題を消して末尾に足し、末尾 20 件
      const expected = [...w.filter((x) => keyOf(x) !== keyOf(e)), { type: e.type, a: e.a, b: e.b }];
      assert.deepEqual(next, expected.slice(-R.MAX_WRONG));
    } else {
      assert.deepEqual(next, w);
    }
  }), { numRuns: NUM_RUNS });
});

test('addWrong: 上限ちょうど（20 件）の状態に足しても 20 件で、いちばん古いものが落ちる', () => {
  const w = GENERATED.slice(0, R.MAX_WRONG);
  const fresh = GENERATED[100];
  const next = R.addWrong(w, fresh);
  assert.equal(next.length, R.MAX_WRONG);
  assert.deepEqual(next[next.length - 1], fresh);
  assert.equal(next.some((x) => keyOf(x) === keyOf(w[0])), false);
  // すでに入っている問題なら件数は変わらず、末尾に移る
  const again = R.addWrong(w, w[3]);
  assert.equal(again.length, R.MAX_WRONG);
  assert.deepEqual(again[again.length - 1], w[3]);
});

// ---- ベスト記録 ----
const count = fc.oneof(fc.integer({ min: 0, max: 5 }), fc.integer({ min: 0, max: 100 }));
const optTime = fc.option(fc.constantFrom(1, 5, 10, 10.5, 30, 100, 1e6), { nil: undefined });
const optCount = fc.option(fc.integer({ min: 1, max: 20 }), { nil: undefined });
const prevRecord = fc.record({ bestTime: optTime, bestCombo: optCount, bestCorrect: optCount }).map((r) => {
  const out = {};
  Object.entries(r).forEach(([k, v]) => { if (v !== undefined) { out[k] = v; } });
  return out;
});
const result = fc.record({
  unit: fc.constantFrom('add', 'mix'),
  mode: fc.constantFrom('ta', 'endless'),
  correct: count,
  total: fc.oneof(fc.constant(10), count),
  seconds: fc.oneof(fc.constantFrom(1, 5, 10, 10.5, 30, 100, 1e6, 0, -1, NaN, Infinity), fc.double({ min: 0.1, max: 200, noNaN: true })),
  maxCombo: count,
}).chain((r) => fc.oneof(fc.constant(r), fc.constant({ ...r, correct: r.total })));

test('applyResult: ベストタイムは短くなるだけ、コンボ・正解数は増えるだけ', () => {
  fc.assert(fc.property(prevRecord, result, (prev, r) => {
    const data = { records: { [`${r.unit}|${r.mode}`]: prev }, wrong: [] };
    const next = R.applyResult(data, r).record;
    if (prev.bestTime !== undefined) { assert.ok(next.bestTime !== undefined && next.bestTime <= prev.bestTime); }
    if (prev.bestCombo !== undefined) { assert.ok(next.bestCombo !== undefined && next.bestCombo >= prev.bestCombo); }
    if (prev.bestCorrect !== undefined) { assert.ok(next.bestCorrect !== undefined && next.bestCorrect >= prev.bestCorrect); }
  }), { numRuns: NUM_RUNS });
});

test('applyResult: 「こうしん」はどれかの記録が変わったときだけで、モデルと一致する', () => {
  fc.assert(fc.property(prevRecord, result, (prev, r) => {
    const data = { records: { [`${r.unit}|${r.mode}`]: prev }, wrong: [] };
    const out = R.applyResult(data, r);
    const next = out.record;
    // モデル
    const better = (lt, v, p) => p === undefined || lt(v, p);
    const time = r.mode === 'ta' && r.correct === r.total && r.seconds > 0 && Number.isFinite(r.seconds)
      && better((x, y) => x < y, r.seconds, prev.bestTime);
    const combo = r.maxCombo > 0 && better((x, y) => x > y, r.maxCombo, prev.bestCombo);
    const corr = r.mode === 'endless' && r.correct > 0 && better((x, y) => x > y, r.correct, prev.bestCorrect);
    assert.equal(out.isNewBest, time || combo || corr);
    assert.deepEqual(out.updated, { time, combo, correct: corr });
    const changed = next.bestTime !== prev.bestTime || next.bestCombo !== prev.bestCombo
      || next.bestCorrect !== prev.bestCorrect;
    assert.equal(out.isNewBest, changed);
    // 元のデータは変えない
    assert.deepEqual(data.records[`${r.unit}|${r.mode}`], prev);
  }), { numRuns: NUM_RUNS });
});

test('applyResult: 同じタイム・同じコンボ・同じ正解数では「こうしん」にならない（境界）', () => {
  fc.assert(fc.property(
    fc.constantFrom(5, 10.5, 30), fc.integer({ min: 1, max: 20 }), fc.integer({ min: 1, max: 20 }),
    (t, combo, corr) => {
      const prev = { bestTime: t, bestCombo: combo, bestCorrect: corr };
      const ta = R.applyResult({ records: { 'add|ta': prev }, wrong: [] },
        { unit: 'add', mode: 'ta', correct: 10, total: 10, seconds: t, maxCombo: combo });
      assert.equal(ta.isNewBest, false);
      const endless = R.applyResult({ records: { 'add|endless': prev }, wrong: [] },
        { unit: 'add', mode: 'endless', correct: corr, total: corr, seconds: 99, maxCombo: combo });
      assert.equal(endless.isNewBest, false);
    },
  ), { numRuns: 100 });
});
