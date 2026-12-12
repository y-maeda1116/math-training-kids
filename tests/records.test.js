'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const R = require('../records.js');

const memoryStorage = (initial = {}) => {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    dump: () => Object.fromEntries(map),
  };
};

const ta = (over = {}) => ({ unit: 'add', mode: 'ta', correct: 10, total: 10, seconds: 30, maxCombo: 6, ...over });

test('parseData: 壊れた・形の違うデータは初期状態に戻す', () => {
  const empty = { records: {}, wrong: [] };
  for (const raw of [null, undefined, '', '{bad', 'null', '"x"', '1', '[]', '{}']) {
    assert.deepEqual(R.parseData(raw), empty, String(raw));
  }
  assert.deepEqual(R.parseData('{"records":1,"wrong":"a"}'), empty);
});

test('parseData: 不正なエントリだけを捨てる', () => {
  const raw = JSON.stringify({
    records: {
      'add|ta': { bestTime: 25.5, bestCombo: 4, extra: 1 },
      'sub|ta': { bestTime: -3, bestCombo: 1.5 },
      'mul|ta': 'x',
    },
    wrong: [
      { type: 'add', a: 3, b: 4 },
      { type: 'add', a: 3, b: 4 },
      { type: 'div', a: 7, b: 2 },
      { type: 'sub', a: 2, b: 5 },
      { type: 'xxx', a: 1, b: 1 },
      { type: 'mul', a: '3', b: 3 },
      null,
    ],
  });
  const data = R.parseData(raw);
  assert.deepEqual(data.records, { 'add|ta': { bestTime: 25.5, bestCombo: 4 } });
  assert.deepEqual(data.wrong, [{ type: 'add', a: 3, b: 4 }]);
});

test('parseData: まちがえ履歴は直近 MAX_WRONG 件に絞る', () => {
  const wrong = Array.from({ length: 30 }, (_, i) => ({ type: 'add', a: (i % 9) + 1, b: Math.floor(i / 9) + 1 }));
  const data = R.parseData(JSON.stringify({ records: {}, wrong }));
  assert.equal(data.wrong.length, R.MAX_WRONG);
  assert.deepEqual(data.wrong.at(-1), wrong.at(-1));
});

test('applyResult: 初回はタイム・れんぞくが記録され「こうしん」になる', () => {
  const out = R.applyResult({ records: {}, wrong: [] }, ta());
  assert.equal(out.isNewBest, true);
  assert.deepEqual(out.updated, { time: true, combo: true, correct: false });
  assert.deepEqual(out.data.records['add|ta'], { bestTime: 30, bestCombo: 6 });
});

test('applyResult: より速い・より長いときだけ更新し、元データは変更しない', () => {
  const base = { records: { 'add|ta': { bestTime: 30, bestCombo: 6 } }, wrong: [] };
  const faster = R.applyResult(base, ta({ seconds: 25, maxCombo: 5 }));
  assert.deepEqual(faster.updated, { time: true, combo: false, correct: false });
  assert.deepEqual(faster.data.records['add|ta'], { bestTime: 25, bestCombo: 6 });
  assert.deepEqual(base.records['add|ta'], { bestTime: 30, bestCombo: 6 });

  const same = R.applyResult(base, ta({ seconds: 30, maxCombo: 6 }));
  assert.equal(same.isNewBest, false);
  assert.equal(same.data, base);
});

test('applyResult: 全問せいかいでないタイムはベストタイムにならない', () => {
  const out = R.applyResult({ records: {}, wrong: [] }, ta({ correct: 9, seconds: 5, maxCombo: 3 }));
  assert.equal(out.updated.time, false);
  assert.equal(out.data.records['add|ta'].bestTime, undefined);
  assert.equal(out.data.records['add|ta'].bestCombo, 3);
});

test('applyResult: エンドレスは最高せいかい数と最高れんぞくを記録、たんごごとに別管理', () => {
  const r1 = R.applyResult({ records: {}, wrong: [] }, { unit: 'mul', mode: 'endless', correct: 7, total: 10, seconds: 0, maxCombo: 7 });
  assert.deepEqual(r1.data.records['mul|endless'], { bestCombo: 7, bestCorrect: 7 });
  const r2 = R.applyResult(r1.data, { unit: 'div', mode: 'endless', correct: 2, total: 10, seconds: 0, maxCombo: 2 });
  assert.deepEqual(Object.keys(r2.data.records).sort(), ['div|endless', 'mul|endless']);
  assert.deepEqual(r2.data.records['mul|endless'], { bestCombo: 7, bestCorrect: 7 });
});

test('applyResult: 0 もん正解では記録しない', () => {
  const out = R.applyResult({ records: {}, wrong: [] }, { unit: 'add', mode: 'endless', correct: 0, total: 10, seconds: 0, maxCombo: 0 });
  assert.equal(out.isNewBest, false);
});

test('addWrong / removeWrong: 重複は最新位置へ移し、上限を超えたら古いものから捨てる', () => {
  let wrong = [];
  wrong = R.addWrong(wrong, { type: 'add', a: 1, b: 2 });
  wrong = R.addWrong(wrong, { type: 'mul', a: 3, b: 4 });
  wrong = R.addWrong(wrong, { type: 'add', a: 1, b: 2 });
  assert.deepEqual(wrong.map((e) => `${e.type}${e.a}${e.b}`), ['mul34', 'add12']);

  assert.equal(R.addWrong(wrong, { type: 'div', a: 7, b: 2 }), wrong);

  for (let i = 1; i <= 25; i++) { wrong = R.addWrong(wrong, { type: 'add', a: (i % 9) + 1, b: (i % 7) + 2 }); }
  assert.ok(wrong.length <= R.MAX_WRONG);

  const removed = R.removeWrong([{ type: 'add', a: 1, b: 2 }, { type: 'mul', a: 3, b: 4 }], { type: 'add', a: 1, b: 2 });
  assert.deepEqual(removed, [{ type: 'mul', a: 3, b: 4 }]);
});

test('createStore: 保存してリロード相当の再作成で復元できる', () => {
  const storage = memoryStorage();
  const s1 = R.createStore(storage);
  s1.recordResult(ta());
  s1.addWrong({ type: 'sub', a: 9, b: 4 });

  const s2 = R.createStore(storage);
  assert.deepEqual(s2.getRecord('add', 'ta'), { bestTime: 30, bestCombo: 6 });
  assert.deepEqual(s2.getWrong(), [{ type: 'sub', a: 9, b: 4 }]);
  assert.match(Object.keys(storage.dump())[0], /^mtk:v1$/);
});

test('createStore: 壊れた保存データでも起動し、初期状態で使える', () => {
  const store = R.createStore(memoryStorage({ [R.STORAGE_KEY]: '{"records":{"add|ta":{"bestTime":"x"}},"wrong":[{"type":"div","a":5,"b":2}]}' }));
  assert.equal(store.getRecord('add', 'ta'), null);
  assert.deepEqual(store.getWrong(), []);
  store.addWrong({ type: 'add', a: 2, b: 2 });
  assert.equal(store.getWrong().length, 1);
});

test('createStore: localStorage が使えない・書き込みに失敗しても動作する', () => {
  const noStorage = R.createStore(null);
  const out = noStorage.recordResult(ta());
  assert.equal(out.isNewBest, true);
  assert.deepEqual(noStorage.getRecord('add', 'ta'), { bestTime: 30, bestCombo: 6 });

  const throwing = {
    getItem: () => { throw new Error('denied'); },
    setItem: () => { throw new Error('quota'); },
  };
  const store = R.createStore(throwing);
  store.addWrong({ type: 'add', a: 4, b: 4 });
  assert.equal(store.getWrong().length, 1);
});

test('parseData: 許可リストにないキーは取り込まない（__proto__ など）', () => {
  const raw = '{"records":{"__proto__":{"bestTime":1},"constructor":{"bestTime":1},"toString":{"bestTime":1},'
    + '"add|ta":{"bestTime":9},"review|ta":{"bestTime":9},"add|xxx":{"bestTime":9},"mix|endless":{"bestCorrect":3}},"wrong":[]}';
  const data = R.parseData(raw);
  assert.deepEqual(Object.keys(data.records).sort(), ['add|ta', 'mix|endless']);
  assert.equal(Object.getPrototypeOf(data.records), Object.prototype);
  assert.equal({}.bestTime, undefined);
});

test('isValidWrongEntry: たんごごとの値域で検証する', () => {
  const ok = [
    { type: 'addEasy', a: 3, b: 1 }, { type: 'add', a: 9, b: 9 }, { type: 'sub', a: 9, b: 1 },
    { type: 'mul', a: 9, b: 9 }, { type: 'div', a: 81, b: 9 }, { type: 'div', a: 18, b: 2 },
    // じゅんばんモードの ÷1 のだん
    { type: 'div', a: 9, b: 1 }, { type: 'div', a: 1, b: 1 },
  ];
  const ng = [
    { type: 'addEasy', a: 50, b: 3 }, { type: 'addEasy', a: 4, b: 1 }, { type: 'addEasy', a: 1, b: 4 },
    { type: 'add', a: 81, b: 9 }, { type: 'sub', a: 10, b: 1 }, { type: 'mul', a: 81, b: 9 },
    { type: 'div', a: 20, b: 2 }, { type: 'div', a: 82, b: 9 }, { type: 'div', a: 10, b: 1 },
    { type: 'div', a: 7, b: 2 },
  ];
  ok.forEach((e) => assert.equal(R.isValidWrongEntry(e), true, JSON.stringify(e)));
  ng.forEach((e) => assert.equal(R.isValidWrongEntry(e), false, JSON.stringify(e)));
});

test('main.js が出しうる問題は、まちがえたら必ず保存できる（ランダム出題・じゅんばんモードの全問）', () => {
  const range = (f, t) => Array.from({ length: t - f + 1 }, (_, i) => f + i);
  const all = [];
  range(1, 3).forEach((a) => range(1, 3).forEach((b) => all.push({ type: 'addEasy', a, b })));
  range(1, 9).forEach((a) => range(1, 9).forEach((b) => all.push({ type: 'add', a, b }, { type: 'mul', a, b })));
  range(1, 9).forEach((a) => range(1, a).forEach((b) => all.push({ type: 'sub', a, b })));
  range(1, 9).forEach((d) => range(1, 9).forEach((q) => all.push({ type: 'div', a: d * q, b: d })));
  assert.equal(all.length, 297);
  all.forEach((e) => assert.equal(R.isValidWrongEntry(e), true, JSON.stringify(e)));
});
