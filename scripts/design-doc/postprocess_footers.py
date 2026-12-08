"""پس‌پردازش شمارهٔ صفحه: پچ instrText پابرگ‌ها (رومی برای فهرست، عربی برای بدنه)
و حذف pgNumType های خالی — مطابق مرجع toc.md مهارت docx."""
import re
import shutil
import sys
import zipfile

DOCX = "/home/z/my-project/download/سند-طراحی-نسخه-۲-دفتر-کلاس.docx"
TMP = DOCX + ".tmp"


def main():
    with zipfile.ZipFile(DOCX, "r") as z:
        names = z.namelist()
        files = {n: z.read(n) for n in names}

    doc = files["word/document.xml"].decode("utf-8")

    # ۱) حذف pgNumType خالی (برای سازگاری WPS)
    doc, n_removed = re.subn(r"<w:pgNumType/>", "", doc)

    # ۲) یافتن sectPr ها به ترتیب و استخراج footerReference
    sect_blocks = re.findall(r"<w:sectPr[^>]*>.*?</w:sectPr>", doc, flags=re.S)
    print(f"sections found: {len(sect_blocks)}, empty pgNumType removed: {n_removed}")

    rels = files["word/_rels/document.xml.rels"].decode("utf-8")
    rid_to_target = dict(re.findall(r'Id="([^"]+)"[^>]*Target="([^"]+)"', rels))

    # سکشن ۱: جلد (بدون پابرگ)، سکشن ۲: فهرست (رومی)، سکشن ۳: بدنه (عربی)
    section_fmt = ["none", "ROMAN", "arabic"]
    for i, block in enumerate(sect_blocks):
        fmt = section_fmt[i] if i < len(section_fmt) else "arabic"
        m = re.search(r'<w:footerReference[^>]*w:type="default"[^>]*r:id="([^"]+)"', block)
        if not m:
            m = re.search(r'<w:footerReference[^>]*r:id="([^"]+)"[^>]*w:type="default"', block)
        if not m:
            print(f"section {i+1}: no footer reference ({fmt})")
            continue
        target = rid_to_target.get(m.group(1))
        if not target:
            print(f"section {i+1}: footer rid {m.group(1)} not found in rels")
            continue
        fname = "word/" + target.lstrip("/")
        fxml = files[fname].decode("utf-8")
        patched, n = re.subn(
            r"(<w:instrText[^>]*>)\s*PAGE\s*(</w:instrText>)",
            rf"\1 PAGE \\* {fmt} \\* MERGEFORMAT \2",
            fxml,
        )
        files[fname] = patched.encode("utf-8")
        print(f"section {i+1}: {fname} patched with {fmt} ({n} field(s))")

    files["word/document.xml"] = doc.encode("utf-8")

    with zipfile.ZipFile(TMP, "w", zipfile.ZIP_DEFLATED) as z:
        for n, data in files.items():
            z.writestr(n, data)
    shutil.move(TMP, DOCX)
    print("DONE:", DOCX)


if __name__ == "__main__":
    sys.exit(main())
