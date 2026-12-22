// Kleiner PDF-Erzeuger ohne Abhängigkeiten: A4, Helvetica (Standardschrift, WinAnsi),
// Tabellen mit Zeilenumbruch und automatischem Seitenwechsel.
import { SECTIONS, HEAD_FIELDS, NOTICE, FOOTER, formatDate } from "./fields.js";

// Zeichenbreiten (1/1000 em) für Zeichen 32–255 in Windows-1252
const W_REG = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584,761,556,556,222,556,333,1000,556,556,333,1000,667,333,1000,556,611,556,556,222,222,333,333,350,556,1000,333,1000,500,333,944,556,500,667,278,333,556,556,556,556,260,556,333,737,370,556,584,333,737,333,400,584,333,333,333,556,537,278,333,333,365,556,834,834,834,611,667,667,667,667,667,667,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,500,556,556,556,556,278,278,278,278,556,556,556,556,556,556,556,584,611,556,556,556,556,500,556,500];
const W_BOLD = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584,761,556,611,278,556,500,1000,556,556,333,1000,667,333,1000,611,611,611,611,278,278,500,500,350,556,1000,333,1000,556,333,944,611,500,667,278,333,556,556,556,556,280,556,333,737,370,556,584,333,737,333,400,584,333,333,333,611,556,278,333,333,365,556,834,834,834,611,722,722,722,722,722,722,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,556,556,556,556,556,278,278,278,278,611,611,611,611,611,611,611,584,611,611,611,611,611,556,611,556];

const CP1252 = {
  0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88,
  0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93,
  0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b,
  0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f,
};

// Text → Zeichen 0–255 (Windows-1252); Unbekanntes wird zu "?"
function enc(s) {
  let out = "";
  for (const ch of String(s).replace(/\t/g, " ")) {
    const c = ch.codePointAt(0);
    if (c >= 32 && c < 127) out += ch;
    else if (c >= 0xa0 && c <= 0xff) out += String.fromCharCode(c);
    else if (CP1252[c]) out += String.fromCharCode(CP1252[c]);
    else out += "?";
  }
  return out;
}

function width(encoded, size, bold) {
  const w = bold ? W_BOLD : W_REG;
  let sum = 0;
  for (let i = 0; i < encoded.length; i++) sum += w[encoded.charCodeAt(i) - 32] ?? 556;
  return (sum * size) / 1000;
}

// Zeilenumbruch nach Breite; sehr lange Wörter werden hart getrennt
function wrap(text, maxW, size, bold) {
  const lines = [];
  for (const para of String(text ?? "").split(/\r?\n/)) {
    let line = "";
    for (let word of enc(para).split(" ")) {
      while (width(word, size, bold) > maxW) {
        let i = word.length;
        while (i > 1 && width(word.slice(0, i), size, bold) > maxW) i--;
        if (line) { lines.push(line); line = ""; }
        lines.push(word.slice(0, i));
        word = word.slice(i);
      }
      const t = line ? line + " " + word : word;
      if (width(t, size, bold) <= maxW) line = t;
      else { lines.push(line); line = word; }
    }
    lines.push(line);
  }
  return lines;
}

const esc = (s) => s.replace(/[\\()]/g, (c) => "\\" + c).replace(/[\x80-\xff]/g, (c) => "\\" + c.charCodeAt(0).toString(8).padStart(3, "0"));
const n = (v) => (Math.round(v * 100) / 100).toString();

const PW = 595.28, PH = 841.89, M = 40, CW = PW - 2 * M, BOTTOM = 50;
const GRAY = "0.76 0.79 0.82";

export function buildPdf(data, { title = "Datenaufnahme des Standorts" } = {}) {
  const pages = [];
  let ops = [];
  let y = 0;

  const text = (x, yy, s, size, bold = false, rgb = "0 0 0") =>
    ops.push(`BT ${rgb} rg /${bold ? "F2" : "F1"} ${n(size)} Tf ${n(x)} ${n(yy)} Td (${esc(s)}) Tj ET`);
  const rect = (x, yy, w, h, fill) => ops.push(`${fill} rg ${n(x)} ${n(yy)} ${n(w)} ${n(h)} re f`);
  const strokeRect = (x, yy, w, h) => ops.push(`${GRAY} RG 0.5 w ${n(x)} ${n(yy)} ${n(w)} ${n(h)} re S`);
  const vline = (x, y1, y2) => ops.push(`${GRAY} RG 0.5 w ${n(x)} ${n(y1)} m ${n(x)} ${n(y2)} l S`);

  const newPage = () => {
    if (ops.length) pages.push(ops);
    ops = [];
    y = PH - M;
  };
  newPage();

  // Kopf
  text(M, y - 18, enc(title), 18, true);
  y -= 34;
  const meta = HEAD_FIELDS.map(([id, l]) => `${l}: ${(id === "datum" ? formatDate(data[id]) : data[id]) || "–"}`).join("     ");
  for (const line of wrap(meta, CW, 9.5, false)) { text(M, y, line, 9.5); y -= 13; }
  y -= 8;

  const SIZE = 9, LH = 11.5, PAD = 4;

  function table(head, colW, rows) {
    const xs = colW.reduce((a, w) => [...a, a[a.length - 1] + w], [M]);
    const drawHead = (cont) => {
      const cells = head.map((t, i) => wrap(i === 0 && cont ? t + " (Forts.)" : t, colW[i] - 2 * PAD, SIZE, true));
      const h = Math.max(...cells.map((c) => c.length)) * LH + 2 * PAD;
      rect(M, y - h, CW, h, "0.04 0.05 0.05");
      cells.forEach((lines, i) => lines.forEach((ln, k) => text(xs[i] + PAD, y - PAD - SIZE + 1 - k * LH, ln, SIZE, true, "1 1 1")));
      y -= h;
    };
    if (y - (LH + 2 * PAD) * 2 < BOTTOM) newPage();
    drawHead(false);
    for (const row of rows) {
      const cells = row.map((c, i) => wrap(c, colW[i] - 2 * PAD, SIZE, false));
      const h = Math.max(...cells.map((c) => c.length)) * LH + 2 * PAD;
      if (y - h < BOTTOM) { newPage(); drawHead(true); }
      strokeRect(M, y - h, CW, h);
      for (let i = 1; i < xs.length - 1; i++) vline(xs[i], y, y - h);
      cells.forEach((lines, i) => lines.forEach((ln, k) => text(xs[i] + PAD, y - PAD - SIZE + 1 - k * LH, ln, SIZE)));
      y -= h;
    }
    y -= 10;
  }

  for (const s of SECTIONS) {
    table([s.title, "Angabe"], [CW * 0.42, CW * 0.58], s.fields.map(([id, l]) => [l, data[id] || ""]));
  }
  if (data.anm) table(["Sonstige Anmerkungen"], [CW], [[data.anm]]);

  const notice = wrap(NOTICE, CW, 9.5, true);
  if (y - notice.length * 13 < BOTTOM) newPage();
  notice.forEach((ln) => { text(M, y - 4, ln, 9.5, true); y -= 13; });
  pages.push(ops);

  // Fußzeile mit Seitenzahlen
  const total = pages.length;
  pages.forEach((p, i) => {
    p.push(`BT 0.35 0.35 0.35 rg /F1 8 Tf ${n(M)} 24 Td (${esc(enc(FOOTER))}) Tj ET`);
    const s = enc(`Seite ${i + 1}/${total}`);
    p.push(`BT 0.35 0.35 0.35 rg /F1 8 Tf ${n(PW - M - width(s, 8, false))} 24 Td (${esc(s)}) Tj ET`);
  });

  return assemble(pages);
}

function assemble(pages) {
  const objs = []; // Index 0 = Objekt 1
  const add = (s) => { objs.push(s); return objs.length; };
  const catalog = add(null);
  const pagesId = add(null);
  const f1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const f2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const kids = [];
  for (const p of pages) {
    const content = p.join("\n");
    const c = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${c} 0 R >>`));
  }
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objs[pagesId - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;

  let out = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const offsets = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(out, (c) => c.charCodeAt(0));
}
