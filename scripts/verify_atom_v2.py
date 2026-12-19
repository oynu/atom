"""End-to-end controlled privacy, consent, popup, notification, persistence, and visual verification for ATOM."""
import ctypes
import http.server
import json
import os
import shutil
import socketserver
import subprocess
import tempfile
import threading
import time

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
ATOM_EXE = os.path.join(REPO_ROOT, "dist", "ATOM", "atom.exe")
RULES_JSON = os.path.join(
    REPO_ROOT, "browser_src", "browser", "components", "atom", "content", "rules", "atom-rules.json"
)
ARTIFACT_DIR = os.path.join(tempfile.gettempdir(), "atom-verify-v2-artifacts")


def get_sample_malware_domain() -> str:
    with open(RULES_JSON, "r", encoding="utf-8") as f:
        data = json.load(f)
    for d in data.get("malware_domains", []):
        if "." in d and len(d) < 40:
            return d
    return "00001.tk"


class TestHandler(http.server.BaseHTTPRequestHandler):
    events = {"consent": None, "popup_blocked": None, "notif_perm": None, "loaded_paths": []}
    malware_host = "00001.tk"

    def log_message(self, format, *args):
        pass

    def do_GET(self):
        path = self.path.split("?")[0]
        TestHandler.events["loaded_paths"].append(self.path)

        if path == "/test_privacy.html":
            port = self.server.server_address[1]
            html = f"""<!doctype html>
<html><head><meta charset="utf-8"><title>ATOM Privacy Fixture</title></head>
<body>
  <h1>ATOM Privacy Verification Fixture</h1>
  <img src="https://pagead2.googlesyndication.com/pagead/adview.gif" width="1" height="1" />
  <img src="https://www.google-analytics.com/collect" width="1" height="1" />
  <img src="http://{TestHandler.malware_host}/bad.gif" width="1" height="1" />
  <iframe src="http://localhost:{port}/thirdparty_cookie" width="1" height="1" style="border:0"></iframe>
  <div id="onetrust-banner-sdk" style="position:fixed;bottom:16px;right:16px;padding:16px;background:#222;color:#fff;z-index:9999;">
    <p>We use cookies.</p>
    <button id="onetrust-accept-btn-handler" onclick="fetch('/consent?choice=accepted')">Accept All</button>
    <button id="onetrust-reject-all-handler" onclick="fetch('/consent?choice=rejected')">Reject All</button>
  </div>
  <script>
    try {{
      var p = window.open('/popup.html', '_blank', 'width=320,height=240');
      fetch('/popup_check?blocked=' + ((!p || p.closed) ? '1' : '0'));
    }} catch (e) {{
      fetch('/popup_check?blocked=1');
    }}
    try {{
      fetch('/notif_check?state=' + encodeURIComponent(Notification.permission));
    }} catch (e) {{
      fetch('/notif_check?state=err');
    }}
  </script>
</body></html>"""
            body = html.encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        if path == "/thirdparty_cookie":
            body = b"<html><body>3p</body></html>"
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Set-Cookie", "atom_3p_test=1; Path=/")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        if path == "/consent":
            TestHandler.events["consent"] = "rejected" if "rejected" in self.path else "accepted"
        elif path == "/popup_check":
            TestHandler.events["popup_blocked"] = "blocked=1" in self.path
        elif path == "/notif_check":
            TestHandler.events["notif_perm"] = self.path.split("state=")[-1]

        self.send_response(200)
        self.send_header("Content-Type", "text/plain")
        self.end_headers()
        self.wfile.write(b"ok")


def kill_atoms():
    subprocess.run(["taskkill", "/F", "/IM", "atom.exe", "/T"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(0.8)


def capture_window_ps(out_name: str):
    out_path = os.path.join(ARTIFACT_DIR, out_name)
    ps = f"""
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
Add-Type 'using System; using System.Runtime.InteropServices; public class W {{
  [StructLayout(LayoutKind.Sequential)] public struct R {{ public int L,T,R2,B; }}
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdcBlt, uint nFlags);
}}'
[W]::SetProcessDpiAwarenessContext([IntPtr](-4)) | Out-Null
$pr = Get-Process -Name atom -ErrorAction SilentlyContinue | Where-Object {{ $_.MainWindowHandle -ne 0 }} | Select-Object -First 1
if (-not $pr) {{ throw "No ATOM window" }}
[W]::ShowWindow($pr.MainWindowHandle, 9) | Out-Null
Start-Sleep -Milliseconds 350
$r = New-Object W+R
[W]::GetWindowRect($pr.MainWindowHandle, [ref]$r) | Out-Null
$w = [Math]::Max(1, $r.R2 - $r.L)
$h = [Math]::Max(1, $r.B - $r.T)
$b = New-Object System.Drawing.Bitmap($w, $h)
$g = [System.Drawing.Graphics]::FromImage($b)
$hdc = $g.GetHdc()
[W]::PrintWindow($pr.MainWindowHandle, $hdc, 2) | Out-Null
$g.ReleaseHdc($hdc)
$g.Dispose()
$b.Save("{out_path}", [System.Drawing.Imaging.ImageFormat]::Png)
$b.Dispose()
Write-Output ("Saved {out_name} (" + $w + "x" + $h + ") title=" + $pr.MainWindowTitle)
"""
    res = subprocess.run(["powershell", "-NoProfile", "-Command", ps], capture_output=True, text=True)
    print(res.stdout.strip())
    if res.returncode != 0:
        print("CAPTURE ERR:", res.stderr)


def graceful_close_or_kill():
    ps = """
$pr = Get-Process -Name atom -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if ($pr) {
  $pr.CloseMainWindow() | Out-Null
  for ($i=0; $i -lt 25; $i++) {
    Start-Sleep -Milliseconds 300
    if (-not (Get-Process -Name atom -ErrorAction SilentlyContinue)) { break }
  }
}
"""
    subprocess.run(["powershell", "-NoProfile", "-Command", ps], capture_output=True, text=True)
    kill_atoms()


def run_all():
    if not os.path.isfile(ATOM_EXE):
        raise SystemExit(f"Missing packaged ATOM: {ATOM_EXE}")

    kill_atoms()
    TestHandler.malware_host = get_sample_malware_domain()
    httpd = socketserver.TCPServer(("127.0.0.1", 0), TestHandler)
    port = httpd.server_address[1]
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()
    print(f"Started local privacy fixture server on http://127.0.0.1:{port} (malware_host={TestHandler.malware_host})")

    prof = os.path.join(tempfile.gettempdir(), "atom-verify-v2-profile")
    if os.path.exists(prof):
        shutil.rmtree(prof, ignore_errors=True)
    os.makedirs(prof, exist_ok=True)

    try:
        # 1. Launch Horizontal Dark Start Page
        subprocess.Popen([ATOM_EXE, "-profile", prof], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        time.sleep(5.5)
        capture_window_ps("v2_1_start_dark.png")

        # 2. Load controlled privacy fixture + tracking param URL + real ad/tracker sites
        fixture_url = f"http://127.0.0.1:{port}/test_privacy.html"
        subprocess.Popen([ATOM_EXE, "-profile", prof, "-new-tab", fixture_url])
        time.sleep(5.0)
        subprocess.Popen([ATOM_EXE, "-profile", prof, "-new-tab", "https://example.com/?utm_source=atomv2&fbclid=xyz999"])
        time.sleep(3.5)
        subprocess.Popen([ATOM_EXE, "-profile", prof, "-new-tab", "https://adblock.turtlecute.org/"])
        time.sleep(5.0)
        subprocess.Popen([ATOM_EXE, "-profile", prof, "-new-tab", "https://www.bbc.com/"])
        time.sleep(7.0)

        # 3. Capture Privacy Dashboard, Settings Hub, Extensions Manager, Vertical Sidebar
        subprocess.Popen([ATOM_EXE, "-profile", prof, "-new-tab", "about:atom-privacy"])
        time.sleep(3.0)
        capture_window_ps("v2_2_privacy_dashboard.png")

        subprocess.Popen([ATOM_EXE, "-profile", prof, "-new-tab", "about:atom-settings"])
        time.sleep(3.0)
        capture_window_ps("v2_3_settings_hub.png")

        subprocess.Popen([ATOM_EXE, "-profile", prof, "-new-tab", "about:atom-extensions"])
        time.sleep(3.0)
        capture_window_ps("v2_4_extensions_mgr.png")

        graceful_close_or_kill()

        # Verify Vertical Sidebar layout cleanly
        vert_prof = os.path.join(tempfile.gettempdir(), "atom-verify-v2-vertical")
        if os.path.exists(vert_prof):
            shutil.rmtree(vert_prof, ignore_errors=True)
        os.makedirs(vert_prof, exist_ok=True)
        with open(os.path.join(vert_prof, "user.js"), "w", encoding="utf-8") as f:
            f.write('user_pref("sidebar.verticalTabs", true);\n')
        subprocess.Popen([ATOM_EXE, "-profile", vert_prof, "about:home"])
        time.sleep(5.0)
        capture_window_ps("v2_5_vertical_clean.png")
        graceful_close_or_kill()

        # Check shield json after controlled + live run
        shield_file = os.path.join(prof, "atom-shield.json")
        with open(shield_file, "r", encoding="utf-8") as f:
            shield_data = json.load(f)

        print("=== CONTROLLED FIXTURE RESULTS ===")
        print(json.dumps(TestHandler.events, indent=2))
        print("=== SHIELD STATS ===")
        print(json.dumps(shield_data.get("stats", {}), indent=2))

        assert TestHandler.events["consent"] == "rejected", f"Expected rejected consent, got {TestHandler.events['consent']}"
        assert TestHandler.events["popup_blocked"] is True, "Expected popup to be blocked"
        assert TestHandler.events["notif_perm"] == "denied", f"Expected notifications denied by default, got {TestHandler.events['notif_perm']}"
        st = shield_data["stats"]
        assert st["ads_blocked"] > 0, "Expected ads_blocked > 0"
        assert st["trackers_blocked"] > 0, "Expected trackers_blocked > 0"
        assert st["malware_blocked"] > 0, "Expected malware_blocked > 0"
        assert st["popups_blocked"] > 0, "Expected popups_blocked > 0"
        assert st["consent_banners"] > 0, "Expected consent_banners > 0"
        assert st["params_stripped"] > 0, "Expected params_stripped > 0"
        assert (st["third_party_cookies"] + st["cookies_blocked"]) > 0, "Expected cookie isolation/blocking > 0"
        assert not os.path.isdir(os.path.join(prof, "extensions")) or len(os.listdir(os.path.join(prof, "extensions"))) == 0, "Expected 0 extensions"

        # 4. Verify Allowlist Exception Behavior + Settings Persistence Across Restart + Light Mode
        allow_prof = os.path.join(tempfile.gettempdir(), "atom-verify-v2-allow")
        if os.path.exists(allow_prof):
            shutil.rmtree(allow_prof, ignore_errors=True)
        os.makedirs(allow_prof, exist_ok=True)
        with open(os.path.join(allow_prof, "atom-shield.json"), "w", encoding="utf-8") as f:
            json.dump({"stats": {}, "allowlist": ["127.0.0.1"]}, f)
        with open(os.path.join(allow_prof, "user.js"), "w", encoding="utf-8") as f:
            f.write('user_pref("atom.ui.theme", "light");\n')

        TestHandler.events["consent"] = None
        subprocess.Popen([ATOM_EXE, "-profile", allow_prof, f"http://127.0.0.1:{port}/test_privacy.html"])
        time.sleep(5.5)
        subprocess.Popen([ATOM_EXE, "-profile", allow_prof, "-new-tab", "about:home"])
        time.sleep(3.0)
        capture_window_ps("v2_6_start_light.png")
        graceful_close_or_kill()

        with open(os.path.join(allow_prof, "atom-shield.json"), "r", encoding="utf-8") as f:
            allow_data = json.load(f)
        print("Allowlisted 127.0.0.1 consent_banners (should be 0):", allow_data["stats"].get("consent_banners", 0))
        print("Allowlisted 127.0.0.1 ads_blocked (should be 0):", allow_data["stats"].get("ads_blocked", 0))
        assert allow_data["stats"].get("consent_banners", 0) == 0, "Allowlist failed to pause consent rejection"
        assert allow_data["stats"].get("ads_blocked", 0) == 0, "Allowlist failed to pause ad blocking"

        # Verify preference persistence on restart without user.js
        os.remove(os.path.join(allow_prof, "user.js"))
        subprocess.Popen([ATOM_EXE, "-profile", allow_prof, "about:atom-settings"])
        time.sleep(4.0)
        graceful_close_or_kill()
        with open(os.path.join(allow_prof, "prefs.js"), "r", encoding="utf-8") as f:
            prefs_text = f.read()
        assert 'user_pref("atom.ui.theme", "light")' in prefs_text, "Theme pref did not persist across restart"
        print("ALL PRIVACY, CONSENT, POPUP, NOTIFICATION, ALLOWLIST & PERSISTENCE CHECKS PASSED!")
    finally:
        kill_atoms()
        httpd.shutdown()


if __name__ == "__main__":
    run_all()
