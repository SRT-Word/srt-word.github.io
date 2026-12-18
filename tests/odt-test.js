/* Тест чтения OpenDocument (.odt).
   Запуск: node odt-test.js [путь_к_файлу.odt]
   Нужны: npm i linkedom */
const fs = require('fs');
const assert = require('assert');
const odt = require('../js/odt.js');
const api = require('../js/app.js');
const { DOMParser } = require('linkedom');

function load(p) {
  const b = fs.readFileSync(p);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
}

async function run() {
  /* --- 1. Фикстура: таблица Script, зачёркивание, правки, переносы --- */
  const ex = await odt.extractHtml(load(__dirname + '/fixtures/script.odt'),
    { stripStrike: true }, DOMParser);

  assert(ex.hadStrike, 'зачёркнутый текст распознан');
  assert(ex.hadDel, 'удаление из режима рецензирования распознано');

  const txt = api.extractDocxText(ex.html, { stripStrike: true }, DOMParser);

  // только колонка Script
  assert(txt.includes('Plain start.'), 'текст сценария извлечён');
  assert(!txt.includes('Heading outside'), 'текст вне таблицы отброшен');
  assert(!txt.includes('Intro') && !txt.includes('clip.mp4') && !txt.includes('Section'),
    'прочие колонки отброшены');
  assert(!txt.includes('QUIZONLY'), 'таблица с вопросами отброшена');

  // вырезки
  assert(!txt.includes('STRUCKOUT'), 'зачёркнутый текст убран');
  assert(!txt.includes('INHERITEDSTRIKE'), 'зачёркивание через родительский стиль убрано');
  assert(!txt.includes('DELETEDTRACKED'), 'удаление из рецензирования убрано');
  assert(txt.includes('INSERTEDTRACKED'), 'вставка из рецензирования принята');

  // вырезка не склеивает соседние слова
  assert(/Plain start\.\s+plain end\./.test(txt),
    'после вырезки слова не склеились: ' + JSON.stringify(txt.split('\n')[0]));

  // перенос строки внутри абзаца (Shift+Enter) не склеивает предложения
  assert(!txt.includes('break.After'), 'перенос строки не склеил предложения');
  assert(/Before break\.\s/.test(txt) && txt.includes('After break.'), 'обе части переноса на месте');

  // маркированные списки
  assert(txt.includes('\u2022 First bullet.'), 'первый пункт списка с маркером');
  assert(txt.includes('\u2022 Second bullet.'), 'второй пункт списка с маркером');

  // объединённая ячейка не сбила нумерацию колонок
  assert(txt.includes('Second row text.'), 'вторая строка таблицы прочитана');
  assert(!txt.includes('Body'), 'колонка Section второй строки отброшена');

  // при выключенной опции зачёркнутое остаётся, удаление рецензирования — нет
  const ex2 = await odt.extractHtml(load(__dirname + '/fixtures/script.odt'),
    { stripStrike: false }, DOMParser);
  const txt2 = api.extractDocxText(ex2.html, { stripStrike: false }, DOMParser);
  assert(txt2.includes('STRUCKOUT'), 'при выключенной опции зачёркнутое остаётся');
  assert(!txt2.includes('DELETEDTRACKED'), 'удаление рецензирования убирается всегда');

  console.log('ODT FIXTURE OK');

  /* --- 2. Повреждённый файл даёт понятный код ошибки --- */
  await assert.rejects(
    () => odt.extractHtml(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer, {}, DOMParser),
    (e) => /^E_[A-Z_]+$/.test(e.code || ''),
    'на мусорном файле возвращается код ошибки, а не исключение парсера');
  console.log('ODT ERROR HANDLING OK');

  /* --- 3. Реальный файл (если передан путь) --- */
  const path = process.argv[2];
  if (!path) { console.log('ODT TESTS OK (фикстура)'); return; }

  const real = await odt.extractHtml(load(path), { stripStrike: true }, DOMParser);
  const script = api.extractDocxText(real.html, { stripStrike: true }, DOMParser);
  const words = script.split(/\s+/).filter(Boolean).length;
  console.log('колонка найдена:', api.lastExtract().found,
    '| строк:', api.lastExtract().rows, '| слов:', words);
  assert(words > 100, 'сценарий не пустой');
  assert(!/^PK/.test(script), 'не сырой ZIP (кракозябры)');
  assert(!/\uFFFD/.test(script), 'нет повреждённых символов');
  assert(!/Course Title|Learning Type|Publication Date/i.test(script),
    'служебная таблица не попала в сценарий');
  console.log('ODT TESTS OK (реальный файл)');
}

run().catch(e => { console.error('FAIL:', e.message); process.exit(1); });
