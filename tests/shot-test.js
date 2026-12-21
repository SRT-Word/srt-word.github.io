/* Тест снимка готового SRT (js/shot.js).
   Запуск: node shot-test.js
   Разметка считается без браузера: в «сухом» проходе холст не нужен. */
const assert = require('assert');
const api = require('../js/app.js');
const shot = require('../js/shot.js');

const SRT = `1
00:00:01,000 --> 00:00:02,000
Hello world this is
a test of subtitles

2
00:00:02,000 --> 00:00:03,000
second block goes here fine

3
00:00:03,000 --> 00:00:03,500
drop this whole block it is
not present in the script at all
`;
const DOC = 'Hello world, this is a test of subtitles. Second block: goes right here fine';

function build(docText) {
  const srt = api.parseSRT(SRT);
  let d = api.fixPunctuationCollisions(api.normChars(api.normalizeDashes(docText)));
  const b = d.split(/\s+/).filter(Boolean);
  const a = srt.words.map(w => w.text);
  const ops = api.diffTokens(a, b, (x, y) => api.normToken(x) === api.normToken(y));
  const groups = api.groupOps(ops);
  return { srt, a, b, ops, groups };
}

const st = build(DOC);
const state = {
  srt: st.srt, b: st.b, ops: st.ops, groups: st.groups,
  alignInsToDel: api.alignInsToDel, normOutToken: api.normOutToken
};

/* ---------- 1. Блоки, токены и их состояние ---------- */
let blocks = shot.buildBlocks(state, { removeEmpty: true });
assert.strictEqual(blocks.length, 3, 'показаны все три блока, включая удалённый');
assert(blocks[0].time.includes('00:00:01,000'), 'тайм-код первого блока на месте');
assert(blocks.every(b => b.tokens.length > 0 || b.removed), 'у блоков есть токены');

const kinds = new Set(blocks.flatMap(b => b.tokens.map(t => t.kind)));
assert(kinds.has('eq') && kinds.has('del') && kinds.has('ins'),
  'есть неизменные слова, удаления и вставки');

// длинное удаление по умолчанию выключено -> блок 3 остаётся в файле
const dropped = st.groups.filter(g => g.inss === 0 && g.dels >= 8);
assert(dropped.length === 1 && dropped[0].applied === false, 'длинное удаление выключено');
assert(!blocks[2].removed, 'пока правка выключена, блок остаётся');
assert.deepStrictEqual(blocks.map(b => b.num), [1, 2, 3], 'нумерация сквозная');

/* ---------- 2. Снимок совпадает с готовым файлом ---------- */
function keptWords(bs) {
  return bs.filter(b => !b.removed).map(b => b.tokens.filter(
    t => t.kind === 'eq' || (t.kind === 'del' && !t.on) || (t.kind === 'ins' && t.on)
  ).map(t => t.text).join(' '));
}
function outWords(out) {
  return out.trim().split(/\n\s*\n/).map(b => b.split('\n').slice(2).join(' '));
}
let out = api.buildCorrected(st.srt, st.b, st.ops, st.groups, { removeEmpty: true });
assert.deepStrictEqual(keptWords(blocks), outWords(out),
  'текст на снимке совпадает с готовым SRT');

/* ---------- 3. Выключение правки отражается на снимке ---------- */
st.groups.forEach(g => { g.applied = false; });
blocks = shot.buildBlocks(state, { removeEmpty: true });
assert(blocks.every(b => b.tokens.every(t => t.kind === 'eq' || !t.on)),
  'все правки показаны выключенными');
out = api.buildCorrected(st.srt, st.b, st.ops, st.groups, { removeEmpty: true });
assert.deepStrictEqual(keptWords(blocks), outWords(out),
  'при снятых правках снимок тоже совпадает с файлом');

/* ---------- 4. Применение всех правок: блок 3 исчезает ---------- */
st.groups.forEach(g => { g.applied = true; });
blocks = shot.buildBlocks(state, { removeEmpty: true });
assert(blocks[2].removed, 'пустой блок помечен как удалённый');
assert.strictEqual(blocks[2].num, null, 'у удалённого блока нет номера');
assert.deepStrictEqual(blocks.filter(b => !b.removed).map(b => b.num), [1, 2],
  'нумерация пересчитана без удалённого блока');
out = api.buildCorrected(st.srt, st.b, st.ops, st.groups, { removeEmpty: true });
assert.deepStrictEqual(keptWords(blocks), outWords(out),
  'после применения правок снимок совпадает с файлом');

/* ---------- 5. Разметка: высота считается и растёт с содержимым ---------- */
const labels = {
  title: 'Готовый SRT — правки отмечены',
  stats: 'Правок: 5 • совпадение: 90%',
  applied: 'Применено правок: 5 / 5',
  removedMark: 'блок удалён',
  footer: 'file.srt',
  legend: [{ bg: '#ffe3e3', label: 'убирается' }, { bg: '#dcf5e0', label: 'добавляется' },
           { bg: null, label: 'выключена' }]
};
const h1 = shot.pass(null, blocks, labels, true);
assert(h1 > 200 && Number.isFinite(h1), 'высота посчитана: ' + h1);
const h2 = shot.pass(null, blocks.concat(blocks), labels, true);
assert(h2 > h1, 'больше блоков — выше картинка');
assert(shot.WIDTH >= 900, 'ширина снимка пригодна для чтения');

console.log('SHOT TESTS OK');
