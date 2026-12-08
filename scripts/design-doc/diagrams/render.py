"""رندر سه نمودار سند طراحی با Playwright + CSS (RTL فارسی)."""
import asyncio
import os
from playwright.async_api import async_playwright

BASE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(BASE, "..", "assets")
os.makedirs(OUT, exist_ok=True)

JOBS = [
    ("arch.html", "arch.png", 860),
    ("agent-flow.html", "agent-flow.png", 840),
    ("roadmap.html", "roadmap.png", 840),
]


async def render(page, html_name, png_name, width):
    html_path = os.path.join(BASE, html_name)
    png_path = os.path.join(OUT, png_name)
    await page.set_viewport_size({"width": width, "height": 900})
    await page.goto(f"file://{html_path}", wait_until="networkidle")
    await page.wait_for_timeout(400)
    el = page.locator("#root")
    bbox = await el.bounding_box()
    if bbox:
        fit_w = max(width, int(bbox["width"] + 80))
        fit_h = int(bbox["height"] + 80)
        await page.set_viewport_size({"width": fit_w, "height": fit_h})
        await page.wait_for_timeout(250)
    await el.screenshot(path=png_path)
    size_kb = os.path.getsize(png_path) / 1024
    # صحت رندر فارسی: تصویر نباید خیلی کوچک یا سفید باشد
    from PIL import Image
    im = Image.open(png_path).convert("L")
    px = list(im.getdata())
    dark_ratio = sum(1 for p in px if p < 200) / len(px)
    print(f"OK {png_name}: {size_kb:.0f}KB, {im.size[0]}x{im.size[1]}, dark={dark_ratio:.3f}")


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        page = await browser.new_page(
            viewport={"width": 1200, "height": 900}, device_scale_factor=2
        )
        for html_name, png_name, width in JOBS:
            await render(page, html_name, png_name, width)
        await browser.close()


if __name__ == "__main__":
    asyncio.run(main())
