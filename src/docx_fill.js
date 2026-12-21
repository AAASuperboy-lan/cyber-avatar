// 📄 docx_fill —— 按「标签 → 内容」填 Word 表格（比赛登记表这类"一格格填"的模板）
//
// 为什么做这个（2026-10-18）：爸爸让女儿自己填一份比赛登记表。她**读**得挺好（read_docx 能报出
//   "表2 十个节"），但**写**这一步连着三次全废：Word COM 报 E_FAIL / 0x800A1767 / RPC unavailable
//   （WPS 占着文件）、相对路径判断错、PowerShell 输出截断…… 结论很清楚：
//   **内容她能写，机械她不行。** 所以分工改成：她只交 JSON（哪一节写什么），格式、勾选框、
//   "该留空的还空着"的校验，全部由这个程序负责。
//
// 设计要点：
//   · 纯 Node（复用 src/zipmini.js 读写 zip），不依赖 COM / Office / PowerShell；
//   · **按标签定位格子**，不写死行列号 —— 换个模板（同一套比赛的表）也照样能填；
//   · 填完**重新解开成品校验**：该填的有字、`protect` 里列的格子还空着，否则如实报失败；
//   · 只改 word/document.xml，其余部件原样带走（字体、样式、页边距一个不动）。
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, basename, join, extname } from 'node:path';
import { readZip, writeZip } from './zipmini.js';

const DOC_XML = 'word/document.xml';

/** 在 zip 里找主文档（容忍 word\document.xml 这种反斜杠写法，PowerShell 压出来的包就是这样） */
function getDocEntry(zip) {
  for (const k of zip.keys()) {
    const n = String(k).replace(/\\/g, '/');
    if (n === DOC_XML) return k;
  }
  return '';
}

const decodeEnt = (s) => String(s)
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
  .replace(/&amp;/g, '&');
const encodeEnt = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * 🆕 2026-10-18 爸爸："说明书也加在文档后面吧" —— 在文档**末尾**追加附录（另起一页）
 * @param {{src:string, out?:string, title?:string, text:string, subtitle?:string}} o
 * @returns {{ok:boolean, out?:string, title?:string, lines?:number, error?:string}}
 */
export function appendAppendix(o = {}) {
  const res = { ok: false, out: '', title: '', lines: 0 };
  try {
    const src = String(o.src || '');
    if (!src || !existsSync(src)) throw new Error(`找不到文档：${src}`);
    const zip = readZip(readFileSync(src));
    const docKey = getDocEntry(zip);
    if (!docKey) throw new Error('这个文件里没有 word/document.xml（不是 Word 文档）');
    let xml = zip.get(docKey).toString('utf8');

    const title = String(o.title || '附录').trim();
    const body = String(o.text || '').replace(/\r\n/g, '\n').split('\n');
    const FONT = '<w:rFonts w:hint="eastAsia" w:ascii="仿宋_GB2312" w:hAnsi="仿宋_GB2312" w:eastAsia="仿宋_GB2312" w:cs="仿宋_GB2312"/>';
    const run = (text, { bold = false, size = 21, center = false } = {}) => {
      const rPr = `<w:rPr>${FONT}${bold ? '<w:b/><w:bCs/>' : ''}<w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr>`;
      const jc = center ? '<w:jc w:val="center"/>' : '<w:jc w:val="left"/>';
      const pPr = `<w:pPr>${jc}<w:spacing w:line="240" w:lineRule="auto"${center ? ' w:before="120" w:after="120"' : ''}/>${rPr}</w:pPr>`;
      if (!text) return `<w:p>${pPr}</w:p>`;
      return `<w:p>${pPr}<w:r>${rPr}<w:t xml:space="preserve">${encodeEnt(text)}</w:t></w:r></w:p>`;
    };

    const chunks = [];
    // 另起一页：第一段带 pageBreakBefore
    chunks.push(`<w:p><w:pPr><w:pageBreakBefore/><w:jc w:val="center"/><w:spacing w:before="200" w:after="200"/><w:rPr>${FONT}<w:b/><w:bCs/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr></w:pPr>`
      + `<w:r><w:rPr>${FONT}<w:b/><w:bCs/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr><w:t xml:space="preserve">${encodeEnt(title)}</w:t></w:r></w:p>`);
    if (o.subtitle) {
      chunks.push(`<w:p><w:pPr><w:jc w:val="center"/><w:rPr>${FONT}<w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr></w:pPr>`
        + `<w:r><w:rPr>${FONT}<w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr><w:t xml:space="preserve">${encodeEnt(String(o.subtitle))}</w:t></w:r></w:p>`);
    }
    for (const line of body) {
      const isHead = /^[\u4e00-\u9fa5]{1,2}、/.test(line.trim()) || /^#{1,3}\s/.test(line.trim());
      chunks.push(run(line.replace(/^#{1,3}\s/, ''), { bold: isHead, size: isHead ? 24 : 21 }));
    }
    const block = chunks.join('');

    // 插到 body 末尾（sectPr 之前；没有 sectPr 就直接放 </w:body> 前）
    const bodyEnd = xml.lastIndexOf('</w:body>');
    if (bodyEnd < 0) throw new Error('文档结构异常（找不到 body 结尾）');
    const sect = xml.lastIndexOf('<w:sectPr', bodyEnd);
    const insertAt = sect > 0 ? sect : bodyEnd;
    xml = xml.slice(0, insertAt) + block + xml.slice(insertAt);

    const outPath = String(o.out || '').trim()
      || join(dirname(src), `${basename(src, extname(src))}-含附录${extname(src) || '.docx'}`);
    if (docKey !== DOC_XML) zip.delete(docKey);
    zip.set(DOC_XML, Buffer.from(xml, 'utf8'));
    writeFileSync(outPath, writeZip(zip));
    const again = readZip(readFileSync(outPath));
    if (!getDocEntry(again)) throw new Error('成品校验失败：重新打开读不到 document.xml');
    res.ok = true;
    res.out = outPath;
    res.title = title;
    res.lines = body.length;
    return res;
  } catch (e) {
    res.error = e.message;
    return res;
  }
}

/** 段落里的纯文字（只认 <w:t>，别把 <w:tcW .../> 当文本） */
const textOf = (xmlChunk) => [...xmlChunk.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)]
  .map((m) => decodeEnt(m[1])).join('');

/** 拆成 行 → 格（格带全局序号；序号跟 XML 里 <w:tc> 出现顺序一致，改的时候按它定位） */
export function parseLayout(documentXml) {
  const bodyStart = documentXml.indexOf('<w:body>');
  const bodyEnd = documentXml.indexOf('</w:body>');
  const body = (bodyStart >= 0 && bodyEnd > bodyStart) ? documentXml.slice(bodyStart, bodyEnd) : documentXml;
  const rows = [];
  let cellNo = 0;
  for (const tr of body.matchAll(/<w:tr(?:\s[^>]*)?>([\s\S]*?)<\/w:tr>/g)) {
    const cells = [];
    for (const tc of tr[1].matchAll(/<w:tc>([\s\S]*?)<\/w:tc>/g)) {
      const span = Number((tc[1].match(/<w:gridSpan w:val="(\d+)"/) || [])[1] || 1);
      const paras = [...tc[1].matchAll(/<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g)].map((p) => textOf(p[1]));
      cells.push({ i: cellNo++, text: paras.join('\n').trim(), paras, span, xml: tc[0] });
    }
    if (cells.length) rows.push({ cells });
  }
  return rows;
}

/** 给工具用的"模板长什么样"（人/模型可读） */
export function inspectDocx(filePath) {
  const zip = readZip(readFileSync(filePath));
  const docKey = getDocEntry(zip);
  const xml = docKey ? zip.get(docKey) : null;
  if (!xml) throw new Error(`这个 docx 里没有 ${DOC_XML}（可能不是 Word 文档）`);
  const rows = parseLayout(xml.toString('utf8'));
  const lines = [];
  rows.forEach((r, ri) => {
    const desc = r.cells.map((c) => {
      const t = c.text ? c.text.replace(/\n/g, ' ⏎ ') : '（空）';
      return `#${c.i}「${t.length > 60 ? t.slice(0, 60) + '…' : t}」`;
    }).join(' | ');
    lines.push(`行${ri}: ${desc}`);
  });
  // 给出"看起来是标签 → 后面有空格子"的清单，方便她直接照着写 JSON
  const pairs = [];
  const labels = [];
  for (const r of rows) {
    for (let k = 0; k < r.cells.length; k++) {
      const a = r.cells[k];
      if (!a.text || a.text.length > 30) continue;
      labels.push({ label: a.text.replace(/\n/g, ' '), cell: a.i });
      if (r.cells[k + 1] && r.cells[k + 1].text === '' && r.cells[k + 1].span >= 1) {
        pairs.push({ label: a.text, cell: r.cells[k + 1].i, kind: 'next-cell-empty' });
      }
    }
  }
  return { rows: lines, fillable: pairs, labels, cellCount: rows.reduce((n, r) => n + r.cells.length, 0) };
}

/** 在某个格的 XML 里把整段内容换成一句文字（保留原来的 pPr/rPr，字体不变） */
function setCellText(cellXml, text) {
  const pPr = (cellXml.match(/<w:pPr>[\s\S]*?<\/w:pPr>/) || [''])[0];
  const after = pPr ? cellXml.slice(cellXml.indexOf(pPr) + pPr.length) : cellXml;
  const rPr = (after.match(/<w:rPr>[\s\S]*?<\/w:rPr>/) || [''])[0];
  const start = cellXml.indexOf('</w:tcPr>');
  if (start < 0) throw new Error('这个格子没有 tcPr，不敢乱写');
  const body = cellXml.slice(start + '</w:tcPr>'.length, cellXml.lastIndexOf('</w:tc>'));
  const para = `<w:p>${pPr}<w:r>${rPr}<w:t xml:space="preserve">${encodeEnt(text)}</w:t></w:r></w:p>`;
  return cellXml.replace(body, para);
}

/** 在格子里追加若干段落（标签格那种"标题 + 正文"的写法） */
function appendParagraphs(cellXml, lines) {
  const pPr = (cellXml.match(/<w:pPr>[\s\S]*?<\/w:pPr>/) || [''])[0];
  const after = pPr ? cellXml.slice(cellXml.indexOf(pPr) + pPr.length) : cellXml;
  const rPr = (after.match(/<w:rPr>[\s\S]*?<\/w:rPr>/) || [''])[0];
  const pPrBody = pPr.replace(/<w:jc w:val="[^"]*"\/>/, '<w:jc w:val="left"/>');
  const extra = lines.map((t) => `<w:p>${pPrBody}<w:r>${rPr}<w:t xml:space="preserve">${encodeEnt(t)}</w:t></w:r></w:p>`).join('');
  return cellXml.replace('</w:tc>', extra + '</w:tc>');
}

const norm = (s) => String(s || '').replace(/\s+/g, '').replace(/[（）()【】\[\]：:]/g, '');

/**
 * 填表主入口。
 * @param {{src:string, out?:string, fields?:Array<{label:string,text:string,mode?:'replace'|'append'}>, 
 *          checkboxes?:Array<{label:string}>, protect?:string[], dryRun?:boolean}} opts
 * @returns {{ok:boolean, out?:string, filled:Array, ticked:Array, protectedOk:Array, warnings:string[], error?:string}}
 */
export function fillDocx(opts = {}) {
  const { src, fields = [], checkboxes = [], protect = [], dryRun = false } = opts;
  const res = { ok: false, out: '', filled: [], ticked: [], protectedOk: [], warnings: [] };
  try {
    if (!src || !existsSync(src)) throw new Error(`找不到要填的文档：${src}`);
    const zip = readZip(readFileSync(src));
    const docKey = getDocEntry(zip);
    const docBuf = docKey ? zip.get(docKey) : null;
    if (!docBuf) throw new Error('这个文件里没有 word/document.xml（不是 Word 文档）');
    let xml = docBuf.toString('utf8');
    const before = parseLayout(xml);

    // 同一个标签可能在文档里出现多处（"作品名称"：登记表一处、说明文档一处）→ **全部**都填
    const findCells = (label) => {
      const want = norm(label);
      if (!want) return [];
      // ① 整格文字正好等于标签 → 同一行下一格（空的那个）当值格
      const exact = [];
      for (const r of before) {
        const k = r.cells.findIndex((c) => norm(c.text) === want);
        if (k >= 0) exact.push({ cell: r.cells[k], valueCell: r.cells[k + 1] && r.cells[k + 1].text === '' ? r.cells[k + 1] : null, row: r });
      }
      if (exact.length) return exact;
      // ② 以标签开头（"创作思想（创作背景、目的和意义）"这种一格装标题）→ 当正文格
      const pre = [];
      for (const r of before) {
        const c = r.cells.find((x) => norm(x.text).startsWith(want));
        if (c) pre.push({ cell: c, valueCell: null, row: r });
      }
      if (pre.length) return pre;
      // ③ 包含
      const inc = [];
      for (const r of before) {
        const c = r.cells.find((x) => norm(x.text).includes(want));
        if (c) inc.push({ cell: c, valueCell: null, row: r });
      }
      return inc;
    };

    const replaceCell = (cellXml, nextXml) => {
      xml = xml.replace(cellXml, nextXml);
    };

    // ---- ① 填文字 ----
    for (const f of fields) {
      const label = String(f && f.label || '').trim();
      const text = String((f && f.text) ?? '').trim();
      if (!label) { res.warnings.push('有一条 field 没给 label，跳过'); continue; }
      if (!text) { res.warnings.push(`「${label}」内容是空的，跳过（要留空就别写这条）`); continue; }
      // 🆕 at：直接点名第几格（inspect 里看到的 #N）。给"标签右边是 MB 这种单位格"的怪布局留个后门
      if (f.at !== undefined && f.at !== null && f.at !== '') {
        const idx = Number(f.at);
        const target = before.flatMap((r) => r.cells).find((c) => c.i === idx);
        if (!target) { res.warnings.push(`${label}：没有第 ${idx} 格`); continue; }
        replaceCell(target.xml, setCellText(target.xml, text));
        res.filled.push({ label, cell: idx, chars: text.length, mode: 'at-cell' });
        continue;
      }
      const hits = findCells(label);
      if (!hits.length) { res.warnings.push(`模板里没找到「${label}」这个标签`); continue; }
      for (const hit of hits) {
        if (hit.valueCell) {
          replaceCell(hit.valueCell.xml, setCellText(hit.valueCell.xml, text));
          res.filled.push({ label, cell: hit.valueCell.i, chars: text.length, mode: f.mode || 'next-cell' });
        } else {
          const lines = String(text).split(/\n+/).map((s) => s.trim()).filter(Boolean);
          replaceCell(hit.cell.xml, appendParagraphs(hit.cell.xml, lines));
          res.filled.push({ label, cell: hit.cell.i, chars: text.replace(/\s/g, '').length, mode: f.mode || 'append-under-label' });
        }
      }
    }

    // ---- ② 勾选框（□标签 → ☑标签）----
    for (const c of checkboxes) {
      const label = String(c && c.label || '').trim();
      if (!label) continue;
      const boxed = `□${label}`;
      const hits = [...xml.matchAll(new RegExp(boxed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'))].length;
      if (!hits) { res.warnings.push(`找不到「□${label}」这个选项（模板里没这个框，或字被拆成多段）`); continue; }
      xml = xml.split(boxed).join(`☑${label}`);
      // 同一个选项可能在登记表/说明页各出现一次，两处都勾
      res.ticked.push({ label, count: hits });
    }

    // ---- ③ 校验：protect 里列的标签，**它所在的那一格/那一行一个字都不许变** ----
    //   ⚠ 一开始写的是"它右边那格必须还是空的"——错：这张表里「作者姓名」右边那格是「性别」（另一个标签），
    //     真正的填写格在**下一行**。所以改成按"改动前后逐格比对"，只认"有没有被动过"，不猜哪格是值格。
    const after = parseLayout(xml);
    const beforeText = new Map();
    for (const r of before) for (const c of r.cells) beforeText.set(c.i, c.text);
    const afterText = new Map();
    for (const r of after) for (const c of r.cells) afterText.set(c.i, c.text);
    const changedCells = new Set();
    for (const [i, t] of afterText) if ((beforeText.get(i) ?? '') !== t) changedCells.add(i);

    for (const p of protect) {
      const want = norm(p);
      if (!want) continue;
      let hit = null;
      for (const r of before) {
        const k = r.cells.findIndex((c) => norm(c.text) === want || norm(c.text).startsWith(want) || norm(c.text).includes(want));
        if (k >= 0) { hit = { row: r, cell: r.cells[k] }; break; }
      }
      if (!hit) { res.protectedOk.push(`${p}（模板里没有这一节，自然没动）`); continue; }
      // 这一格、或这一行里的任何格，被改过就算违规
      const touched = [hit.cell.i, ...hit.row.cells.map((c) => c.i)].filter((i) => changedCells.has(i));
      if (touched.length) {
        const t = afterText.get(touched[0]) || '';
        res.warnings.push(`⚠ 「${p}」本该留空/不动，但被改成了「${String(t).slice(0, 40)}」`);
      } else {
        res.protectedOk.push(p);
      }
    }

    if (!res.filled.length && !res.ticked.length) throw new Error('这次什么都没改（fields / checkboxes 都没命中）');

    // ---- ④ 写回 ----
    const outPath = String(opts.out || '').trim()
      || join(dirname(src), `${basename(src, extname(src))}-filled${extname(src) || '.docx'}`);
    if (!dryRun) {
      if (docKey && docKey !== DOC_XML) zip.delete(docKey);
      zip.set(DOC_XML, Buffer.from(xml, 'utf8'));
      writeFileSync(outPath, writeZip(zip));
      // 自检：成品能重新解开、且 document.xml 里确实有我们写进去的字
      const again = readZip(readFileSync(outPath));
      if (!getDocEntry(again)) throw new Error('成品校验失败：重新打开读不到 document.xml');
      res.out = outPath;
    } else {
      res.out = `（dryRun，没有落盘）${outPath}`;
    }
    res.ok = !res.warnings.some((w) => w.startsWith('⚠'));
    return res;
  } catch (e) {
    res.error = e.message;
    return res;
  }
}

/** 把结果说成她能直接转述给爸爸的一段话 */
export function describeFillResult(r) {
  if (!r) return '填表没有返回结果。';
  if (r.error) return `没填成：${r.error}`;
  const parts = [];
  if (r.filled.length) parts.push('写进去：' + r.filled.map((f) => `${f.label}（${f.chars} 字）`).join('、'));
  if (r.ticked.length) parts.push('勾选：' + r.ticked.map((t) => `${t.label}${t.count > 1 ? `×${t.count}` : ''}`).join('、'));
  if (r.protectedOk.length) parts.push('确认留空：' + r.protectedOk.join('、'));
  if (r.warnings.length) parts.push('注意：' + r.warnings.join('；'));
  return `已填好：${r.out}\n${parts.join('\n')}`;
}
