"""رفع تکرار مدخل اول فهرست مطالب: حذف هایپرلینک اضافی داخل پاراگراف فیلد TOC."""
import re
import shutil
import zipfile

DOCX = "/home/z/my-project/download/سند-طراحی-نسخه-۲-دفتر-کلاس.docx"
TMP = DOCX + ".tmp"


def main():
    with zipfile.ZipFile(DOCX, "r") as z:
        files = {n: z.read(n) for n in z.namelist()}

    doc = files["word/document.xml"].decode("utf-8")

    # پاراگراف فیلد TOC: شامل instrText با TOC است
    paras = re.findall(r"<w:p\b.*?</w:p>", doc, flags=re.S)
    fixed = 0
    for p in paras:
        if "TOC \\h" in p or ("instrText" in p and ">TOC" in p):
            # حذف هایپرلینک‌های داخل همین پاراگراف (بعد از separate)
            inner = re.findall(r"<w:hyperlink\b.*?</w:hyperlink>", p, flags=re.S)
            if inner:
                new_p = p
                for h in inner:
                    new_p = new_p.replace(h, "")
                doc = doc.replace(p, new_p)
                fixed += len(inner)
                print(f"removed {len(inner)} stray hyperlink(s) from TOC field paragraph")
            break

    # بررسی سلامت فیلد: باید begin/separate بیرونی و یک end بیرونی وجود داشته باشد
    begins = len(re.findall(r'fldCharType="begin"', doc))
    seps = len(re.findall(r'fldCharType="separate"', doc))
    ends = len(re.findall(r'fldCharType="end"', doc))
    print(f"fldChar counts: begin={begins} separate={seps} end={ends}")
    if begins != ends:
        print("WARNING: unbalanced field chars!")

    files["word/document.xml"] = doc.encode("utf-8")
    with zipfile.ZipFile(TMP, "w", zipfile.ZIP_DEFLATED) as z:
        for n, data in files.items():
            z.writestr(n, data)
    shutil.move(TMP, DOCX)
    print("DONE")


if __name__ == "__main__":
    main()
