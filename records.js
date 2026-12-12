'use strict';

/* ============================================================
 * ベスト記録・まちがえた問題の保存（localStorage）
 *
 * - 純粋関数と、保存先を差し替えられる createStore で構成（node でテスト可能）
 * - キー名にバージョンを付け、壊れたデータは破棄して初期状態にする
 * - localStorage が使えない環境ではメモリ上だけで動作する
 * ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.MtkRecords = api;
  }
}(typeof self !== 'undefined' ? self : this, () => {
  const STORAGE_KEY = 'mtk:v1';
  const MAX_WRONG = 20;
  const WRONG_UNITS = ['addEasy', 'add', 'sub', 'mul', 'div'];
  // 記録の対象になるたんご（「まちがえたもんだい」は対象外）とモード
  const RECORD_UNITS = ['addEasy', 'add', 'sub', 'mul', 'div', 'mix'];
  const RECORD_MODES = ['ta', 'endless'];
  // たんごごとの出題範囲（main.js のランダム出題とじゅんばんモードの両方を含める）。わりざんの a は わる数 × 商（1〜9）
  const OPERAND_RANGES = {
    addEasy: { maxA: 3, maxB: 3 },
    add: { maxA: 9, maxB: 9 },
    sub: { maxA: 9, maxB: 9 },
    mul: { maxA: 9, maxB: 9 },
    div: { maxA: 81, maxB: 9 },
  };

  const isCount = (v) => Number.isInteger(v) && v >= 0;
  const isPositiveFinite = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;
  const isPlainObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

  const emptyData = () => ({ records: {}, wrong: [] });

  const recordKey = (unit, mode) => `${unit}|${mode}`;
  const VALID_RECORD_KEYS = new Set(
    RECORD_UNITS.flatMap((unit) => RECORD_MODES.map((mode) => recordKey(unit, mode))),
  );
  const wrongKey = (entry) => `${entry.type}|${entry.a}|${entry.b}`;

  /** たんご・a・b がその単元の問題として成立するか（わりざんは割り切れる、ひきざんは a ≥ b など） */
  const isValidWrongEntry = (entry) => {
    if (!isPlainObject(entry)) { return false; }
    const { type, a, b } = entry;
    if (!WRONG_UNITS.includes(type)) { return false; }
    if (!Number.isInteger(a) || !Number.isInteger(b)) { return false; }
    const { maxA, maxB } = OPERAND_RANGES[type];
    if (a < 1 || b < 1 || a > maxA || b > maxB) { return false; }
    if (type === 'sub') { return a >= b; }
    // じゅんばんモードには ÷1 のだん（1÷1 … 9÷1）があるので、わる数は 1 から（ランダム出題は 2 から）
    if (type === 'div') { return a % b === 0 && a / b <= 9; }
    return true;
  };

  const sanitizeRecord = (value) => {
    if (!isPlainObject(value)) { return null; }
    const record = {};
    if (isPositiveFinite(value.bestTime)) { record.bestTime = value.bestTime; }
    if (isCount(value.bestCombo) && value.bestCombo > 0) { record.bestCombo = value.bestCombo; }
    if (isCount(value.bestCorrect) && value.bestCorrect > 0) { record.bestCorrect = value.bestCorrect; }
    return Object.keys(record).length > 0 ? record : null;
  };

  /** 保存文字列を読み込み、形の正しい部分だけを返す。壊れていれば初期状態。 */
  const parseData = (raw) => {
    if (typeof raw !== 'string') { return emptyData(); }
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return emptyData();
    }
    if (!isPlainObject(parsed)) { return emptyData(); }

    const data = emptyData();
    if (isPlainObject(parsed.records)) {
      Object.entries(parsed.records).forEach(([key, value]) => {
        // 許可リストにないキー（__proto__ など）は取り込まない
        if (!VALID_RECORD_KEYS.has(key)) { return; }
        const record = sanitizeRecord(value);
        if (record) { data.records[key] = record; }
      });
    }
    if (Array.isArray(parsed.wrong)) {
      const seen = new Set();
      parsed.wrong.forEach((entry) => {
        if (!isValidWrongEntry(entry)) { return; }
        const normalized = { type: entry.type, a: entry.a, b: entry.b };
        const key = wrongKey(normalized);
        if (seen.has(key)) { return; }
        seen.add(key);
        data.wrong.push(normalized);
      });
      data.wrong = data.wrong.slice(-MAX_WRONG);
    }
    return data;
  };

  /**
   * 結果からベスト記録を更新する（元のデータは変更しない）。
   * - ベストタイムは「全問せいかい」のタイムアタックだけが対象
   * - 初めて記録がついた場合も「こうしん」として扱う
   */
  const applyResult = (data, { unit, mode, correct, total, seconds, maxCombo }) => {
    const key = recordKey(unit, mode);
    const prev = data.records[key] || {};
    const next = { ...prev };
    const updated = { time: false, combo: false, correct: false };

    if (mode === 'ta' && correct === total && isPositiveFinite(seconds)
      && (prev.bestTime === undefined || seconds < prev.bestTime)) {
      next.bestTime = seconds;
      updated.time = true;
    }
    if (maxCombo > 0 && (prev.bestCombo === undefined || maxCombo > prev.bestCombo)) {
      next.bestCombo = maxCombo;
      updated.combo = true;
    }
    if (mode === 'endless' && correct > 0
      && (prev.bestCorrect === undefined || correct > prev.bestCorrect)) {
      next.bestCorrect = correct;
      updated.correct = true;
    }

    const changed = updated.time || updated.combo || updated.correct;
    return {
      data: changed ? { ...data, records: { ...data.records, [key]: next } } : data,
      record: changed ? next : prev,
      updated,
      isNewBest: changed,
    };
  };

  /** まちがえた問題を追加する。同じ問題は最新の位置に移し、直近 MAX_WRONG 件だけ残す。 */
  const addWrong = (wrong, entry) => {
    if (!isValidWrongEntry(entry)) { return wrong; }
    const normalized = { type: entry.type, a: entry.a, b: entry.b };
    const key = wrongKey(normalized);
    return [...wrong.filter((e) => wrongKey(e) !== key), normalized].slice(-MAX_WRONG);
  };

  const removeWrong = (wrong, entry) => {
    if (!isPlainObject(entry)) { return wrong; }
    const key = wrongKey(entry);
    return wrong.filter((e) => wrongKey(e) !== key);
  };

  /** localStorage が使えるときだけ返す（プライベートモード等で例外になる環境は null） */
  const getBrowserStorage = () => {
    try {
      const storage = window.localStorage;
      const probe = `${STORAGE_KEY}:probe`;
      storage.setItem(probe, '1');
      storage.removeItem(probe);
      return storage;
    } catch {
      return null;
    }
  };

  /** 保存先を注入できるストア。storage が null ならメモリのみで動く。 */
  const createStore = (storage = getBrowserStorage()) => {
    let data = emptyData();
    if (storage) {
      try {
        data = parseData(storage.getItem(STORAGE_KEY));
      } catch {
        data = emptyData();
      }
    }

    const persist = () => {
      if (!storage) { return; }
      try {
        storage.setItem(STORAGE_KEY, JSON.stringify(data));
      } catch {
        // 容量超過などは無視（メモリ上では動き続ける）
      }
    };

    return {
      getRecord: (unit, mode) => data.records[recordKey(unit, mode)] || null,
      getWrong: () => data.wrong.slice(),
      recordResult: (result) => {
        const outcome = applyResult(data, result);
        if (outcome.isNewBest) {
          data = outcome.data;
          persist();
        }
        return outcome;
      },
      addWrong: (entry) => {
        data = { ...data, wrong: addWrong(data.wrong, entry) };
        persist();
      },
      removeWrong: (entry) => {
        data = { ...data, wrong: removeWrong(data.wrong, entry) };
        persist();
      },
    };
  };

  return {
    STORAGE_KEY,
    MAX_WRONG,
    parseData,
    applyResult,
    addWrong,
    removeWrong,
    isValidWrongEntry,
    createStore,
  };
}));
