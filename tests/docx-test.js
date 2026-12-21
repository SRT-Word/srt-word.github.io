const api = require('../js/app.js');
const mammoth = require('mammoth');
const { DOMParser } = require('linkedom');
const assert = require('assert');

async function run() {
  // 1. Синтетический docx с tracked changes и таблицей Script
  let r = await mammoth.convertToHtml({ path: __dirname + '/fixtures/tracked.docx' });
  let text = api.extractDocxText(r.value, { stripStrike: true }, DOMParser);
  console.log('--- SYNTHETIC ---\n' + text + '\n---');
  assert(!text.includes('DELETED-TRACKED'), 'tracked-удаление отброшено');
  assert(!text.includes('CELL-DELETED'), 'tracked-удаление в ячейке отброшено');
  assert(text.includes('CELL-INSERTED'), 'tracked-вставка в ячейке принята');
  assert(text.includes('Script cell one.') && text.includes('Script cell two.'), 'ячейки Script взяты');
  assert(!text.includes('Intro') && !text.includes('asset1.mp4') && !text.includes('Section'), 'другие колонки отброшены');
  assert(!text.includes('Normal start'), 'текст вне таблицы не взят, т.к. есть колонка Script');

  // 1b. Перенос строки внутри абзаца (Shift+Enter) и зачёркнутое внутри строки
  r = await mammoth.convertToHtml({ path: __dirname + '/fixtures/linebreak.docx' });
  text = api.extractDocxText(r.value, { stripStrike: true }, DOMParser);
  console.log('--- LINEBREAK ---\n' + text + '\n---');
  assert(!text.includes('score.It'), 'Shift+Enter не склеил score. и It');
  assert(text.includes('providing optimal response'), 'зачёркнутое заменено пробелом');
  assert(!text.includes('providingoptimal'), 'нет склейки после вырезки');
  assert(!text.includes('Why CXI') && !text.includes('Section'), 'только колонка Script');

  // 2. (опционально) Реальный мастер-док: node docx-test.js path/to/master.docx
  if (!process.argv[2]) { console.log('DOCX EXTRACT TESTS OK (синтетика)'); return; }
  r = await mammoth.convertToHtml({ path: process.argv[2] });
  text = api.extractDocxText(r.value, { stripStrike: true }, DOMParser);
  console.log('--- первые 8 строк сценария ---');
  console.log(text.split('\n').slice(0, 8).join('\n'));
  const lines = text.split('\n').filter(Boolean);
  console.log('--- строк:', lines.length, '| слов:',
    text.split(/\s+/).filter(Boolean).length, '---');

  // Проверки структурные: не привязаны к содержимому конкретного документа
  assert(lines.length > 5, 'сценарий состоит из нескольких абзацев');
  assert(text.split(/\s+/).filter(Boolean).length > 100, 'сценарий не пустой');
  assert(!/\uFFFD/.test(text), 'нет повреждённых символов');
  // колонка Script найдена, прочие колонки и служебные таблицы отброшены
  assert(api.lastExtract().found, 'колонка Script определена');
  assert(api.lastExtract().rows > 1, 'из колонки взято больше одной строки');
  // в сценарий не попали однословные ячейки соседних колонок
  const tiny = lines.filter(l => l.split(/\s+/).length === 1 && !/^\u2022/.test(l));
  assert(tiny.length <= 1, 'колонки с короткими подписями отброшены: ' + JSON.stringify(tiny));

  console.log('DOCX EXTRACT TESTS OK');
}
run().catch(e => { console.error('FAIL:', e.message); process.exit(1); });
