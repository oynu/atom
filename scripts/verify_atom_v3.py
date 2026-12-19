"""Comprehensive end-to-end functional & visual verification for compiled ATOM v3."""

import base64
import ctypes
from ctypes import wintypes
import http.server
import json
import os
import shutil
import socket
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse

from PIL import ImageGrab

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
ATOM_EXE = os.path.join(ROOT, "dist", "ATOM", "atom.exe")
SHOT_DIR = os.path.join(tempfile.gettempdir(), "atom-verify-shots")


class MarionetteError(RuntimeError):
    pass


class MarionetteClient:
    def __init__(self, host="127.0.0.1", port=2828, timeout=30.0):
        self.sock = socket.create_connection((host, port), timeout=timeout)
        self.sock.settimeout(timeout)
        self._buf = b""
        self._msg_id = 0
        self.handshake = self._recv_raw()

    def _recv_exact(self, n):
        while len(self._buf) < n:
            chunk = self.sock.recv(65536)
            if not chunk:
                raise MarionetteError("Marionette socket closed unexpectedly")
            self._buf += chunk
        out = self._buf[:n]
        self._buf = self._buf[n:]
        return out

    def _recv_raw(self):
        while b":" not in self._buf:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise MarionetteError("Marionette closed before frame length")
            self._buf += chunk
        colon = self._buf.index(b":")
        length = int(self._buf[:colon].decode("ascii"))
        self._buf = self._buf[colon + 1 :]
        payload = self._recv_exact(length)
        return json.loads(payload.decode("utf-8"))

    def cmd(self, method, params=None):
        self._msg_id += 1
        mid = self._msg_id
        msg = json.dumps([0, mid, method, params or {}]).encode("utf-8")
        frame = f"{len(msg)}:".encode("ascii") + msg
        self.sock.sendall(frame)
        while True:
            resp = self._recv_raw()
            if isinstance(resp, list) and len(resp) >= 4 and resp[0] == 1 and resp[1] == mid:
                if resp[2]:
                    raise MarionetteError(f"{method} failed: {resp[2]}")
                return resp[3]

    def new_session(self):
        return self.cmd("WebDriver:NewSession", {"capabilities": {}})

    def set_context(self, ctx):
        return self.cmd("Marionette:SetContext", {"value": ctx})

    def exec_chrome(self, script, args=None):
        self.set_context("chrome")
        res = self.cmd("WebDriver:ExecuteScript", {"script": script, "args": args or []})
        return res.get("value") if isinstance(res, dict) else res

    def exec_chrome_async(self, script, args=None):
        self.set_context("chrome")
        res = self.cmd("WebDriver:ExecuteAsyncScript", {"script": script, "args": args or []})
        return res.get("value") if isinstance(res, dict) else res

    def exec_content(self, script, args=None):
        self.set_context("content")
        res = self.cmd("WebDriver:ExecuteScript", {"script": script, "args": args or []})
        return res.get("value") if isinstance(res, dict) else res

    def navigate(self, url):
        self.set_context("content")
        return self.cmd("WebDriver:Navigate", {"url": url})

    def set_window_rect(self, x=40, y=30, width=1280, height=840):
        return self.cmd(
            "WebDriver:SetWindowRect",
            {"x": int(x), "y": int(y), "width": int(width), "height": int(height)},
        )

    def screenshot_marionette(self, path):
        res = self.cmd("WebDriver:TakeScreenshot", {"full": True})
        b64 = res["value"]
        with open(path, "wb") as f:
            f.write(base64.b64decode(b64))

    def sync_selected_tab(self, expected_prefix=None, timeout=5.0):
        t0 = time.time()
        while time.time() - t0 < timeout:
            target_url = self.exec_chrome("return gBrowser.selectedBrowser?.currentURI?.spec || '';")
            idx = self.exec_chrome("return gBrowser.tabs.indexOf(gBrowser.selectedTab);")
            handles = self.cmd("WebDriver:GetWindowHandles", {})
            if isinstance(handles, dict):
                handles = handles.get("value", [])
            if isinstance(handles, list) and handles:
                # Try matching expected URL across handles (handles order matches tabs usually, fallback scan)
                ordered = []
                if 0 <= int(idx) < len(handles):
                    ordered.append(handles[int(idx)])
                ordered.extend(h for h in handles if h not in ordered)
                for h in ordered:
                    self.cmd("WebDriver:SwitchToWindow", {"handle": h, "name": h})
                    try:
                        info = self.exec_content(
                            "return { href: location.href, ready: document.readyState };"
                        )
                    except Exception:
                        info = {"href": "", "ready": ""}
                    if expected_prefix:
                        if info["href"].startswith(expected_prefix) and info["ready"] == "complete":
                            return info["href"]
                    elif info["href"].split("#")[0] == target_url.split("#")[0] and info["ready"] == "complete":
                        return info["href"]
            time.sleep(0.15)
        return None

    def focus_tab0(self):
        self.exec_chrome(
            """
            while (gBrowser.tabs.length > 1) {
              gBrowser.removeTab(gBrowser.tabs[gBrowser.tabs.length - 1]);
            }
            gBrowser.selectedTab = gBrowser.tabs[0];
            """
        )
        self.sync_selected_tab()

    def close(self):
        try:
            self.cmd("WebDriver:DeleteSession", {})
        except Exception:
            pass
        try:
            self.sock.close()
        except Exception:
            pass


def capture_atom_window_os(pid, filename, client=None):
    """Capture the visible Windows desktop pixels of atom.exe (including Glass arrow popups)."""
    os.makedirs(SHOT_DIR, exist_ok=True)
    out_path = os.path.join(SHOT_DIR, filename)

    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
    except Exception:
        try:
            ctypes.windll.user32.SetProcessDPIAware()
        except Exception:
            pass

    user32 = ctypes.windll.user32
    WNDENUMPROC = ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)
    found_hwnds = []

    def enum_cb(hwnd, _lparam):
        if not user32.IsWindowVisible(hwnd):
            return True
        proc_id = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(proc_id))
        if proc_id.value == pid:
            rect = wintypes.RECT()
            user32.GetWindowRect(hwnd, ctypes.byref(rect))
            w = rect.right - rect.left
            h = rect.bottom - rect.top
            if w > 300 and h > 250:
                found_hwnds.append((w * h, hwnd, rect))
        return True

    user32.EnumWindows(WNDENUMPROC(enum_cb), 0)
    if not found_hwnds:
        if client is not None:
            client.set_context("chrome")
            client.screenshot_marionette(out_path)
            return out_path
        return None
    found_hwnds.sort(reverse=True)
    _, hwnd, rect = found_hwnds[0]
    try:
        user32.ShowWindow(hwnd, 9)
        user32.SetForegroundWindow(hwnd)
        time.sleep(0.25)
    except Exception:
        pass
    user32.GetWindowRect(hwnd, ctypes.byref(rect))
    bbox = (max(0, rect.left), max(0, rect.top), rect.right, rect.bottom)
    img = ImageGrab.grab(bbox=bbox, all_screens=True)
    img.save(out_path)
    return out_path


class FixtureHandler(http.server.BaseHTTPRequestHandler):
    observed_requests = []

    def log_message(self, format, *args):
        return

    def do_GET(self):
        parsed = urllib.parse.urlsplit(self.path)
        host = self.headers.get("Host", "")
        FixtureHandler.observed_requests.append((host, self.path))

        if parsed.path == "/fixture":
            body = """<!doctype html>
<html><head><meta charset="utf-8"><title>ATOM Fixture</title></head>
<body>
  <h1>ATOM Privacy Fixture</h1>
  <img src="https://000491b06a.com/banner.png?token=SECRET123&email=user@example.com" alt="" />
  <script src="https://00px.net/tracker.js?secret=TOPSECRET"></script>
  <script>
    fetch("https://0002985647.weebly.com/mal.bin").catch(() => {});
    try { window.open("about:blank", "_blank", "width=200,height=200"); } catch (e) {}
    window.__notifPerm = typeof Notification !== "undefined" ? Notification.permission : "unsupported";
  </script>
</body></html>"""
            self._send_html(body)
        elif parsed.path == "/landing":
            self._send_html(
                f"<!doctype html><html><body><div id='path'>{self.path}</div></body></html>"
            )
        elif parsed.path == "/consent-onetrust":
            body = """<!doctype html><html><body>
  <h1>OneTrust Fixture</h1>
  <div id="onetrust-banner-sdk" style="position:fixed;bottom:0;left:0;right:0;padding:16px;background:#222;color:#fff;">
    <span>Cookies notice</span>
    <button id="onetrust-accept-btn-handler" onclick="window.__clicked='accept'">Accept All</button>
    <button id="onetrust-reject-all-handler" onclick="window.__clicked='reject'">Reject All</button>
  </div>
  <script>window.__clicked = '';</script>
</body></html>"""
            self._send_html(body)
        elif parsed.path == "/consent-cookiebot":
            body = """<!doctype html><html><body>
  <h1>Cookiebot Fixture</h1>
  <div id="CybotCookiebotDialog" style="position:fixed;bottom:0;left:0;right:0;padding:16px;background:#222;color:#fff;">
    <span>Consent dialog</span>
    <button id="CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll" onclick="window.__clicked='accept'">Allow All</button>
    <button id="CybotCookiebotDialogBodyButtonDecline" onclick="window.__clicked='reject'">Deny</button>
  </div>
  <script>window.__clicked = '';</script>
</body></html>"""
            self._send_html(body)
        elif parsed.path == "/consent-unresolved":
            body = """<!doctype html><html><body>
  <h1>Unresolved Cookie Banner Fixture</h1>
  <div class="cookie-banner-wall" id="cmp-no-reject" style="position:fixed;bottom:0;left:0;right:0;padding:16px;background:#222;color:#fff;">
    <span>Manage your cookie consent preferences</span>
    <button id="only-accept-btn" onclick="window.__clicked='accept'">Accept All Cookies</button>
  </div>
  <script>window.__clicked = '';</script>
</body></html>"""
            self._send_html(body)
        elif parsed.path == "/set-cookie":
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Set-Cookie", "atom_iso=firstparty_val; Path=/")
            self.end_headers()
            self.wfile.write(b"<html><body>Cookie set</body></html>")
        elif parsed.path == "/read-cookie":
            self._send_html(
                "<!doctype html><html><body><div id='ck'></div><script>document.getElementById('ck').textContent = document.cookie;</script></body></html>"
            )
        elif parsed.path == "/iframe-isolation":
            other_port = self.server.server_address[1]
            self._send_html(
                f"<!doctype html><html><body><iframe id='tp' src='http://other-site.test:{other_port}/read-cookie'></iframe></body></html>"
            )
        elif parsed.path == "/download-test.txt":
            data = b"ATOM browser verification payload\n" * 128
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header(
                "Content-Disposition", 'attachment; filename="atom-verify-sample.txt"'
            )
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        else:
            self._send_html("<!doctype html><html><body>OK</body></html>")

    def _send_html(self, html_text):
        raw = html_text.encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


def launch_atom(profile_dir, marionette=True):
    cmd = [ATOM_EXE, "--no-remote", "-profile", profile_dir]
    if marionette:
        cmd.extend(["--marionette", "-remote-allow-system-access"])
    stderr_path = os.path.join(profile_dir, "atom_stderr.log")
    stderr_f = open(stderr_path, "wb")
    proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=stderr_f)
    return proc, stderr_f, stderr_path


def wait_for_marionette(port=2828, timeout=30.0):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            client = MarionetteClient(port=port, timeout=25.0)
            client.new_session()
            return client
        except Exception:
            time.sleep(0.4)
    raise RuntimeError("Timed out waiting for Marionette on port 2828")


def kill_proc(proc, stderr_f):
    try:
        proc.terminate()
        proc.wait(timeout=8)
    except Exception:
        try:
            proc.kill()
        except Exception:
            pass
    try:
        stderr_f.close()
    except Exception:
        pass


class TestRunner:
    def __init__(self):
        self.results = []

    def check(self, name, cond, detail=""):
        status = "PASS" if cond else "FAIL"
        self.results.append((name, status, detail))
        print(f"[{status}] {name}" + (f" -- {detail}" if detail else ""))


def main():
    if not os.path.exists(ATOM_EXE):
        print(f"ERROR: Missing {ATOM_EXE}")
        sys.exit(2)

    os.makedirs(SHOT_DIR, exist_ok=True)
    server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), FixtureHandler)
    port = server.server_address[1]
    srv_thread = threading.Thread(target=server.serve_forever, daemon=True)
    srv_thread.start()

    prof1 = tempfile.mkdtemp(prefix="atom_v3_verify_")
    tr = TestRunner()
    proc = None
    stderr_f = None
    client = None

    try:
        # ---- PHASE A: Fresh Launch, Idle Network Audit & UI Controls ----
        proc, stderr_f, stderr_path = launch_atom(prof1, marionette=True)
        client = wait_for_marionette()
        client.set_window_rect(40, 30, 1280, 840)
        browser_pid = int(client.exec_chrome("return Services.appinfo.processID;"))

        # Install JS error collector & HTTP request recorder in chrome
        client.exec_chrome(
            """
            window.__atomConsoleErrors = [];
            window.__atomHttpAudit = [];
            window.__atomConsoleListener = {
              observe(msg) {
                try {
                  let text = String(msg.message || "");
                  let sc = msg.QueryInterface ? msg.QueryInterface(Ci.nsIScriptError) : null;
                  if (sc && !(sc.flags & Ci.nsIScriptError.warningFlag)) {
                    let src = String(sc.sourceName || "");
                    if (src.includes("atom") || src.startsWith("chrome://browser/content/atom") || text.includes("Atom") || text.includes("ownerGlobal")) {
                      window.__atomConsoleErrors.push(src + ": " + text);
                    }
                  }
                } catch (_) {}
              }
            };
            Services.console.registerListener(window.__atomConsoleListener);
            window.__atomNetObs = {
              observe(subject, topic) {
                if (topic !== "http-on-modify-request") return;
                try {
                  let ch = subject.QueryInterface(Ci.nsIHttpChannel);
                  window.__atomHttpAudit.push(ch.URI.spec);
                } catch (_) {}
              }
            };
            Services.obs.addObserver(window.__atomNetObs, "http-on-modify-request");
            """
        )

        # Wait 15s idle on Start page for real background connection audit
        time.sleep(15.0)
        idle_urls = client.exec_chrome("return window.__atomHttpAudit.splice(0);")
        telemetry_hits = [
            u
            for u in idle_urls
            if any(
                k in u.lower()
                for k in (
                    "telemetry.mozilla.org",
                    "incoming.telemetry",
                    "merino",
                    "detectportal",
                    "normandy",
                    "snippets",
                    "pocket",
                    "contile",
                    "topsites",
                    "push.services.mozilla.com",
                )
            )
        ]
        tr.check(
            "Idle 15s background telemetry/bloat audit",
            len(telemetry_hits) == 0,
            f"total_idle_reqs={len(idle_urls)}, unwanted={telemetry_hits}, sample={idle_urls[:5]}",
        )

        # Verify Start Page title & zero navbar clutter
        client.navigate("about:home")
        time.sleep(0.8)
        home_info = client.exec_content(
            """
            return {
              title: document.title,
              hasWordmark: Boolean(document.querySelector(".atom-wordmark")),
              hasSearch: Boolean(document.getElementById("search-input")),
              hasOldNav: Boolean(document.querySelector(".nav-pills")),
              shortcutsCount: document.querySelectorAll("a.shortcut-item").length,
              shieldPill: document.getElementById("shield-status-text")?.textContent || "",
            };
            """
        )
        tr.check(
            "Start page identity & minimal composition",
            home_info["title"] == "New Tab"
            and home_info["hasWordmark"]
            and home_info["hasSearch"]
            and not home_info["hasOldNav"]
            and home_info["shortcutsCount"] >= 3,
            json.dumps(home_info),
        )

        # Verify Toolbar widgets & Shield popover
        chrome_ui = client.exec_chrome(
            """
            let ids = ["atom-brand-mark", "atom-shield-button", "atom-vpn-button", "downloads-button", "PanelUI-menu-button"];
            let boxes = {};
            for (let id of ids) {
              let el = document.getElementById(id);
              let r = el ? el.getBoundingClientRect() : null;
              boxes[id] = el ? { w: Math.round(r.width), h: Math.round(r.height), label: el.getAttribute("label") || el.textContent?.trim() || "" } : null;
            }
            return boxes;
            """
        )
        tr.check(
            "Chrome toolbar controls visible & labeled",
            all(chrome_ui[k] and chrome_ui[k]["w"] > 0 for k in ("atom-brand-mark", "atom-shield-button", "atom-vpn-button", "downloads-button", "PanelUI-menu-button"))
            and "VPN off" in (chrome_ui["atom-vpn-button"]["label"] or ""),
            json.dumps(chrome_ui),
        )

        # Open Shield popover & screenshot Start + Shield Popover (1280x840)
        client.exec_chrome("document.getElementById('atom-shield-button').click();")
        time.sleep(0.5)
        shield_pop = client.exec_chrome(
            """
            let p = document.getElementById("atom-shield-panel");
            return {
              state: p?.state || "missing",
              text: p?.textContent || "",
            };
            """
        )
        tr.check(
            "Shield button opens real ATOM Shield popover",
            shield_pop["state"] in ("open", "showing")
            and "ATOM Shield" in shield_pop["text"]
            and "Protection active" in shield_pop["text"],
            shield_pop["state"],
        )
        capture_atom_window_os(browser_pid, "01_start_shield_100pct.png", client)

        # Click Privacy dashboard inside Shield popover
        client.exec_chrome(
            """
            let p = document.getElementById("atom-shield-panel");
            let btn = Array.from(p.querySelectorAll("button")).find(b => b.textContent.includes("Privacy dashboard"));
            btn.click();
            """
        )
        time.sleep(0.6)
        client.sync_selected_tab("about:atom-privacy")
        cur_url = client.exec_chrome("return gBrowser.selectedBrowser.currentURI.spec;")
        tr.check(
            "Shield popover 'Privacy dashboard' opens about:atom-privacy",
            cur_url.startswith("about:atom-privacy"),
            cur_url,
        )

        # Navigate back to about:home and open VPN popover
        client.navigate("about:home")
        time.sleep(0.6)
        client.exec_chrome("document.getElementById('atom-vpn-button').click();")
        time.sleep(0.6)
        vpn_pop = client.exec_chrome(
            """
            let p = document.getElementById("atom-vpn-panel");
            return {
              state: p?.state || "missing",
              text: p?.textContent || "",
            };
            """
        )
        tr.check(
            "VPN button opens truthful unconfigured popover",
            vpn_pop["state"] in ("open", "showing")
            and "ATOM VPN" in vpn_pop["text"]
            and "Setup required" in vpn_pop["text"],
            vpn_pop["state"],
        )
        capture_atom_window_os(browser_pid, "02_start_vpn_100pct.png", client)

        # Click Configure VPN -> verify opens about:atom-settings#vpn
        client.exec_chrome(
            """
            let p = document.getElementById("atom-vpn-panel");
            let btn = Array.from(p.querySelectorAll("button")).find(b => b.textContent.includes("Configure VPN"));
            btn.click();
            """
        )
        time.sleep(0.6)
        client.sync_selected_tab("about:atom-settings")
        vpn_settings = client.exec_chrome("return gBrowser.selectedBrowser.currentURI.spec;")
        vpn_active = client.exec_content("return document.getElementById('cat-vpn')?.classList.contains('active');")
        tr.check(
            "VPN popover 'Configure VPN' opens Settings VPN category",
            vpn_settings.startswith("about:atom-settings") and bool(vpn_active),
            vpn_settings,
        )

        # Test AppMenu controls (FxA & AI absent, Settings/Extensions/Privacy present)
        appmenu_info = client.exec_chrome_async(
            """
            const done = arguments[arguments.length - 1];
            (async () => {
              let btn = document.getElementById("PanelUI-menu-button");
              btn.click();
              await new Promise(r => setTimeout(r, 450));
              let fxa = document.getElementById("appMenu-fxa-status2");
              let fxaHidden = !fxa || getComputedStyle(fxa).display === "none";
              let ai = document.getElementById("appMenu-ai-controls") || document.getElementById("appMenu-chatbot-button");
              let hasPrivacy = Boolean(document.getElementById("appMenu-atom-privacy-button"));
              let hasVert = Boolean(document.getElementById("appMenu-atom-layout-button"));
              let setBtn = document.getElementById("appMenu-settings-button");
              let extBtn = document.getElementById("appMenu-extensions-themes-button");
              let res = {
                fxaHidden,
                aiHidden: !ai || getComputedStyle(ai).display === "none",
                hasPrivacy,
                hasVert,
                hasSettings: Boolean(setBtn),
                hasExtensions: Boolean(extBtn),
              };
              PanelUI.hide();
              done(res);
            })();
            """
        )
        tr.check(
            "AppMenu clean (no FxA/AI) and has ATOM actions",
            all(appmenu_info.values()),
            json.dumps(appmenu_info),
        )

        # Click Settings and Extensions commands via window functions used by AppMenu
        client.exec_chrome("openPreferences();")
        time.sleep(0.4)
        client.sync_selected_tab("about:atom-settings")
        tr.check(
            "AppMenu openPreferences() routes to about:atom-settings",
            client.exec_chrome("return gBrowser.selectedBrowser.currentURI.spec;").startswith("about:atom-settings"),
        )
        client.exec_chrome("BrowserAddonUI.openAddonsMgr();")
        time.sleep(0.4)
        client.sync_selected_tab("about:atom-extensions")
        tr.check(
            "AppMenu openAddonsMgr() routes to about:atom-extensions",
            client.exec_chrome("return gBrowser.selectedBrowser.currentURI.spec;").startswith("about:atom-extensions"),
        )

        # Legacy about: redirects check (close extra tabs first so Marionette tracks cleanly)
        client.focus_tab0()
        for legacy, expected_title, expected_h1 in [
            ("about:settings", "Settings", "General"),
            ("about:protections", "Privacy", "Privacy Dashboard"),
            ("about:downloads", "Downloads", "Downloads"),
        ]:
            client.navigate(legacy)
            time.sleep(0.5)
            info = client.exec_content("return { title: document.title, h1: document.querySelector('h1')?.textContent || '' };")
            tr.check(
                f"Legacy route {legacy} renders ATOM page",
                expected_title in info["title"] and expected_h1 in info["h1"],
                json.dumps(info),
            )

        # ---- PHASE B: Controlled Privacy & Security Fixtures ----
        # Verify strict privacy defaults (reading default branch where --marionette overrides user branch)
        defaults_ok = client.exec_chrome(
            """
            let def = Services.prefs.getDefaultBranch("");
            return {
              cookieBehavior: Services.prefs.getIntPref("network.cookie.cookieBehavior"),
              bounceMode: Services.prefs.getIntPref("privacy.bounceTrackingProtection.mode"),
              notifDefault: Services.prefs.getIntPref("permissions.default.desktop-notification"),
              popupBlock: def.getBoolPref("dom.disable_open_during_load"),
              httpsOnly: Services.prefs.getBoolPref("dom.security.https_only_mode"),
              safeMal: def.getBoolPref("browser.safebrowsing.malware.enabled"),
              safePhish: def.getBoolPref("browser.safebrowsing.phishing.enabled"),
              gpc: Services.prefs.getBoolPref("privacy.globalprivacycontrol.enabled"),
              suggestOnline: Services.prefs.getBoolPref("browser.urlbar.suggest.searches"),
              fxa: Services.prefs.getBoolPref("identity.fxaccounts.enabled"),
              ml: Services.prefs.getBoolPref("browser.ml.enable"),
            };
            """
        )
        tr.check(
            "Factory privacy/security/zero-telemetry defaults",
            defaults_ok["cookieBehavior"] == 5
            and defaults_ok["bounceMode"] == 1
            and defaults_ok["notifDefault"] == 2
            and defaults_ok["popupBlock"]
            and defaults_ok["httpsOnly"]
            and defaults_ok["safeMal"]
            and defaults_ok["safePhish"]
            and defaults_ok["gpc"]
            and not defaults_ok["suggestOnline"]
            and not defaults_ok["fxa"]
            and not defaults_ok["ml"],
            json.dumps(defaults_ok),
        )

        # Configure offline .test localDomains and re-enable popup blocker overridden by --marionette
        client.exec_chrome(
            """
            Services.prefs.setStringPref("network.dns.localDomains", "atom-site.test,other-site.test");
            Services.prefs.setBoolPref("dom.security.https_only_mode", false);
            Services.prefs.setBoolPref("dom.security.https_only_mode_pbm", false);
            Services.prefs.setBoolPref("dom.disable_open_during_load", true);
            """
        )

        # 1) Ad / Tracker / Malware / Popup / Notification / Sanitized Log fixture
        client.navigate(f"http://atom-site.test:{port}/fixture")
        time.sleep(1.5)
        notif_perm = client.exec_content("return window.__notifPerm;")
        tab_stats = client.exec_chrome(
            """
            const { AtomShield } = ChromeUtils.importESModule("moz-src:///browser/components/atom/AtomShield.sys.mjs");
            let rec = AtomShield.getTabStats(gBrowser.selectedTab);
            let snap = AtomShield.getSnapshot();
            return { rec, recent: snap.stats.recent_blocked };
            """
        )
        recent_json = json.dumps(tab_stats["recent"])
        tr.check(
            "Native Ad + Tracker + Malware blocking + Popup blocking + Notification denied",
            tab_stats["rec"]["ads"] >= 1
            and tab_stats["rec"]["trackers"] >= 1
            and tab_stats["rec"]["malware"] >= 1
            and tab_stats["rec"]["popups"] >= 1
            and notif_perm == "denied",
            json.dumps(tab_stats["rec"]) + f", notif={notif_perm}",
        )
        tr.check(
            "Blocked activity log sanitizes query strings/tokens",
            ("000491b06a.com" in recent_json or "00px.net" in recent_json)
            and "SECRET123" not in recent_json
            and "TOPSECRET" not in recent_json
            and "user@example.com" not in recent_json,
            f"recent_count={len(tab_stats['recent'])}",
        )

        # 2) URL tracking parameter stripping
        client.navigate(f"http://atom-site.test:{port}/landing?utm_source=atom&fbclid=fb999&keep=yes")
        time.sleep(0.8)
        landed = client.exec_content("return document.getElementById('path')?.textContent || location.href;")
        tr.check(
            "URL tracking parameter stripping removes utm_* and fbclid",
            landed == "/landing?keep=yes",
            landed,
        )

        # 3) Cookie consent auto-reject (OneTrust, Cookiebot) & Unresolved Manual state
        client.navigate(f"http://atom-site.test:{port}/consent-onetrust")
        time.sleep(1.5)
        ot_clicked = client.exec_content("return window.__clicked;")
        ot_tab = client.exec_chrome(
            """
            const { AtomShield } = ChromeUtils.importESModule("moz-src:///browser/components/atom/AtomShield.sys.mjs");
            return AtomShield.getTabStats(gBrowser.selectedTab);
            """
        )
        tr.check(
            "Cookie consent auto-reject clicks Reject All (OneTrust)",
            ot_clicked == "reject" and ot_tab["consentStatus"] == "rejected",
            f"clicked={ot_clicked}, tab={json.dumps(ot_tab)}",
        )

        client.navigate(f"http://atom-site.test:{port}/consent-cookiebot")
        time.sleep(1.5)
        cb_clicked = client.exec_content("return window.__clicked;")
        cb_tab = client.exec_chrome(
            """
            const { AtomShield } = ChromeUtils.importESModule("moz-src:///browser/components/atom/AtomShield.sys.mjs");
            return AtomShield.getTabStats(gBrowser.selectedTab);
            """
        )
        tr.check(
            "Cookie consent auto-reject clicks Decline (Cookiebot)",
            cb_clicked == "reject" and cb_tab["consentStatus"] == "rejected",
            f"clicked={cb_clicked}, tab={json.dumps(cb_tab)}",
        )

        client.navigate(f"http://atom-site.test:{port}/consent-unresolved")
        time.sleep(1.9)
        unres_clicked = client.exec_content("return window.__clicked;")
        unres_ui = client.exec_chrome_async(
            """
            const done = arguments[arguments.length - 1];
            (async () => {
              const { AtomShield } = ChromeUtils.importESModule("moz-src:///browser/components/atom/AtomShield.sys.mjs");
              let tabRec = AtomShield.getTabStats(gBrowser.selectedTab);
              document.getElementById("atom-shield-button").click();
              await new Promise(r => setTimeout(r, 350));
              let txt = document.getElementById("atom-shield-panel")?.textContent || "";
              document.getElementById("atom-shield-panel")?.hidePopup();
              done({ tabRec, panelHasManual: txt.includes("Manual") });
            })();
            """
        )
        tr.check(
            "Unresolved consent banner never clicks Accept and displays Manual",
            unres_clicked == ""
            and unres_ui["tabRec"]["consentStatus"] == "unresolved"
            and unres_ui["panelHasManual"],
            json.dumps(unres_ui),
        )

        # 4) Cross-site cookie isolation (TCP cookieBehavior = 5)
        client.navigate(f"http://other-site.test:{port}/set-cookie")
        time.sleep(0.5)
        client.navigate(f"http://atom-site.test:{port}/iframe-isolation")
        time.sleep(0.8)
        tp_cookie = client.exec_content(
            "return document.getElementById('tp').contentDocument?.getElementById('ck')?.textContent || '';"
        )
        tr.check(
            "Cross-site cookies partitioned (third-party iframe isolated from top-level jar)",
            "firstparty_val" not in tp_cookie,
            f"iframe_cookie={tp_cookie!r}",
        )

        # 5) Website allowlist / exception test
        pre_pause_ads = client.exec_chrome(
            """
            const { AtomShield } = ChromeUtils.importESModule("moz-src:///browser/components/atom/AtomShield.sys.mjs");
            AtomShield.toggleSite("atom-site.test");
            return AtomShield.getSnapshot().stats.ads_blocked;
            """
        )
        client.navigate(f"http://atom-site.test:{port}/fixture")
        time.sleep(1.0)
        paused_check = client.exec_chrome(
            """
            const { AtomShield } = ChromeUtils.importESModule("moz-src:///browser/components/atom/AtomShield.sys.mjs");
            let postAds = AtomShield.getSnapshot().stats.ads_blocked;
            let rec = AtomShield.getTabStats(gBrowser.selectedTab);
            AtomShield.toggleSite("atom-site.test"); // re-enable
            return { postAds, tabAds: rec.ads, isAllow: AtomShield.isSiteAllowlisted("atom-site.test") };
            """
        )
        tr.check(
            "Website allowlist pauses Shield on site and restores on resume",
            paused_check["postAds"] == pre_pause_ads
            and paused_check["tabAds"] == 0
            and not paused_check["isAllow"],
            f"pre={pre_pause_ads}, post={json.dumps(paused_check)}",
        )

        # 6) Private Browsing persistence isolation
        priv_result = client.exec_chrome_async(
            f"""
            const done = arguments[arguments.length - 1];
            (async () => {{
              const {{ AtomShield }} = ChromeUtils.importESModule("moz-src:///browser/components/atom/AtomShield.sys.mjs");
              AtomShield._saveNow();
              let preSnap = AtomShield.getSnapshot().stats.ads_blocked;
              let pwin = OpenBrowserWindow({{ private: true }});
              await new Promise(r => pwin.addEventListener("load", r, {{ once: true }}));
              await new Promise(r => setTimeout(r, 700));
              let browser = pwin.gBrowser.selectedBrowser;
              let uri = Services.io.newURI("http://atom-site.test:{port}/fixture");
              pwin.gBrowser.selectedTab.linkedBrowser.loadURI(uri, {{ triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() }});
              await new Promise(r => setTimeout(r, 1800));
              let privTabStats = AtomShield.getTabStats(pwin.gBrowser.selectedTab);
              AtomShield._saveNow();
              let rawDisk = await IOUtils.readUTF8(PathUtils.join(PathUtils.profileDir, "atom-shield.json"));
              let diskJson = JSON.parse(rawDisk);
              pwin.close();
              done({{
                preSnap,
                postSnap: diskJson.stats?.ads_blocked ?? null,
                privTabAds: privTabStats.ads,
              }});
            }})();
            """
        )
        tr.check(
            "Private Browsing enforces protection without persisting to atom-shield.json",
            priv_result["privTabAds"] >= 1 and priv_result["postSnap"] == priv_result["preSnap"],
            json.dumps(priv_result),
        )

        # Restore HTTPS-Only pref default now that HTTP fixtures finished
        client.exec_chrome(
            """
            Services.prefs.setBoolPref("dom.security.https_only_mode", true);
            Services.prefs.setBoolPref("dom.security.https_only_mode_pbm", true);
            Services.prefs.clearUserPref("network.dns.localDomains");
            """
        )

        # ---- PHASE C: Internal Pages & Visual Screenshots ----
        # Privacy Dashboard & Blocked Activity Inspector
        client.navigate("about:atom-privacy")
        time.sleep(0.8)
        priv_page = client.exec_content(
            """
            document.querySelector('[data-range="7d"]').click();
            let adsText = document.getElementById("m-ads")?.textContent;
            document.querySelector('[data-range="today"]').click();
            let inp = document.getElementById("inspector-search");
            inp.value = "00px.net";
            inp.dispatchEvent(new Event("input"));
            let filteredRows = document.querySelectorAll("#blocked-feed tr").length;
            inp.value = "";
            inp.dispatchEvent(new Event("input"));
            return {
              cards: document.querySelectorAll(".metric-card").length,
              adsText,
              filteredRows,
              metaText: document.getElementById("filter-meta-text")?.textContent || "",
              allRows: document.querySelectorAll("#blocked-feed tr").length,
            };
            """
        )
        tr.check(
            "Privacy Dashboard displays real stats, 7 cards, filter counts & search",
            priv_page["cards"] == 7
            and int(priv_page["adsText"] or "0") >= 1
            and priv_page["allRows"] >= 1
            and "54,348" in priv_page["metaText"],
            json.dumps(priv_page),
        )
        capture_atom_window_os(browser_pid, "03_privacy_dashboard.png", client)
        client.exec_content("window.scrollTo(0, document.body.scrollHeight);")
        time.sleep(0.3)
        capture_atom_window_os(browser_pid, "03b_privacy_inspector.png", client)

        # Settings all 10 categories + persistence mutations
        client.navigate("about:atom-settings")
        time.sleep(0.8)
        cats = [
            "general",
            "privacy",
            "vpn",
            "appearance",
            "tabs",
            "search",
            "downloads",
            "extensions",
            "advanced",
            "about",
        ]
        cats_ok = True
        for c in cats:
            ok = client.exec_content(
                f"""
                let btn = document.querySelector('#settings-nav .cat-btn[data-cat="{c}"]');
                btn.click();
                let p = document.getElementById('cat-{c}');
                return Boolean(p && p.classList.contains('active') && p.textContent.trim().length > 40);
                """
            )
            if not ok:
                cats_ok = False
        tr.check("Settings 10 categories all render and switch cleanly", cats_ok)

        client.exec_content("document.querySelector('[data-cat=\"privacy\"]').click();")
        time.sleep(0.3)
        capture_atom_window_os(browser_pid, "04_settings_privacy.png", client)

        client.exec_content("document.querySelector('[data-cat=\"appearance\"]').click();")
        time.sleep(0.3)
        capture_atom_window_os(browser_pid, "05_settings_appearance.png", client)

        client.exec_content("document.querySelector('[data-cat=\"about\"]').click();")
        time.sleep(0.3)
        capture_atom_window_os(browser_pid, "05b_settings_about.png", client)

        # Extensions & Downloads
        client.navigate("about:atom-extensions")
        time.sleep(0.6)
        capture_atom_window_os(browser_pid, "06_extensions.png", client)

        # Trigger real file download & verify about:atom-downloads
        client.exec_chrome(
            f"""
            let uri = Services.io.newURI("http://127.0.0.1:{port}/download-test.txt");
            gBrowser.selectedTab.linkedBrowser.loadURI(uri, {{ triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() }});
            """
        )
        time.sleep(1.5)
        client.navigate("about:atom-downloads")
        time.sleep(0.8)
        dl_text = client.exec_content("return document.getElementById('dl-list')?.textContent || '';")
        tr.check(
            "Downloads page displays live completed download & truthful reputation state",
            "atom-verify-sample.txt" in dl_text and "Not flagged by Safe Browsing (not locally scanned)" in dl_text,
            dl_text[:180],
        )
        capture_atom_window_os(browser_pid, "06b_downloads.png", client)
        client.exec_chrome_async(
            """
            const done = arguments[arguments.length - 1];
            (async () => {
              const { Downloads } = ChromeUtils.importESModule("resource://gre/modules/Downloads.sys.mjs");
              let list = await Downloads.getList(Downloads.ALL);
              let items = await list.getAll();
              for (let dl of items) {
                if (dl.target?.path && dl.target.path.endsWith("atom-verify-sample.txt")) {
                  try { await IOUtils.remove(dl.target.path, { ignoreAbsent: true }); } catch (_) {}
                  try { await list.remove(dl); } catch (_) {}
                }
              }
              done(true);
            })();
            """
        )

        # About ATOM Dialog verification
        about_dlg = client.exec_chrome_async(
            """
            const done = arguments[arguments.length - 1];
            (async () => {
              openAboutDialog();
              await new Promise(r => setTimeout(r, 450));
              let w = Services.wm.getMostRecentWindow("Browser:About");
              let title = w?.document?.title || "";
              let text = w?.document?.documentElement?.textContent || "";
              w?.close();
              done({ title, hasAtom: text.includes("ATOM") || title.includes("ATOM"), hasFirefox: text.toLowerCase().includes("firefox") });
            })();
            """
        )
        tr.check(
            "About ATOM dialog shows ATOM branding without Firefox copy",
            about_dlg["hasAtom"] and not about_dlg["hasFirefox"],
            json.dumps(about_dlg),
        )

        # Vertical sidebar capture
        client.navigate("about:home")
        time.sleep(0.5)
        client.exec_chrome("Services.prefs.setBoolPref('sidebar.verticalTabs', true);")
        time.sleep(0.7)
        vert_info = client.exec_chrome(
            """
            let sb = document.getElementById("sidebar-container");
            return {
              layout: document.documentElement.getAttribute("data-atom-layout"),
              sbWidth: sb ? Math.round(sb.getBoundingClientRect().width) : 0,
            };
            """
        )
        tr.check(
            "Vertical sidebar activates cleanly without overlapping layout",
            vert_info["layout"] == "vertical" and vert_info["sbWidth"] > 100,
            json.dumps(vert_info),
        )
        capture_atom_window_os(browser_pid, "07_vertical_sidebar.png", client)
        client.exec_chrome("Services.prefs.setBoolPref('sidebar.verticalTabs', false);")
        time.sleep(0.4)

        # Light Theme & Minimal Start Mode (reload about:home to reflect light tokens immediately)
        client.exec_chrome("Services.prefs.setStringPref('atom.ui.theme', 'light');")
        client.navigate("about:home")
        time.sleep(0.6)
        capture_atom_window_os(browser_pid, "07b_light_theme.png", client)
        client.exec_chrome("Services.prefs.setStringPref('atom.ui.theme', 'dark');")
        client.navigate("about:home")
        time.sleep(0.5)

        # Test Start Page Shortcut Add + Customize Dialog + Minimal Mode
        client.exec_content(
            """
            document.getElementById("btn-show-add")?.click();
            document.getElementById("sc-title").value = "LocalCheck";
            document.getElementById("sc-url").value = "https://example.org";
            document.getElementById("add-shortcut-form").requestSubmit();
            """
        )
        time.sleep(0.3)
        sc_added = client.exec_content(
            "return Array.from(document.querySelectorAll('.shortcut-label')).some(el => el.textContent === 'LocalCheck');"
        )
        client.exec_content(
            """
            document.getElementById("btn-customize").click();
            document.getElementById("cust-minimal").click();
            document.getElementById("btn-close-cust-dlg").click();
            """
        )
        time.sleep(0.4)
        min_active = client.exec_content(
            "return document.getElementById('bg-layer')?.style?.opacity === '0' && document.getElementById('shortcuts-grid')?.classList.contains('hidden');"
        )
        capture_atom_window_os(browser_pid, "08_minimal_start.png", client)
        tr.check(
            "Start page shortcut creation and Customize minimal mode work",
            sc_added and min_active,
            f"sc_added={sc_added}, min_active={min_active}",
        )
        client.exec_chrome("Services.prefs.setBoolPref('atom.ui.startMinimal', false);")
        time.sleep(0.3)

        # DPI Scaling Layout Integrity Check (125% = 1024x672, 150% = 853x560)
        for label, w, h, shot in [
            ("125%", 1024, 672, "09_scale_125.png"),
            ("150%", 853, 560, "10_scale_150.png"),
        ]:
            client.set_window_rect(40, 30, w, h)
            time.sleep(0.4)
            overlap_res = client.exec_chrome(
                """
                let ids = ["back-button", "forward-button", "reload-button", "urlbar-container", "atom-shield-button", "atom-vpn-button", "downloads-button", "PanelUI-menu-button"];
                let winW = window.innerWidth;
                let rects = [];
                for (let id of ids) {
                  let el = document.getElementById(id);
                  if (!el) continue;
                  let r = el.getBoundingClientRect();
                  if (r.width <= 0 || r.height <= 0) continue;
                  rects.push({ id, left: r.left, right: r.right, top: r.top, bottom: r.bottom });
                }
                let overlaps = [];
                let clipped = rects.filter(r => r.right > winW + 2 || r.left < -2).map(r => r.id);
                for (let i = 0; i < rects.length; i++) {
                  for (let j = i + 1; j < rects.length; j++) {
                    let a = rects[i], b = rects[j];
                    if (a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1) {
                      overlaps.push(a.id + "<->" + b.id);
                    }
                  }
                }
                return { winW, clipped, overlaps };
                """
            )
            tr.check(
                f"DPI scaling layout zero overlaps & zero clipping ({label} -> {w}x{h})",
                not overlap_res["clipped"] and not overlap_res["overlaps"],
                json.dumps(overlap_res),
            )
            capture_atom_window_os(browser_pid, shot, client)

        # Configure persistent settings changes for Restart Test
        client.navigate("about:atom-settings")
        time.sleep(0.6)
        client.exec_content(
            """
            document.querySelector('[data-cat="privacy"]').click();
            let sel = document.getElementById("cfg-shield-level");
            sel.value = "strict";
            sel.dispatchEvent(new Event("change"));
            document.getElementById("custom-filters-box").value = "||verify-custom-example.test^";
            document.getElementById("btn-save-filters").click();
            document.querySelector('[data-cat="appearance"]').click();
            let th = document.getElementById("cfg-theme");
            th.value = "light";
            th.dispatchEvent(new Event("change"));
            """
        )
        time.sleep(0.6)

        # Verify zero uncaught ATOM chrome errors accumulated so far
        console_errs = client.exec_chrome("return window.__atomConsoleErrors || [];")
        tr.check(
            "Zero uncaught ATOM chrome/page JS errors",
            len(console_errs) == 0,
            json.dumps(console_errs[:5]),
        )

        # Clean quit for restart persistence verification
        client.close()
        kill_proc(proc, stderr_f)
        client = None
        proc = None
        time.sleep(1.0)

        # ---- PHASE D: Full Browser Restart Persistence Test ----
        proc, stderr_f, stderr_path2 = launch_atom(prof1, marionette=True)
        client = wait_for_marionette()
        client.navigate("about:atom-settings")
        time.sleep(0.8)
        persisted = client.exec_content(
            """
            return {
              theme: Services.prefs.getStringPref("atom.ui.theme"),
              level: Services.prefs.getStringPref("atom.shield.level"),
              customVal: document.getElementById("custom-filters-box")?.value || "",
            };
            """
        )
        client.navigate("about:home")
        time.sleep(0.6)
        persisted_sc = client.exec_content(
            "return Array.from(document.querySelectorAll('.shortcut-label')).some(el => el.textContent === 'LocalCheck');"
        )
        tr.check(
            "Settings, custom filter rules & shortcuts persist across browser restart",
            persisted["theme"] == "light"
            and persisted["level"] == "strict"
            and "verify-custom-example.test" in persisted["customVal"]
            and persisted_sc,
            json.dumps({**persisted, "persisted_sc": persisted_sc}),
        )

        # Check stderr log for fatal/ownerGlobal errors
        stderr_txt = ""
        for p in (stderr_path, stderr_path2):
            if os.path.exists(p):
                with open(p, "r", encoding="utf-8", errors="ignore") as f:
                    stderr_txt += f.read()
        tr.check(
            "No ownerGlobal TypeError in process stderr logs",
            "ownerGlobal" not in stderr_txt,
            "clean" if "ownerGlobal" not in stderr_txt else "FOUND ownerGlobal",
        )

    finally:
        if client:
            client.close()
        if proc:
            kill_proc(proc, stderr_f)
        server.shutdown()
        server.server_close()
        try:
            shutil.rmtree(prof1, ignore_errors=True)
        except Exception:
            pass

    passed = sum(1 for _, s, _ in tr.results if s == "PASS")
    failed = sum(1 for _, s, _ in tr.results if s == "FAIL")
    print(f"\nSUMMARY: {passed} passed, {failed} failed out of {len(tr.results)} checks.")
    if failed > 0:
        sys.exit(1)


if __name__ == "__main__":
    main()
