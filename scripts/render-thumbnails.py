# Renders PNG thumbnails of every GLB via the dev-only /dev/thumbs page.
# Usage: (npm run dev running) python3 scripts/render-thumbnails.py client/public/assets/thumbs
# Requires: pip install playwright && playwright install chromium (or set executable_path).
import base64, os, sys, json
from playwright.sync_api import sync_playwright
out = sys.argv[1]
os.makedirs(out, exist_ok=True)
with sync_playwright() as p:
    b = p.chromium.launch(args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"])
    pg = b.new_page()
    logs = []
    pg.on("console", lambda m: logs.append(m.text))
    pg.goto("http://127.0.0.1:5173/dev/thumbs" + (sys.argv[2] if len(sys.argv) > 2 else ""))
    pg.wait_for_function("window.__thumbs !== undefined || document.getElementById('thumb-status')?.textContent.startsWith('error')", timeout=180000)
    data = pg.evaluate("window.__thumbs")
    if not data:
        print("FAILED", pg.text_content("#thumb-status"), logs[-5:]); sys.exit(1)
    for name, url in data.items():
        with open(os.path.join(out, name + ".png"), "wb") as f:
            f.write(base64.b64decode(url.split(",", 1)[1]))
    print("wrote", len(data))
    b.close()
