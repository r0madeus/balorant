"""End-to-end Playwright verification for Taktik Strike (file://, Solo, Range, and 2-tab P2P)."""

import http.server
import os
import socketserver
import sys
import threading
import time
from playwright.sync_api import sync_playwright

REPO_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=REPO_DIR, **kwargs)

    def log_message(self, format, *args):
        pass


def start_server():
    httpd = socketserver.TCPServer(("127.0.0.1", 0), QuietHandler)
    port = httpd.server_address[1]
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()
    return httpd, port


def attach_error_collector(page, label, errors):
    def on_pageerror(err):
        errors.append(f"[{label}] pageerror: {err}")

    def on_console(msg):
        if msg.type == "error":
            text = msg.text
            # Ignore expected offline external CDN/font load warnings in sandboxed VM
            if "fonts.googleapis.com" in text or "cdn.jsdelivr.net" in text or "ERR_NAME_NOT_RESOLVED" in text or "ERR_INTERNET_DISCONNECTED" in text or "Failed to load resource" in text:
                return
            errors.append(f"[{label}] console.error: {text}")

    page.on("pageerror", on_pageerror)
    page.on("console", on_console)


def run_tests():
    errors = []
    httpd, port = start_server()
    base_url = f"http://127.0.0.1:{port}/index.html"
    file_url = f"file://{os.path.join(REPO_DIR, 'index.html')}"

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(
                headless=True,
                args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
            )

            # 1. Test file:// double-click compatibility (no CORS / module errors)
            ctx_file = browser.new_context(viewport={"width": 1280, "height": 800})
            pf = ctx_file.new_page()
            attach_error_collector(pf, "file://", errors)
            pf.goto(file_url, wait_until="domcontentloaded")
            pf.wait_for_selector(".vh", timeout=5000)
            has_ts = pf.evaluate("() => Boolean(window.TS && TS.CFG && TS.Maps && TS.Sim && TS.GL3D && TS.Render && TS.Net && TS.UI)")
            assert has_ts, "window.TS modules failed to load over file://"
            ctx_file.close()
            print("PASS: file:// zero-build boot")

            # 2. Test Solo UI, Shop, Characters, Profile, Settings, Range, Buy & Live Pause
            ctx = browser.new_context(viewport={"width": 1280, "height": 800})
            page = ctx.new_page()
            attach_error_collector(page, "solo", errors)
            page.goto(base_url, wait_until="domcontentloaded")
            page.wait_for_selector(".vh", timeout=5000)

            # Navigate top tabs
            for tab_text in ["AJANLAR", "MAĞAZA", "PROFİL", "AYARLAR"]:
                page.get_by_role("button", name=tab_text).click()
                page.wait_for_timeout(120)
                back = page.locator("button:has-text('Ana ekran'), button:has-text('Geri dön')").first
                back.click()
                page.wait_for_selector(".vh", timeout=3000)

            # Test Range
            page.get_by_role("button", name="POLİGON").click()
            page.wait_for_selector("#cv", timeout=8000)
            page.wait_for_timeout(200)
            page.keyboard.press("n")
            page.wait_for_timeout(80)
            page.keyboard.press("p")
            page.wait_for_selector(".vh", timeout=5000)
            print("PASS: navigation screens & firing range")

            # Test Solo match flow: Home -> Agent Select -> Buy -> Live -> Pause -> Exit
            page.locator("button.vbtn", has_text="OYNA").click()
            page.wait_for_selector("h2:has-text('Ajanını seç')", timeout=5000)
            page.locator(".opt", has_text="Volt").first.click()
            page.wait_for_selector("h2:has-text('Alım aşaması')", timeout=5000)

            # Buy a sidearm (Ghost) & light armor or Q ability
            page.locator(".opt", has_text="Ghost").first.click()
            page.locator("button.go", has_text="Turu başlat").click()
            page.wait_for_selector("#cv", timeout=8000)
            page.wait_for_selector("#glcv", timeout=8000)
            page.wait_for_timeout(300)
            gl_ready = page.evaluate("() => Boolean(TS.GL3D && TS.GL3D.isReady())")
            assert gl_ready, "TS.GL3D failed to initialize WebGL 3D renderer"

            # Verify slots & pause menu
            page.keyboard.press("2")
            page.keyboard.press("3")
            page.keyboard.press("1")
            page.keyboard.press("Escape")
            page.wait_for_selector(".pause-ov", timeout=3000)
            page.locator(".pause-card button", has_text="Devam et").click()
            page.wait_for_timeout(100)
            assert page.locator(".pause-ov").count() == 0, "Pause overlay did not close on Resume"

            page.keyboard.press("Escape")
            page.wait_for_selector(".pause-ov", timeout=3000)
            page.locator(".pause-card button", has_text="Ana ekrana dön").click()
            page.wait_for_selector(".vh", timeout=3000)
            print("PASS: solo match buy, live canvas, slot switch, and pause menu")

            # 3. Test 2-Tab Zero-Server P2P Multiplayer (Host + Client via BroadcastChannel transport)
            p_host = page
            p_client = ctx.new_page()
            attach_error_collector(p_client, "client", errors)
            p_client.goto(base_url, wait_until="domcontentloaded")
            p_client.wait_for_selector(".vh", timeout=5000)

            # Set distinct player names
            p_host.evaluate("() => { TS.ST.pname = 'HostOyuncu'; TS.saveSettings(); }")
            p_client.evaluate("() => { TS.ST.pname = 'MisafirOyuncu'; TS.saveSettings(); }")

            # Host opens Online lobby and creates a local P2P room
            p_host.locator("button", has_text="ONLINE P2P").first.click()
            p_host.wait_for_selector("h2:has-text('Online P2P')", timeout=8000)
            p_host.locator("button", has_text="Yerel Test Odası Kur").click()
            p_host.wait_for_selector(".code-val", timeout=8000)
            room_code = p_host.locator(".code-val").inner_text().strip()
            assert room_code.startswith("LOCAL-"), f"Expected LOCAL- code, got {room_code}"

            # Client opens Online lobby and joins with room code
            p_client.locator("button", has_text="ONLINE P2P").first.click()
            p_client.wait_for_selector("input#room-code-input", timeout=8000)
            p_client.fill("input#room-code-input", room_code)
            p_client.locator("button", has_text="Odaya Katıl").click()
            p_client.wait_for_selector(".code-val", timeout=8000)

            # Wait until both peers see 2 members
            p_host.wait_for_function("() => TS.Net.getLobby() && TS.Net.getLobby().members.length === 2", timeout=8000)
            p_client.wait_for_function("() => TS.Net.getLobby() && TS.Net.getLobby().members.length === 2", timeout=8000)

            # Auto-balance places second player on Team 1; test switching Team 1 -> Team 0 -> Team 1
            p_host.wait_for_function(
                "() => TS.Net.getLobby().members.some(m => m.name === 'MisafirOyuncu' && m.team === 1)",
                timeout=8000,
            )
            p_client.locator("button", has_text="Mavi Takıma Geç").click()
            p_host.wait_for_function(
                "() => TS.Net.getLobby().members.some(m => m.name === 'MisafirOyuncu' && m.team === 0)",
                timeout=8000,
            )
            p_client.locator("button", has_text="Kırmızı Takıma Geç").click()
            p_host.wait_for_function(
                "() => TS.Net.getLobby().members.some(m => m.name === 'MisafirOyuncu' && m.team === 1)",
                timeout=8000,
            )

            # Host starts match -> both enter Buy screen
            p_host.bring_to_front()
            p_host.locator("button", has_text="Maçı Başlat").click()
            p_host.wait_for_selector("h2:has-text('Alım aşaması')", timeout=8000)
            p_client.wait_for_selector("h2:has-text('Alım aşaması')", timeout=8000)

            # Both click Ready -> both enter Live canvas
            p_host.bring_to_front()
            p_host.locator("button.go", has_text="Hazır").click()
            p_client.bring_to_front()
            p_client.locator("button.go", has_text="Hazır").click()
            p_client.wait_for_selector("#cv", timeout=8000)
            p_host.bring_to_front()
            p_host.wait_for_selector("#cv", timeout=8000)

            # Skip freeze time on host and place client on a verified open corridor tile
            p_host.evaluate("""() => {
                if (TS.R) {
                    TS.R.freeze = 0;
                    const c = TS.R.e.find(e => e.name === 'MisafirOyuncu');
                    if (c) { c.x = 11.5 * 32; c.y = 14.5 * 32; c.a = 0; c.hp = 999; }
                }
            }""")
            p_client.bring_to_front()
            p_client.wait_for_function("() => TS.R && TS.R.freeze <= 0.1", polling=100, timeout=10000)
            p_client.evaluate("""() => {
                const lp = TS.Sim && TS.Sim.getLocalPlayer && TS.Sim.getLocalPlayer();
                if (lp) lp.a = 0;
            }""")

            start_pos = p_host.evaluate("""() => {
                const c = TS.R.e.find(e => e.name === 'MisafirOyuncu');
                return c ? { x: c.x, y: c.y } : null;
            }""")
            assert start_pos is not None, "Client entity missing on host"

            p_client.keyboard.down("w")
            p_client.wait_for_timeout(600)
            p_client.keyboard.up("w")
            p_host.wait_for_timeout(300)

            end_pos = p_host.evaluate("""() => {
                const c = TS.R.e.find(e => e.name === 'MisafirOyuncu');
                return c ? { x: c.x, y: c.y } : null;
            }""")
            moved = ((end_pos["x"] - start_pos["x"]) ** 2 + (end_pos["y"] - start_pos["y"]) ** 2) ** 0.5
            assert moved > 8, f"Expected client movement to sync to host, moved only {moved:.2f}px"

            # Cleanly leave room
            p_client.evaluate("() => TS.Net.leaveRoom()")
            p_host.evaluate("() => TS.Net.leaveRoom()")
            print(f"PASS: 2-tab P2P lobby, buy sync, and live movement sync (moved {moved:.1f}px)")

            ctx.close()
            browser.close()
    finally:
        httpd.shutdown()

    if errors:
        print("FAIL: Browser errors detected:")
        for e in errors:
            print("  ", e)
        sys.exit(1)

    print("ALL E2E CHECKS PASSED")


if __name__ == "__main__":
    run_tests()
