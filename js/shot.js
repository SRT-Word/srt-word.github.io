/* ============================================================
 * Снимок (PNG) готового SRT с пометками правок.
 * Показывает файл блок за блоком — с тайм-кодами и нумерацией,
 * как он получился, — и прямо в тексте отмечает, какие правки
 * применены, а какие выключены.
 * Разметка (layout) отделена от рисования, чтобы её можно было
 * проверить тестами без браузера.
 * ============================================================ */
(function () {
  'use strict';

  var COLORS = {
    text: '#1f2430',
    muted: '#6b7280',
    line: '#e3e6ee',
    page: '#ffffff',
    panel: '#fcfcfe',
    accent: '#5b5fe9',
    delBg: '#ffe3e3', delFg: '#b31212',
    insBg: '#dcf5e0', insFg: '#0c7a33',
    offMark: '#d9a441', offFg: '#9aa0ad'
  };

  var MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Courier New", monospace';
  var SANS = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif';

  /* ---------------- Что рисуем: блоки с токенами ---------------- */

  // Повторяет раскладку из buildCorrected, чтобы снимок совпадал
  // с тем, что реально попадёт в файл.
  function buildBlocks(state, opts) {
    opts = opts || {};
    var srt = state.srt, aw = srt.words, bTok = state.b;
    var ops = state.ops, groups = state.groups;
    var per = srt.blocks.map(function () { return []; });

    var nextOrig = new Array(ops.length + 1);
    nextOrig[ops.length] = -1;
    for (var q = ops.length - 1; q >= 0; q--) {
      nextOrig[q] = (ops[q].t !== 'ins') ? aw[ops[q].ai].blockIdx : nextOrig[q + 1];
    }

    var lastAi = -1, i = 0;
    while (i < ops.length) {
      var op = ops[i];
      if (op.t === 'eq') {
        per[aw[op.ai].blockIdx].push({ text: aw[op.ai].text, kind: 'eq', on: true });
        lastAi = op.ai;
        i++;
        continue;
      }
      var g = groups[op.g], dels = [], inss = [], j = i;
      while (j < ops.length && ops[j].t !== 'eq' && ops[j].g === op.g) {
        if (ops[j].t === 'del') dels.push(ops[j].ai); else inss.push(ops[j].bi);
        j++;
      }
      var prevBlock = lastAi >= 0 ? aw[lastAi].blockIdx : (aw.length ? aw[0].blockIdx : 0);

      // удаляемые слова показываем на их родных местах
      dels.forEach(function (ai) {
        per[aw[ai].blockIdx].push({ text: aw[ai].text, kind: 'del', on: g.applied });
      });

      if (dels.length) {
        var amap = state.alignInsToDel(
          dels.map(function (ai2) { return aw[ai2].text; }),
          inss.map(function (bi2) { return bTok[bi2]; })
        );
        inss.forEach(function (bi2, idx) {
          var d = amap[idx];
          if (!(d >= 0 && d < dels.length)) d = 0;
          per[aw[dels[d]].blockIdx].push({
            text: state.normOutToken(bTok[bi2]), kind: 'ins', on: g.applied
          });
        });
      } else if (inss.length) {
        var blk = prevBlock, nb = nextOrig[j];
        if (nb >= 0 && nb !== prevBlock &&
            state.normOutToken(bTok[inss[0]]) === '\u2022') blk = nb;
        inss.forEach(function (bi2) {
          per[blk].push({ text: state.normOutToken(bTok[bi2]), kind: 'ins', on: g.applied });
        });
      }

      if (dels.length) lastAi = dels[dels.length - 1];
      i = j;
    }

    // нумерация как в готовом файле: пустые блоки выпадают
    var out = [], n = 0;
    srt.blocks.forEach(function (b, bi) {
      var toks = per[bi];
      var kept = toks.filter(function (t2) {
        return t2.kind === 'eq' || (t2.kind === 'del' && !t2.on) || (t2.kind === 'ins' && t2.on);
      });
      var empty = kept.length === 0;
      if (empty && opts.removeEmpty) {
        out.push({ num: null, time: b.time, tokens: toks, removed: true });
        return;
      }
      n++;
      out.push({ num: n, time: b.time, tokens: toks, removed: false });
    });
    return out;
  }

  /* ---------------- Разметка и рисование ---------------- */

  var W = 1180, PAD = 30, LINE_H = 26, GAP = 12;

  function tokenStyle(tok) {
    if (tok.kind === 'eq') return { fg: COLORS.text };
    if (tok.kind === 'del') {
      return tok.on
        ? { bg: COLORS.delBg, fg: COLORS.delFg, strike: true }
        : { fg: COLORS.text, underline: COLORS.offMark };
    }
    return tok.on
      ? { bg: COLORS.insBg, fg: COLORS.insFg }
      : { fg: COLORS.offFg, strike: true, dim: true };
  }

  // Один проход: при dry=true только считает высоту, ничего не рисует.
  function pass(ctx, blocks, labels, dry) {
    var y = PAD, maxX = W - PAD;

    function fill(color) { if (!dry) ctx.fillStyle = color; }
    function text(s, x, yy) { if (!dry) ctx.fillText(s, x, yy); }

    // Заголовок
    if (!dry) ctx.font = '600 19px ' + SANS;
    fill(COLORS.text);
    text(labels.title, PAD, y + 15);
    y += 30;

    // Строка статистики
    if (!dry) ctx.font = '13px ' + SANS;
    fill(COLORS.muted);
    text(labels.stats, PAD, y + 11);
    y += 20;
    if (labels.applied) {
      fill(COLORS.accent);
      if (!dry) ctx.font = '600 13px ' + SANS;
      text(labels.applied, PAD, y + 11);
      y += 20;
    }

    // Легенда
    y += 6;
    if (!dry) ctx.font = '12px ' + SANS;
    var lx = PAD;
    labels.legend.forEach(function (item) {
      if (!dry) {
        if (item.bg) {
          ctx.fillStyle = item.bg;
          roundRect(ctx, lx, y, 13, 13, 3);
          ctx.fill();
        } else {
          ctx.strokeStyle = COLORS.offMark;
          ctx.lineWidth = 1.5;
          ctx.setLineDash([3, 2]);
          roundRect(ctx, lx + 0.5, y + 0.5, 12, 12, 3);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
      lx += 18;
      fill(COLORS.muted);
      text(item.label, lx, y + 11);
      lx += (dry ? item.label.length * 6.2 : ctx.measureText(item.label).width) + 22;
    });
    y += 26;

    // Разделитель
    if (!dry) {
      ctx.strokeStyle = COLORS.line;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(PAD, y + 0.5);
      ctx.lineTo(maxX, y + 0.5);
      ctx.stroke();
    }
    y += 16;

    // Блоки
    blocks.forEach(function (b) {
      // шапка блока: номер + тайм-код
      if (!dry) ctx.font = '12px ' + MONO;
      var head = (b.removed ? labels.removedMark : '#' + b.num) + '   ' + b.time;
      fill(b.removed ? COLORS.delFg : COLORS.muted);
      text(head, PAD, y + 10);
      y += 20;

      // токены с переносом по словам
      if (!dry) ctx.font = '14px ' + MONO;
      var x = PAD, spaceW = dry ? 8.4 : ctx.measureText(' ').width;
      b.tokens.forEach(function (tok) {
        var w = dry ? tok.text.length * 8.4 : ctx.measureText(tok.text).width;
        if (x > PAD && x + w > maxX) { x = PAD; y += LINE_H; }
        var st = tokenStyle(tok);
        if (!dry) {
          if (st.bg) {
            ctx.fillStyle = st.bg;
            roundRect(ctx, x - 3, y - 2, w + 6, 21, 4);
            ctx.fill();
          }
          ctx.globalAlpha = st.dim ? 0.75 : 1;
          ctx.fillStyle = st.fg;
          ctx.fillText(tok.text, x, y + 14);
          if (st.strike) {
            ctx.strokeStyle = st.fg;
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.moveTo(x - 1, y + 9.5);
            ctx.lineTo(x + w + 1, y + 9.5);
            ctx.stroke();
          }
          if (st.underline) {
            ctx.strokeStyle = st.underline;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(x - 1, y + 19);
            ctx.lineTo(x + w + 1, y + 19);
            ctx.stroke();
          }
          ctx.globalAlpha = 1;
        }
        x += w + spaceW;
      });
      y += LINE_H + GAP;
    });

    y += 4;
    if (!dry) ctx.font = '11px ' + SANS;
    fill(COLORS.muted);
    text(labels.footer, PAD, y + 9);
    y += 16 + PAD;

    return Math.ceil(y);
  }

  function roundRect(ctx, x, y, w, h, r) {
    if (ctx.roundRect) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); return; }
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function render(blocks, labels) {
    var canvas = document.createElement('canvas');
    var ctx = canvas.getContext('2d');
    var h = pass(ctx, blocks, labels, true);

    // крупные полотна браузер не создаёт — при нужде снижаем плотность
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    while ((h * dpr > 15000 || W * dpr > 15000) && dpr > 1) dpr -= 0.25;

    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = COLORS.page;
    ctx.fillRect(0, 0, W, h);
    pass(ctx, blocks, labels, false);
    return canvas;
  }

  var api = { buildBlocks: buildBlocks, render: render, pass: pass, COLORS: COLORS, WIDTH: W };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.ShotRender = api;
})();
