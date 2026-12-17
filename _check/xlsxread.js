// 轻量 xlsx 解析：解压后的 OOXML 目录 -> 指定 sheet 的二维数组
const fs = require('fs');
const path = require('path');

function colToNum(ref) {
  const m = /^([A-Z]+)/.exec(ref);
  let n = 0;
  for (const ch of m[1]) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1; // 0-based
}

function loadSharedStrings(dir) {
  const p = path.join(dir, 'xl', 'sharedStrings.xml');
  if (!fs.existsSync(p)) return [];
  const xml = fs.readFileSync(p, 'utf8');
  const out = [];
  const re = /<si>([\s\S]*?)<\/si>/g;
  let m;
  while ((m = re.exec(xml))) {
    const inner = m[1];
    let text = '';
    const tre = /<t[^>]*>([\s\S]*?)<\/t>/g;
    let t;
    while ((t = tre.exec(inner))) text += t[1];
    out.push(decode(text));
  }
  return out;
}

function decode(s) {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&#(\d+);/g, (a, d) => String.fromCodePoint(+d))
    .replace(/&amp;/g, '&');
}

function loadSheet(dir, sheetFile, shared) {
  const xml = fs.readFileSync(
    path.join(dir, 'xl', sheetFile.startsWith('worksheets/') ? sheetFile : path.join('worksheets', sheetFile)),
    'utf8');
  const rows = [];
  const rowRe = /<row[^>]*r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g;
  let rm;
  while ((rm = rowRe.exec(xml))) {
    const rIdx = parseInt(rm[1], 10) - 1;
    const cells = [];
    const cellRe = /<c([^>]*)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm;
    while ((cm = cellRe.exec(rm[2]))) {
      const attrs = cm[1] || '';
      const body = cm[2] || '';
      const refM = /r="([A-Z]+\d+)"/.exec(attrs);
      const tM = /t="([^"]+)"/.exec(attrs);
      const vM = /<v>([\s\S]*?)<\/v>/.exec(body);
      const isM = /<is>([\s\S]*?)<\/is>/.exec(body);
      const t = tM ? tM[1] : 'n';
      let val = null;
      if (t === 's') {
        if (vM) val = shared[parseInt(vM[1], 10)];
      } else if (t === 'inlineStr') {
        if (isM) {
          let text = '';
          const tre = /<t[^>]*>([\s\S]*?)<\/t>/g; let tt;
          while ((tt = tre.exec(isM[1]))) text += tt[1];
          val = decode(text);
        }
      } else if (t === 'str') {
        if (vM) val = decode(vM[1]);
      } else {
        if (vM) val = vM[1] === '' ? null : Number(vM[1]);
      }
      if (val === null || val === undefined) continue;
      const c = refM ? colToNum(refM[1]) : cells.length;
      cells[c] = val;
    }
    for (let i = 0; i < cells.length; i++) if (cells[i] === undefined) cells[i] = null;
    rows[rIdx] = cells;
  }
  for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
  return rows;
}

function sheetMap(dir) {
  const wbXml = fs.readFileSync(path.join(dir, 'xl', 'workbook.xml'), 'utf8');
  const relXml = fs.readFileSync(path.join(dir, 'xl', '_rels', 'workbook.xml.rels'), 'utf8');
  const rels = {};
  const relRe = /<Relationship([^>]*)\/>/g; let m;
  while ((m = relRe.exec(relXml))) {
    const id = /Id="([^"]+)"/.exec(m[1]);
    const tgt = /Target="([^"]+)"/.exec(m[1]);
    if (id && tgt) rels[id[1]] = tgt[1].replace(/^\/?xl\//, '').replace(/^\//, '');
  }
  const map = {};
  const shRe = /<sheet([^>]*)\/>/g;
  while ((m = shRe.exec(wbXml))) {
    const name = /name="([^"]*)"/.exec(m[1]);
    const rid = /r:id="([^"]+)"/.exec(m[1]);
    if (name && rid && rels[rid[1]]) map[name[1]] = rels[rid[1]];
  }
  return map;
}

module.exports = { loadSheet, loadSharedStrings, sheetMap, colToNum };

if (require.main === module) {
  const dir = process.argv[2];
  const want = process.argv[3];
  const shared = loadSharedStrings(dir);
  const map = sheetMap(dir);
  if (!want) { console.log(Object.keys(map).map((k, i) => i + ': ' + k + ' -> ' + map[k]).join('\n')); process.exit(0); }
  const file = map[want];
  if (!file) { console.error('sheet not found:', want, Object.keys(map)); process.exit(1); }
  const rows = loadSheet(dir, file, shared);
  console.log('sheet:', want, 'file:', file, 'rows:', rows.length);
  const lim = parseInt(process.argv[4] || '30', 10);
  rows.slice(0, lim).forEach((r, i) => {
    console.log(i + 1, JSON.stringify(r.map(v => (v instanceof Date ? v.toISOString().slice(0, 10) : v))).slice(0, 900));
  });
}
