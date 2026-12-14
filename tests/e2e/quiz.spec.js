// @ts-check
const { test, expect } = require('@playwright/test');

const OPS = {
  '+': (a, b) => a + b,
  '−': (a, b) => a - b,
  '×': (a, b) => a * b,
  '÷': (a, b) => a / b,
};

/** 画面の式（例: "3 + 5 ="）から、アプリとは別に答えを計算する */
async function readQuestion(page) {
  const text = (await page.locator('#question-text').textContent()) || '';
  const m = text.replace(/\s+/g, ' ').trim().match(/^(\d+) ([+−×÷]) (\d+) =$/);
  expect(m, `式が読めない: ${text}`).not.toBeNull();
  const [, a, op, b] = /** @type {RegExpMatchArray} */ (m);
  return { a: Number(a), op, b: Number(b), answer: OPS[op](Number(a), Number(b)), text };
}

async function choose(page, { unit, mode, input, dan }) {
  await page.locator(`#unit-grid [data-unit="${unit}"]`).click();
  await page.locator(`#mode-grid [data-mode="${mode}"]`).click();
  if (dan !== undefined) await page.locator(`#dan-grid [data-dan="${dan}"]`).click();
  await page.locator(`#input-grid [data-input="${input}"]`).click();
  await page.locator('#btn-start').click();
  await expect(page.locator('#screen-quiz')).toHaveClass(/is-active/);
}

/** 4 択で答える。correct=false なら、まちがいの選択肢を押す */
async function answerByChoice(page, correct = true) {
  const q = await readQuestion(page);
  const buttons = page.locator('#choices .choice-btn');
  await expect(buttons).toHaveCount(4);
  const values = (await buttons.allTextContents()).map(Number);
  expect(values).toContain(q.answer);
  const target = correct ? q.answer : values.find((v) => v !== q.answer);
  await buttons.nth(values.indexOf(/** @type {number} */ (target))).click();
  return q;
}

/** 次の問題に変わるのを待つ（同じ式が続くこともあるので、進み具合で見る） */
async function waitNext(page, nextIndex, total) {
  await expect(page.locator('#hud-progress-value')).toHaveText(total ? `${nextIndex}/${total}` : String(nextIndex));
}

test.beforeEach(async ({ page }) => {
  // 外のサイトにはつながない（Google Fonts は空の CSS を返し、フォントのファイルは止める）
  await page.route('https://fonts.googleapis.com/**', (route) =>
    route.fulfill({ contentType: 'text/css', body: '' }),
  );
  await page.route('https://fonts.gstatic.com/**', (route) => route.abort());
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
});

test('10問タイムアタックを 4 択でぜんぶ正解すると、リザルトとベスト更新が出る', async ({ page }) => {
  await choose(page, { unit: 'add', mode: 'ta', input: 'choice' });
  await expect(page.locator('#hud-timer')).toBeVisible();
  for (let i = 1; i <= 10; i++) {
    await waitNext(page, i, 10);
    await answerByChoice(page, true);
    await expect(page.locator('#feedback')).toContainText('せいかい！');
  }
  await expect(page.locator('#screen-result')).toHaveClass(/is-active/);
  await expect(page.locator('#result-stats')).toContainText('10/10');
  await expect(page.locator('#result-best')).toContainText('ベストこうしん！');
  await expect(page.locator('#result-best')).toContainText('ベストタイム');
  await expect(page.locator('#result-best')).toContainText('さいこうれんぞく： 10かい');

  // 再読み込みしても記録が残る
  await page.reload();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('mtk:v1') || 'null'));
  expect(saved).not.toBeNull();
  expect(JSON.stringify(saved)).toContain('add');
});

test('まちがえると正解が出て、まちがえた問題に入り、ふくしゅうで正解すると消える', async ({ page }) => {
  await choose(page, { unit: 'mul', mode: 'ta', input: 'choice' });
  const wrong = await answerByChoice(page, false);
  await expect(page.locator('#feedback')).toContainText(`ざんねん… こたえは ${wrong.answer}`);
  await expect(page.locator('#choices .choice-btn.is-reveal')).toHaveText(String(wrong.answer));
  await waitNext(page, 2, 10);
  await page.locator('#btn-quit').click();
  await expect(page.locator('#screen-result')).toHaveClass(/is-active/);
  await page.locator('#btn-home').click();

  await expect(page.locator('#unit-review')).toBeEnabled();
  await expect(page.locator('#review-count')).toHaveText('1もん');

  await choose(page, { unit: 'review', mode: 'endless', input: 'choice' });
  const q = await readQuestion(page);
  expect(q.text).toBe(wrong.text);
  await answerByChoice(page, true);
  await waitNext(page, 2);
  await page.locator('#btn-quit').click();
  await page.locator('#btn-home').click();
  await expect(page.locator('#unit-review')).toBeDisabled();
  await expect(page.locator('#review-count')).toHaveText('まだ ないよ');
});

test('じかにいれる: 2 桁までしか入らず、けすで 1 文字消える。正解・不正解が判定される', async ({ page }) => {
  await choose(page, { unit: 'add', mode: 'ta', input: 'keypad' });
  await expect(page.locator('#keypad')).toBeVisible();
  await expect(page.locator('#choices')).toBeHidden();
  const key = (k) => page.locator(`#keypad-grid [data-key="${k}"]`);

  await expect(page.locator('#keypad-value')).toHaveText('?');
  await key('1').click();
  await key('2').click();
  await key('3').click();
  await expect(page.locator('#keypad-value')).toHaveText('12');
  await page.locator('#key-clear').click();
  await expect(page.locator('#keypad-value')).toHaveText('1');
  await page.locator('#key-clear').click();
  await expect(page.locator('#keypad-value')).toHaveText('?');

  // 正解を入れる
  let q = await readQuestion(page);
  for (const d of String(q.answer)) await key(d).click();
  await page.locator('#key-submit').click();
  await expect(page.locator('#feedback')).toContainText('せいかい！');
  await waitNext(page, 2, 10);

  // まちがいを入れる（答え + 1）
  q = await readQuestion(page);
  for (const d of String(q.answer + 1)) await key(d).click();
  await page.locator('#key-submit').click();
  await expect(page.locator('#feedback')).toContainText(`ざんねん… こたえは ${q.answer}`);
});

test('エンドレスは、まちがえたところで終わる', async ({ page }) => {
  await choose(page, { unit: 'sub', mode: 'endless', input: 'choice' });
  await expect(page.locator('#hud-timer')).toBeHidden();
  await answerByChoice(page, true);
  await waitNext(page, 2);
  await answerByChoice(page, true);
  await waitNext(page, 3);
  await answerByChoice(page, false);
  await expect(page.locator('#screen-result')).toHaveClass(/is-active/);
  await expect(page.locator('#result-stats')).toContainText('2');
});

test('じゅんばんの ÷1 は 1÷1 から 9÷1 まで順に出て、まちがいも保存される', async ({ page }) => {
  await choose(page, { unit: 'div', mode: 'seq', input: 'choice', dan: 1 });
  for (let a = 1; a <= 9; a++) {
    await waitNext(page, a, 9);
    const q = await readQuestion(page);
    expect(q.text).toBe(`${a} ÷ 1 =`);
    // 最初の問題だけわざとまちがえる
    await answerByChoice(page, a !== 1);
  }
  await expect(page.locator('#screen-result')).toHaveClass(/is-active/);
  await expect(page.locator('#result-stats')).toContainText('8/9');
  await page.locator('#btn-home').click();
  await expect(page.locator('#review-count')).toHaveText('1もん');
});

test('こわれた保存データがあっても起動して遊べる', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('mtk:v1', '{こわれた'));
  await page.reload();
  await expect(page.locator('#screen-home')).toHaveClass(/is-active/);
  await choose(page, { unit: 'add', mode: 'endless', input: 'choice' });
  await answerByChoice(page, true);
  await expect(page.locator('#feedback')).toContainText('せいかい！');
});
