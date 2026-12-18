/* ============================================================
 * Чтение OpenDocument Text (.odt / .ott / .fodt) в браузере.
 * .odt — это ZIP с content.xml внутри; распаковка идёт штатным
 * DecompressionStream, без внешних библиотек. Результат —
 * псевдо-HTML того же вида, что даёт mammoth для .docx, чтобы
 * дальше работала общая логика (колонка Script, списки,
 * переносы строк, зачёркнутый текст).
 * ============================================================ */
(function () {
  'use strict';

  function errCode(code) {
    var e = new Error(code);
    e.code = code;
    return e;
  }

  /* ---------------- Распаковка ZIP ---------------- */

  var EOCD_SIG = 0x06054b50, CD_SIG = 0x02014b50, LFH_SIG = 0x04034b50;

  function findEocd(dv, len) {
    var max = Math.min(len, 66000);
    for (var i = len - 22; i >= len - max && i >= 0; i--) {
      if (dv.getUint32(i, true) === EOCD_SIG) return i;
    }
    return -1;
  }

  // Имена файлов в ZIP — UTF-8
  function decodeName(bytes) {
    if (typeof TextDecoder !== 'undefined') {
      return new TextDecoder('utf-8').decode(bytes);
    }
    var s = '';
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return s;
  }

  // Карта записей архива: имя -> {method, start, compressed}
  function zipIndex(buf) {
    var u8 = new Uint8Array(buf);
    var dv = new DataView(buf);
    var eocd = findEocd(dv, u8.length);
    if (eocd < 0) throw errCode('E_NOT_ZIP');

    var count = dv.getUint16(eocd + 10, true);
    var cdOff = dv.getUint32(eocd + 16, true);
    var entries = {};
    var p = cdOff;

    for (var i = 0; i < count && p + 46 <= u8.length; i++) {
      if (dv.getUint32(p, true) !== CD_SIG) break;
      var method = dv.getUint16(p + 10, true);
      var csize = dv.getUint32(p + 20, true);
      var fnLen = dv.getUint16(p + 28, true);
      var exLen = dv.getUint16(p + 30, true);
      var cmLen = dv.getUint16(p + 32, true);
      var lho = dv.getUint32(p + 42, true);
      var name = decodeName(u8.subarray(p + 46, p + 46 + fnLen));
      entries[name] = { method: method, csize: csize, lho: lho };
      p += 46 + fnLen + exLen + cmLen;
    }

    return {
      u8: u8, dv: dv, entries: entries,
      // Данные файла: локальный заголовок хранит свои длины имени и «extra»
      raw: function (name) {
        var e = entries[name];
        if (!e) return null;
        var o = e.lho;
        if (dv.getUint32(o, true) !== LFH_SIG) return null;
        var fn = dv.getUint16(o + 26, true), ex = dv.getUint16(o + 28, true);
        var start = o + 30 + fn + ex;
        return { method: e.method, bytes: u8.subarray(start, start + e.csize) };
      }
    };
  }

  function inflateRaw(bytes) {
    if (typeof DecompressionStream === 'undefined') {
      return Promise.reject(errCode('E_NO_INFLATE'));
    }
    var ds = new DecompressionStream('deflate-raw');
    var w = ds.writable.getWriter();
    w.write(bytes);
    w.close();
    return new Response(ds.readable).arrayBuffer().then(function (ab) {
      return new TextDecoder('utf-8').decode(new Uint8Array(ab));
    });
  }

  function readMember(zip, name) {
    var r = zip.raw(name);
    if (!r) return Promise.resolve(null);
    if (r.method === 0) {                       // без сжатия
      return Promise.resolve(new TextDecoder('utf-8').decode(r.bytes));
    }
    if (r.method !== 8) return Promise.reject(errCode('E_ZIP_METHOD'));
    return inflateRaw(r.bytes);
  }

  // Достаём content.xml и styles.xml (стили могут задавать зачёркивание)
  function readOdt(buf) {
    var head = new Uint8Array(buf, 0, Math.min(5, buf.byteLength));
    var txt = String.fromCharCode.apply(null, head);
    if (txt.indexOf('<?xml') === 0) {           // плоский .fodt — уже XML
      return Promise.resolve({
        content: new TextDecoder('utf-8').decode(new Uint8Array(buf)),
        styles: null
      });
    }
    var zip = zipIndex(buf);
    if (!zip.entries['content.xml']) throw errCode('E_NOT_ODT');
    return readMember(zip, 'content.xml').then(function (content) {
      if (!content) throw errCode('E_NOT_ODT');
      return readMember(zip, 'styles.xml').catch(function () { return null; })
        .then(function (styles) {
          return { content: content, styles: styles };
        });
    });
  }

  /* ---------------- Разбор XML ---------------- */

  function parseXml(text, P) {
    var Impl = P || (typeof DOMParser !== 'undefined' ? DOMParser : null);
    if (!Impl) throw errCode('E_NO_PARSER');
    var doc = new Impl().parseFromString(text, 'text/xml');
    if (!doc || (doc.getElementsByTagName('parsererror') || []).length) {
      throw errCode('E_BAD_XML');
    }
    return doc;
  }

  function attr(el, name) {
    return (el.getAttribute && el.getAttribute(name)) || '';
  }

  function kids(el) {
    var out = [], n = el.firstChild;
    while (n) { out.push(n); n = n.nextSibling; }
    return out;
  }

  // Имена стилей, рисующих зачёркнутый текст (с наследованием от родителя)
  function strikeStyles(docs) {
    var struck = {}, parents = {};
    docs.forEach(function (doc) {
      if (!doc) return;
      var list = doc.getElementsByTagName('style:style');
      for (var i = 0; i < list.length; i++) {
        var st = list[i];
        var name = attr(st, 'style:name');
        if (!name) continue;
        var par = attr(st, 'style:parent-style-name');
        if (par) parents[name] = par;
        var props = st.getElementsByTagName('style:text-properties');
        for (var k = 0; k < props.length; k++) {
          var v = attr(props[k], 'style:text-line-through-style') ||
                  attr(props[k], 'fo:text-line-through-style');
          if (v && v !== 'none') { struck[name] = true; break; }
        }
      }
    });
    // наследование: стиль-потомок зачёркнутого тоже зачёркнут
    for (var pass = 0; pass < 6; pass++) {
      var changed = false;
      Object.keys(parents).forEach(function (n) {
        if (!struck[n] && struck[parents[n]]) { struck[n] = true; changed = true; }
      });
      if (!changed) break;
    }
    return struck;
  }

  /* ---------------- Сборка HTML ---------------- */

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  // Элементы, содержимое которых в текст не идёт:
  // правки рецензирования (удалённое хранится отдельно от текста),
  // примечания, сноски, оглавления и врезки.
  var SKIP = {
    'text:tracked-changes': 1, 'office:annotation': 1, 'office:annotation-end': 1,
    'text:note': 1, 'office:forms': 1, 'text:sequence-decls': 1,
    'text:index-title-template': 1, 'text:table-of-content-source': 1,
    'draw:frame': 1, 'office:binary-data': 1, 'style:style': 1
  };

  function toHtml(contentXml, stylesXml, opts, P) {
    opts = opts || {};
    var dropStrike = opts.stripStrike !== false;
    var doc = parseXml(contentXml, P);
    var sdoc = null;
    if (stylesXml) { try { sdoc = parseXml(stylesXml, P); } catch (e) { sdoc = null; } }

    var struck = strikeStyles([doc, sdoc]);
    var stats = { hadStrike: false, hadDel: false };

    // есть ли непринятые удаления из режима рецензирования
    var tc = doc.getElementsByTagName('text:deletion');
    if (tc && tc.length) stats.hadDel = true;

    var out = [];

    function walk(node, inStrike) {
      if (node.nodeType === 3) {                       // текст
        var t = node.nodeValue;
        if (t) out.push(esc(t));
        return;
      }
      if (node.nodeType !== 1) return;
      var tag = node.nodeName;
      if (SKIP[tag]) return;

      switch (tag) {
        case 'table:table': wrap(node, 'table', inStrike); return;
        case 'table:table-row': wrap(node, 'tr', inStrike); return;
        case 'table:table-cell':
        case 'table:covered-table-cell': {
          // объединённые ячейки тоже выводим — иначе собьётся нумерация колонок
          var rep = parseInt(attr(node, 'table:number-columns-repeated') || '1', 10);
          if (!(rep >= 1)) rep = 1;
          rep = Math.min(rep, 64);
          for (var r = 0; r < rep; r++) wrap(node, 'td', inStrike);
          return;
        }
        case 'text:list': wrap(node, 'ul', inStrike); return;
        case 'text:list-item':
        case 'text:list-header': wrap(node, 'li', inStrike); return;
        case 'text:p':
        case 'text:h': {
          var ps = attr(node, 'text:style-name');
          var ins = inStrike || !!struck[ps];
          if (ins && !inStrike) stats.hadStrike = true;
          wrap(node, 'p', ins, ins && dropStrike ? 's' : null);
          return;
        }
        case 'text:span': {
          var ss = attr(node, 'text:style-name');
          if (struck[ss]) {
            stats.hadStrike = true;
            if (dropStrike) out.push('<s>');
            kids(node).forEach(function (c) { walk(c, true); });
            if (dropStrike) out.push('</s>');
            return;
          }
          kids(node).forEach(function (c) { walk(c, inStrike); });
          return;
        }
        case 'text:line-break': out.push('<br>'); return;   // Shift+Enter
        case 'text:tab': out.push(' '); return;
        case 'text:s': {
          var c = parseInt(attr(node, 'text:c') || '1', 10);
          out.push(new Array(Math.min(Math.max(c, 1), 100) + 1).join(' '));
          return;
        }
        default:
          kids(node).forEach(function (ch) { walk(ch, inStrike); });
      }
    }

    function wrap(node, tag, inStrike, inner) {
      out.push('<' + tag + '>');
      if (inner) out.push('<' + inner + '>');
      kids(node).forEach(function (c) { walk(c, inStrike); });
      if (inner) out.push('</' + inner + '>');
      out.push('</' + tag + '>');
    }

    var bodies = doc.getElementsByTagName('office:text');
    if (!bodies || !bodies.length) bodies = doc.getElementsByTagName('office:body');
    if (!bodies || !bodies.length) throw errCode('E_NO_TEXT');
    for (var i = 0; i < bodies.length; i++) {
      kids(bodies[i]).forEach(function (c) { walk(c, false); });
    }

    return { html: out.join(''), hadStrike: stats.hadStrike, hadDel: stats.hadDel };
  }

  // Полный путь: файл -> HTML.
  // Всё заворачиваем в промис, чтобы ошибки разбора приходили в .catch,
  // а не вылетали синхронно мимо обработчика.
  function extractHtml(buf, opts, P) {
    return Promise.resolve()
      .then(function () { return readOdt(buf); })
      .then(function (parts) {
        return toHtml(parts.content, parts.styles, opts, P);
      });
  }

  var api = {
    readOdt: readOdt, toHtml: toHtml, extractHtml: extractHtml, zipIndex: zipIndex
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.OdtDoc = api;
})();
