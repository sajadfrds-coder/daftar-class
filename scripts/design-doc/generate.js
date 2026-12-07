// generate.js — مونتاژ نهایی سند طراحی نسخهٔ ۲ (جلد R4 + فهرست + بدنه)
const {
  Document, Packer, Paragraph, TextRun, Header, Footer, PageNumber,
  AlignmentType, SectionType, NumberFormat, TableOfContents, PageBreak,
} = require("docx");
const fs = require("fs");
const path = require("path");

const { PAL, FONT, para, run, buildCoverR4RTL } = require("./lib");
const { buildPart1 } = require("./gen-part1");
const { buildPart2 } = require("./gen-part2");

const OUT = "/home/z/my-project/download/سند-طراحی-نسخه-۲-دفتر-کلاس.docx";

const pgSize = { width: 11906, height: 16838 };
const pgMargin = { top: 1440, bottom: 1440, left: 1701, right: 1417 };

// ---------- جلد ----------
const coverChildren = buildCoverR4RTL({
  palette: PAL,
  title: "سند طراحی نسخهٔ ۲",
  subtitle: "دفتر کلاس — سامانهٔ دستیار هوشمند تدریس و یادگیری",
  englishLabel: "PRODUCT DESIGN DOCUMENT",
  metaLines: [
    "تهیه‌شده برای: استاد سجاد — مدرس خصوصی زبان اسپانیایی",
    "تهیه‌کننده: تیم توسعهٔ دفتر کلاس",
    "نسخهٔ سند: ۲٫۰ — پیش‌نویس برای تأیید کارفرما",
    "تاریخ: آذر ۱۴۰۵ (۱۴۰۵/۰۹/۱۶)",
  ],
  footerRight: "محصول: دفتر کلاس",
  footerLeft: "محرمانه — ویژهٔ کارفرما",
});

// ---------- فهرست مطالب ----------
const tocChildren = [
  new Paragraph({
    bidirectional: true,
    alignment: AlignmentType.CENTER,
    spacing: { before: 480, after: 360, line: 500, lineRule: "atLeast" },
    children: [run("فهرست مطالب", { bold: true, size: 32, color: PAL.primary })],
  }),
  new TableOfContents("Table of Contents", {
    hyperlink: true,
    headingStyleRange: "1-3",
  }),
  new Paragraph({
    bidirectional: true,
    alignment: AlignmentType.RIGHT,
    spacing: { before: 200, line: 300 },
    children: [
      run("یادآوری: این فهرست با کد فیلد ساخته شده است؛ پس از هر ویرایش، برای به‌روز شدن شمارهٔ صفحه‌ها روی فهرست راست‌کلیک کرده و گزینهٔ Update Field را انتخاب کنید.", {
        italics: true,
        size: 18,
        color: "888888",
      }),
    ],
  }),
];

// ---------- سربرگ و پابرگ ----------
function pageFooter() {
  return new Footer({
    children: [
      new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [new TextRun({ children: [PageNumber.CURRENT], size: 18, color: "808080", font: FONT })],
      }),
    ],
  });
}
const bodyHeader = new Header({
  children: [
    new Paragraph({
      bidirectional: true,
      alignment: AlignmentType.CENTER,
      spacing: { after: 60 },
      children: [run("سند طراحی نسخهٔ ۲ — دفتر کلاس", { size: 18, color: "888888" })],
    }),
  ],
});

// ---------- مونتاژ ----------
const bodyChildren = [...buildPart1(), ...buildPart2()];

const doc = new Document({
  creator: "تیم توسعهٔ دفتر کلاس",
  title: "سند طراحی نسخهٔ ۲ — دفتر کلاس",
  styles: {
    default: {
      document: {
        run: { font: FONT, size: 24, color: PAL.body },
        paragraph: { spacing: { line: 312 } },
      },
      heading1: {
        run: { font: FONT, size: 32, bold: true, color: PAL.primary },
        paragraph: { spacing: { before: 360, after: 180, line: 400 } },
      },
      heading2: {
        run: { font: FONT, size: 27, bold: true, color: PAL.primary },
        paragraph: { spacing: { before: 280, after: 130, line: 360 } },
      },
      heading3: {
        run: { font: FONT, size: 24, bold: true, color: PAL.secondary },
        paragraph: { spacing: { before: 220, after: 100, line: 330 } },
      },
    },
  },
  sections: [
    {
      // بخش ۱: جلد — بدون شماره صفحه و بدون حاشیه
      properties: {
        page: { size: pgSize, margin: { top: 0, bottom: 0, left: 0, right: 0 } },
      },
      children: coverChildren,
    },
    {
      // بخش ۲: فهرست مطالب — شمارهٔ رومی
      properties: {
        type: SectionType.NEXT_PAGE,
        page: {
          size: pgSize,
          margin: pgMargin,
          pageNumbers: { start: 1, formatType: NumberFormat.UPPER_ROMAN },
        },
      },
      footers: { default: pageFooter() },
      children: tocChildren,
    },
    {
      // بخش ۳: بدنه — شمارهٔ عربی از ۱
      properties: {
        type: SectionType.NEXT_PAGE,
        page: {
          size: pgSize,
          margin: pgMargin,
          pageNumbers: { start: 1, formatType: NumberFormat.DECIMAL },
        },
      },
      headers: { default: bodyHeader },
      footers: { default: pageFooter() },
      children: bodyChildren,
    },
  ],
});

Packer.toBuffer(doc).then((buf) => {
  fs.writeFileSync(OUT, buf);
  console.log("SAVED:", OUT, (buf.length / 1024).toFixed(0) + "KB");
});
