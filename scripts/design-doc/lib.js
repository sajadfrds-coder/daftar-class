// lib.js — کمکی‌های RTL فارسی + پالت GO-1 + جلد R4 برای سند طراحی
const {
  Paragraph, TextRun, Table, TableRow, TableCell, ImageRun,
  AlignmentType, HeadingLevel, WidthType, BorderStyle, ShadingType,
  TableLayoutType,
} = require("docx");
const fs = require("fs");

// ---------- پالت GO-1 (Graphite Orange) ----------
const PAL = {
  bg: "1A2330",
  primary: "1A2330", // رنگ تیترهای متن (روی زمینهٔ سفید)
  body: "26313F",
  secondary: "5A6674",
  accent: "D4875A",
  cover: { titleColor: "FFFFFF", subtitleColor: "B0B8C0", metaColor: "90989F", footerColor: "687078" },
  table: { headerBg: "D4875A", headerText: "FFFFFF", accentLine: "D4875A", innerLine: "E3D5CB", surface: "F8F0EB" },
};

const FONT = "Vazirmatn";

const FA_DIGITS = ["۰", "۱", "۲", "۳", "۴", "۵", "۶", "۷", "۸", "۹"];
function faNum(x) {
  return String(x).replace(/[0-9]/g, (d) => FA_DIGITS[+d]);
}

// ---------- سازنده‌های متن ----------
function run(text, opts = {}) {
  return new TextRun(Object.assign({ text, rightToLeft: true, font: FONT }, opts));
}
function latin(text, opts = {}) {
  return new TextRun(Object.assign({ text, font: FONT }, opts));
}

function para(text, opts = {}) {
  const runs = Array.isArray(text) ? text : [run(text, { size: opts.size || 24, color: opts.color || PAL.body })];
  return new Paragraph({
    bidirectional: true,
    alignment: opts.align || AlignmentType.JUSTIFIED,
    spacing: { line: 312, after: opts.after != null ? opts.after : 120, before: opts.before || 0 },
    indent: opts.noIndent ? undefined : { firstLine: 340 },
    keepNext: opts.keepNext || false,
    children: runs,
  });
}

function bullet(text, opts = {}) {
  return new Paragraph({
    bidirectional: true,
    alignment: AlignmentType.JUSTIFIED,
    spacing: { line: 312, after: 80 },
    indent: { right: 240 },
    children: [run("•  ", { bold: true, color: PAL.accent, size: opts.size || 24 }), run(text, { size: opts.size || 24, color: PAL.body })],
  });
}

function h1(text, opts = {}) {
  return new Paragraph({
    heading: HeadingLevel.HEADING_1,
    bidirectional: true,
    alignment: AlignmentType.RIGHT,
    keepNext: true,
    pageBreakBefore: opts.pageBreakBefore !== false,
    spacing: { before: 360, after: 180, line: 400, lineRule: "atLeast" },
    children: [run(text, { bold: true, size: 32, color: PAL.primary })],
  });
}
function h2(text) {
  return new Paragraph({
    heading: HeadingLevel.HEADING_2,
    bidirectional: true,
    alignment: AlignmentType.RIGHT,
    keepNext: true,
    spacing: { before: 280, after: 130, line: 360, lineRule: "atLeast" },
    children: [run(text, { bold: true, size: 27, color: PAL.primary })],
  });
}
function h3(text) {
  return new Paragraph({
    heading: HeadingLevel.HEADING_3,
    bidirectional: true,
    alignment: AlignmentType.RIGHT,
    keepNext: true,
    spacing: { before: 220, after: 100, line: 330, lineRule: "atLeast" },
    children: [run(text, { bold: true, size: 24, color: PAL.secondary })],
  });
}

// ---------- جدول ----------
// headers: آرایهٔ رشته‌ها؛ rows: آرایه‌ای از آرایه‌ها؛ هر سلول: رشته (فارسی) یا {text, latin, bold, color}
// widths: درصد ستون‌ها (به ترتیب منطقی؛ ستون اول در سمت راست نمایش می‌یابد)
function tbl(headers, rows, widths, opts = {}) {
  const size = opts.size || 20;
  const cellMargins = { top: 70, bottom: 70, left: 110, right: 110 };
  const mkPara = (cell, isHeader) => {
    const o = typeof cell === "object" && cell !== null ? cell : { text: String(cell) };
    const r = o.latin
      ? latin(o.text, { size: o.size || size, bold: isHeader || o.bold, color: isHeader ? PAL.table.headerText : o.color || PAL.body })
      : run(o.text, { size: o.size || size, bold: isHeader || o.bold, color: isHeader ? PAL.table.headerText : o.color || PAL.body });
    return new Paragraph({
      bidirectional: true,
      alignment: o.latin ? AlignmentType.LEFT : AlignmentType.RIGHT,
      spacing: { line: 276, before: 20, after: 20 },
      children: [r],
    });
  };
  const headerRow = new TableRow({
    tableHeader: true,
    cantSplit: true,
    children: headers.map((text, i) =>
      new TableCell({
        width: { size: widths[i], type: WidthType.PERCENTAGE },
        shading: { type: ShadingType.CLEAR, fill: PAL.table.headerBg },
        margins: cellMargins,
        children: [mkPara(text, true)],
      })
    ),
  });
  const dataRows = rows.map(
    (row, ri) =>
      new TableRow({
        cantSplit: true,
        children: row.map((cell, i) =>
          new TableCell({
            width: { size: widths[i], type: WidthType.PERCENTAGE },
            margins: cellMargins,
            shading:
              opts.zebra && ri % 2 === 1
                ? { type: ShadingType.CLEAR, fill: PAL.table.surface }
                : undefined,
            children: [mkPara(cell, false)],
          })
        ),
      })
  );
  return new Table({
    visuallyRightToLeft: true,
    width: { size: 100, type: WidthType.PERCENTAGE },
    layout: TableLayoutType.FIXED,
    borders: {
      top: { style: BorderStyle.SINGLE, size: 6, color: PAL.table.accentLine },
      bottom: { style: BorderStyle.SINGLE, size: 6, color: PAL.table.accentLine },
      left: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
      right: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
      insideHorizontal: { style: BorderStyle.SINGLE, size: 2, color: PAL.table.innerLine },
      insideVertical: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
    },
    rows: [headerRow, ...dataRows],
  });
}

// عنوان جدول (زیرنویس بالای جدول) — keepNext تا با جدول بماند
function tableCaption(text) {
  return new Paragraph({
    bidirectional: true,
    alignment: AlignmentType.RIGHT,
    keepNext: true,
    spacing: { before: 160, after: 80, line: 300 },
    children: [run(text, { bold: true, size: 21, color: PAL.secondary })],
  });
}

// ---------- تصویر ----------
function pngSize(buf) {
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}
function figure(pngPath, captionText, displayWidthPx) {
  const buf = fs.readFileSync(pngPath);
  const { w, h } = pngSize(buf);
  const dw = displayWidthPx;
  const dh = Math.round((dw * h) / w);
  return [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      keepNext: true,
      spacing: { before: 160, after: 60 },
      children: [new ImageRun({ data: buf, transformation: { width: dw, height: dh }, type: "png" })],
    }),
    new Paragraph({
      bidirectional: true,
      alignment: AlignmentType.CENTER,
      spacing: { after: 200, line: 300 },
      children: [run(captionText, { italics: true, size: 20, color: PAL.secondary })],
    }),
  ];
}

// ---------- برآورد عرض متن فارسی و شکست عنوان ----------
function estimateFaWidth(text, pt) {
  let w = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0);
    if (ch === " ") w += pt * 6;
    else if (c >= 0x0600 && c <= 0x06ff) w += pt * 12;
    else w += pt * 11;
  }
  return w;
}
function wrapByWidth(text, maxW, pt) {
  const words = text.split(" ");
  const lines = [];
  let cur = "";
  for (const word of words) {
    const t = cur ? cur + " " + word : word;
    if (estimateFaWidth(t, pt) <= maxW) cur = t;
    else {
      if (cur) lines.push(cur);
      cur = word;
    }
  }
  if (cur) lines.push(cur);
  if (lines.length > 1 && lines[lines.length - 1].length <= 3) {
    const last = lines.pop();
    lines[lines.length - 1] += " " + last;
  }
  return lines;
}
function calcTitleLayoutFa(title, maxWidthTwips, preferredPt = 40, minPt = 24) {
  let pt = preferredPt;
  let lines = wrapByWidth(title, maxWidthTwips, pt);
  while (pt > minPt && lines.length > 3) {
    pt -= 2;
    lines = wrapByWidth(title, maxWidthTwips, pt);
  }
  return { titlePt: pt, titleLines: lines };
}

// ---------- جلد R4 (نسخهٔ RTL) — مطابق دستور design-system ----------
const NB = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
const noBorders = { top: NB, bottom: NB, left: NB, right: NB };
const allNoBorders = { top: NB, bottom: NB, left: NB, right: NB, insideHorizontal: NB, insideVertical: NB };

function tinyPara() {
  return new Paragraph({ spacing: { before: 0, after: 0, line: 40, lineRule: "exact" }, children: [] });
}

function buildCoverR4RTL(config) {
  const P = config.palette;
  const padR = 1200, padL = 800; // آینه‌شده برای RTL
  const availableWidth = 11906 - padR - padL;

  const { titlePt, titleLines } = calcTitleLayoutFa(config.title, availableWidth, 40, 26);
  const titleSize = titlePt * 2;

  const titleBlockHeight = titleLines.length * (titlePt * 23 + 200);
  const englishLabelH = config.englishLabel ? 9 * 23 + 500 : 0;
  const subtitleH = config.subtitle ? 12 * 23 + 200 : 0;
  const upperContentH = englishLabelH + titleBlockHeight + subtitleH;
  const UPPER_MIN = 7500;
  const UPPER_H = Math.max(UPPER_MIN, upperContentH + 1500 + 800);
  const DIVIDER_H = 60;

  const contentEstimate = englishLabelH + titleLines.length * (titlePt * 23 + 200) + subtitleH;
  const spacerIntrinsic = 280;
  const topSpacing = Math.max(UPPER_H - contentEstimate - spacerIntrinsic - 800, 400);

  const faPara = (children, spacing, indent) =>
    new Paragraph(Object.assign({ bidirectional: true, alignment: AlignmentType.RIGHT, spacing, children }, indent ? { indent } : {}));

  const upperBlock = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    layout: TableLayoutType.FIXED,
    borders: allNoBorders,
    rows: [
      new TableRow({
        height: { value: UPPER_H, rule: "exact" },
        children: [
          new TableCell({
            shading: { type: ShadingType.CLEAR, fill: P.bg },
            borders: noBorders,
            verticalAlign: "top",
            margins: { left: padL, right: padR },
            children: [
              new Paragraph({ spacing: { before: topSpacing }, children: [] }),
              config.englishLabel
                ? new Paragraph({
                    bidirectional: true,
                    alignment: AlignmentType.RIGHT,
                    spacing: { after: 500 },
                    children: [
                      latin(config.englishLabel.split("").join(" "), {
                        size: 18,
                        color: P.accent,
                        characterSpacing: 60,
                      }),
                    ],
                  })
                : null,
              ...titleLines.map((line, i) =>
                faPara(
                  [run(line, { size: titleSize, bold: true, color: P.cover.titleColor })],
                  { after: i < titleLines.length - 1 ? 100 : 200, line: Math.ceil(titlePt * 23), lineRule: "atLeast" }
                )
              ),
              config.subtitle
                ? faPara(
                    [run(config.subtitle, { size: 24, color: P.cover.subtitleColor })],
                    { after: 100, line: 400, lineRule: "atLeast" }
                  )
                : null,
            ].filter(Boolean),
          }),
        ],
      }),
    ],
  });

  const divider = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    layout: TableLayoutType.FIXED,
    borders: allNoBorders,
    rows: [
      new TableRow({
        height: { value: DIVIDER_H, rule: "exact" },
        children: [new TableCell({ borders: noBorders, shading: { type: ShadingType.CLEAR, fill: P.accent }, children: [tinyPara()] })],
      }),
    ],
  });

  const lowerContent = [
    new Paragraph({ spacing: { before: 800 }, children: [] }),
    ...(config.metaLines || []).map((line) =>
      faPara([run(line, { size: 26, color: "3A4552" })], { after: 110 }, { right: padR, left: padL })
    ),
    new Paragraph({ spacing: { before: 2000 }, children: [] }),
    new Paragraph({
      bidirectional: true,
      alignment: AlignmentType.RIGHT,
      indent: { right: padR, left: padL },
      children: [
        run(config.footerRight || "", { size: 22, color: "909090" }),
        latin("          ", { size: 22, color: "909090" }),
        run(config.footerLeft || "", { size: 22, color: "909090" }),
      ],
    }),
  ];

  return [
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      layout: TableLayoutType.FIXED,
      borders: allNoBorders,
      rows: [
        new TableRow({
          height: { value: 16838, rule: "exact" },
          children: [
            new TableCell({
              shading: { type: ShadingType.CLEAR, fill: "FFFFFF" },
              borders: noBorders,
              verticalAlign: "top",
              children: [upperBlock, divider, ...lowerContent],
            }),
          ],
        }),
      ],
    }),
  ];
}

module.exports = {
  PAL, FONT, faNum, run, latin, para, bullet, h1, h2, h3,
  tbl, tableCaption, figure, buildCoverR4RTL,
};
