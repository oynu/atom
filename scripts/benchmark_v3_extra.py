"""Measure ATOM v3 tab-close memory reclamation and native filter-matching overhead via Marionette."""

import ctypes
from ctypes import wintypes
import http.server
import json
import os
import shutil
import socketserver
import subprocess
import sys
import tempfile
import threading
import time

sys.path.insert(0, os.path.dirname(__file__))
from verify_atom_v3 import MarionetteClient, kill_proc, launch_atom, wait_for_marionette

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
RESULTS_JSON = os.path.join(ROOT, "docs", "benchmark-results.json")
RULES_JSON = os.path.join(
    ROOT, "browser_src", "browser", "components", "atom", "content", "rules", "atom-rules.json"
)


class PROCESS_MEMORY_COUNTERS_EX(ctypes.Structure):
    _fields_ = [
        ("cb", wintypes.DWORD),
        ("PageFaultCount", wintypes.DWORD),
        ("PeakWorkingSetSize", ctypes.c_size_t),
        ("WorkingSetSize", ctypes.c_size_t),
        ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
        ("QuotaPagedPoolUsage", ctypes.c_size_t),
        ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
        ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
        ("PagefileUsage", ctypes.c_size_t),
        ("PeakPagefileUsage", ctypes.c_size_t),
        ("PrivateUsage", ctypes.c_size_t),
    ]


class PROCESSENTRY32W(ctypes.Structure):
    _fields_ = [
        ("dwSize", wintypes.DWORD),
        ("cntUsage", wintypes.DWORD),
        ("th32ProcessID", wintypes.DWORD),
        ("th32DefaultHeapID", ctypes.POINTER(ctypes.c_ulong)),
        ("th32ModuleID", wintypes.DWORD),
        ("cntThreads", wintypes.DWORD),
        ("th32ParentProcessID", wintypes.DWORD),
        ("pcPriClassBase", ctypes.c_long),
        ("dwFlags", wintypes.DWORD),
        ("szExeFile", ctypes.c_wchar * 260),
    ]


def measure_atom_tree_mb():
    kernel32 = ctypes.windll.kernel32
    psapi = ctypes.windll.psapi
    TH32CS_SNAPPROCESS = 0x00000002
    PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
    PROCESS_VM_READ = 0x0010

    snap = kernel32.CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)
    pe = PROCESSENTRY32W()
    pe.dwSize = ctypes.sizeof(PROCESSENTRY32W)

    total_private = 0
    total_ws = 0
    count = 0
    try:
        ok = kernel32.Process32FirstW(snap, ctypes.byref(pe))
        while ok:
            if pe.szExeFile.lower() == "atom.exe":
                h = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_VM_READ, False, pe.th32ProcessID)
                if h:
                    pmc = PROCESS_MEMORY_COUNTERS_EX()
                    pmc.cb = ctypes.sizeof(PROCESS_MEMORY_COUNTERS_EX)
                    if psapi.GetProcessMemoryInfo(h, ctypes.byref(pmc), pmc.cb):
                        total_private += pmc.PrivateUsage
                        total_ws += pmc.WorkingSetSize
                        count += 1
                    kernel32.CloseHandle(h)
            ok = kernel32.Process32NextW(snap, ctypes.byref(pe))
    finally:
        kernel32.CloseHandle(snap)
    return {
        "processes": count,
        "private_mb": round(total_private / (1024 * 1024), 2),
        "working_set_mb": round(total_ws / (1024 * 1024), 2),
    }


class SimplePageHandler(http.server.BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        return

    def do_GET(self):
        payload = (
            "<!doctype html><html><head><title>ATOM Tab Bench</title></head>"
            "<body><h1>Bench Tab</h1><script>window.__arr = new Array(2000).fill('atom-bench-mem');</script>"
            + ("<p>Content block for realistic layout and DOM allocation.</p>" * 40)
            + "</body></html>"
        ).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)


def main():
    with open(RULES_JSON, "r", encoding="utf-8") as f:
        rules = json.load(f)
    ads = rules["ad_domains"][:150]
    trackers = rules["tracker_domains"][:150]
    test_urls = []
    for i in range(10000):
        m = i % 10
        if m < 3:
            test_urls.append(f"https://{ads[i % len(ads)]}/banner_{i}.js?v={i}")
        elif m < 6:
            test_urls.append(f"https://{trackers[i % len(trackers)]}/collect?id={i}")
        else:
            test_urls.append(f"https://example-clean-{i % 50}.org/assets/app_{i}.js")

    server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), SimplePageHandler)
    port = server.server_address[1]
    threading.Thread(target=server.serve_forever, daemon=True).start()

    prof = tempfile.mkdtemp(prefix="atom_v3_extra_")
    proc = None
    stderr_f = None
    client = None
    try:
        proc, stderr_f, _ = launch_atom(prof, marionette=True)
        client = wait_for_marionette()

        # 1. Native Filter-Matching Overhead (10,000 URLs)
        filter_bench = client.exec_chrome(
            """
            const { AtomShield } = ChromeUtils.importESModule("moz-src:///browser/components/atom/AtomShield.sys.mjs");
            return AtomShield.benchmarkMatch(arguments[0]);
            """,
            [test_urls],
        )

        # 2. Tab-Close Memory Reclamation (open 10 tabs -> measure -> close 10 tabs -> wait 5s -> measure)
        client.exec_chrome(
            f"""
            for (let i = 0; i < 10; i++) {{
              gBrowser.addTrustedTab("http://127.0.0.1:{port}/tab/" + i);
            }}
            """
        )
        time.sleep(4.5)
        before_close = measure_atom_tree_mb()

        client.exec_chrome(
            """
            while (gBrowser.tabs.length > 1) {
              gBrowser.removeTab(gBrowser.tabs[gBrowser.tabs.length - 1]);
            }
            """
        )
        time.sleep(5.0)
        after_close = measure_atom_tree_mb()

        reclaimed_priv = round(before_close["private_mb"] - after_close["private_mb"], 2)
        reclaimed_ws = round(before_close["working_set_mb"] - after_close["working_set_mb"], 2)
        reclamation = {
            "before_close": before_close,
            "after_close_5s": after_close,
            "reclaimed_private_mb": reclaimed_priv,
            "reclaimed_working_set_mb": reclaimed_ws,
            "reclaimed_private_pct": round((reclaimed_priv / before_close["private_mb"]) * 100, 1)
            if before_close["private_mb"] > 0
            else 0.0,
        }

        extra = {
            "filter_overhead_10k": {
                "tested": filter_bench["tested"],
                "matched": filter_bench["matched"],
                "elapsed_ms": round(filter_bench["elapsedMs"], 2),
                "per_request_us": round(filter_bench["perRequestUs"], 2),
            },
            "tab_close_reclamation": reclamation,
        }
        print(json.dumps(extra, indent=2))

        if os.path.exists(RESULTS_JSON):
            with open(RESULTS_JSON, "r", encoding="utf-8") as f:
                base = json.load(f)
        else:
            base = {}
        base.update(extra)
        with open(RESULTS_JSON, "w", encoding="utf-8") as f:
            json.dump(base, f, indent=2)
    finally:
        if client:
            client.close()
        if proc:
            kill_proc(proc, stderr_f)
        server.shutdown()
        server.server_close()
        shutil.rmtree(prof, ignore_errors=True)


if __name__ == "__main__":
    main()
