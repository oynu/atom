"""Real hardware performance & privacy benchmark suite for packaged ATOM Browser."""
import ctypes
from ctypes import wintypes
import json
import os
import platform
import shutil
import subprocess
import time

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
ATOM_EXE = os.path.join(REPO_ROOT, "dist", "ATOM", "atom.exe")
BENCH_PROFILE = os.path.join(os.environ.get("TEMP", r"C:\Temp"), "atom-bench-profile")
BASELINE_PROFILE = os.path.join(os.environ.get("TEMP", r"C:\Temp"), "atom-bench-baseline")

TEST_URLS = [
    "https://example.com/?utm_source=bench&fbclid=atom123",
    "https://www.wikipedia.org/",
    "https://developer.mozilla.org/en-US/",
    "https://news.ycombinator.com/",
    "https://github.com/explore",
    "https://www.bbc.com/",
    "https://www.cnn.com/",
    "https://www.nytimes.com/",
    "https://www.reddit.com/",
    "https://stackoverflow.com/",
    "https://www.iana.org/domains/reserved",
    "https://www.python.org/",
    "https://www.rust-lang.org/",
    "https://www.mozilla.org/",
    "https://coveryourtracks.eff.org/",
    "https://adblock.turtlecute.org/",
    "https://httpbin.org/html",
    "https://www.w3.org/",
    "https://duckduckgo.com/",
    "https://www.cloudflare.com/",
]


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


class FILETIME(ctypes.Structure):
    _fields_ = [("dwLowDateTime", wintypes.DWORD), ("dwHighDateTime", wintypes.DWORD)]


kernel32 = ctypes.windll.kernel32
psapi = ctypes.windll.psapi
PROCESS_QUERY_INFORMATION = 0x0400
PROCESS_VM_READ = 0x0010


def ft_to_sec(ft: FILETIME) -> float:
    val = (ft.dwHighDateTime << 32) | ft.dwLowDateTime
    return val / 10_000_000.0


def kill_atoms() -> None:
    subprocess.run(
        ["taskkill", "/F", "/IM", "atom.exe", "/T"],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    time.sleep(0.8)


def list_atom_pids() -> list[int]:
    out = subprocess.check_output(
        ["tasklist", "/FI", "IMAGENAME eq atom.exe", "/FO", "CSV", "/NH"],
        text=True,
        errors="ignore",
    )
    pids = []
    for line in out.strip().splitlines():
        parts = [p.strip('"') for p in line.split(",")]
        if len(parts) >= 2 and parts[0].lower() == "atom.exe":
            try:
                pids.append(int(parts[1]))
            except ValueError:
                pass
    return pids


def sample_atom_resources() -> dict:
    pids = list_atom_pids()
    total_ws = 0
    total_priv = 0
    cpu_times = {}
    for pid in pids:
        h = kernel32.OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, False, pid)
        if not h:
            continue
        try:
            pmc = PROCESS_MEMORY_COUNTERS_EX()
            pmc.cb = ctypes.sizeof(PROCESS_MEMORY_COUNTERS_EX)
            if psapi.GetProcessMemoryInfo(h, ctypes.byref(pmc), pmc.cb):
                total_ws += pmc.WorkingSetSize
                total_priv += pmc.PrivateUsage
            c, e, k, u = FILETIME(), FILETIME(), FILETIME(), FILETIME()
            if kernel32.GetProcessTimes(h, ctypes.byref(c), ctypes.byref(e), ctypes.byref(k), ctypes.byref(u)):
                cpu_times[pid] = ft_to_sec(k) + ft_to_sec(u)
        finally:
            kernel32.CloseHandle(h)
    return {
        "process_count": len(pids),
        "ws_mb": round(total_ws / (1024 * 1024), 2),
        "private_mb": round(total_priv / (1024 * 1024), 2),
        "cpu_times": cpu_times,
    }


def measure_cpu_window(duration_s: float = 4.0) -> dict:
    s1 = sample_atom_resources()
    t1 = time.perf_counter()
    time.sleep(duration_s)
    s2 = sample_atom_resources()
    dt = max(0.01, time.perf_counter() - t1)
    delta_cpu = 0.0
    for pid, end_t in s2["cpu_times"].items():
        start_t = s1["cpu_times"].get(pid, end_t)
        if end_t >= start_t:
            delta_cpu += end_t - start_t
    cores = os.cpu_count() or 1
    cpu_pct = round((delta_cpu / (dt * cores)) * 100.0, 2)
    return {
        "process_count": s2["process_count"],
        "ws_mb": s2["ws_mb"],
        "private_mb": s2["private_mb"],
        "cpu_pct": cpu_pct,
    }


def has_visible_atom_window() -> bool:
    ps = (
        '(Get-Process -Name atom -ErrorAction SilentlyContinue | '
        'Where-Object { $_.MainWindowHandle -ne 0 }).Count'
    )
    res = subprocess.run(["powershell", "-NoProfile", "-Command", ps], capture_output=True, text=True)
    try:
        return int(res.stdout.strip() or "0") > 0
    except ValueError:
        return False


def launch_and_time(profile_dir: str, extra_args: list[str] | None = None) -> float:
    t0 = time.perf_counter()
    args = [ATOM_EXE, "-profile", profile_dir]
    if extra_args:
        args.extend(extra_args)
    subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    deadline = t0 + 30.0
    while time.perf_counter() < deadline:
        if has_visible_atom_window():
            return round((time.perf_counter() - t0) * 1000.0, 1)
        time.sleep(0.05)
    raise RuntimeError("Timed out waiting for ATOM window")


def open_tabs(profile_dir: str, urls: list[str]) -> None:
    for u in urls:
        subprocess.Popen(
            [ATOM_EXE, "-profile", profile_dir, "-new-tab", u],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        time.sleep(0.45)


def get_system_info() -> dict:
    ps = (
        "$cs = Get-CimInstance Win32_ComputerSystem; "
        "$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1; "
        "$os = Get-CimInstance Win32_OperatingSystem; "
        "@{cpu=$cpu.Name.Trim(); cores=$cpu.NumberOfCores; logical=$cpu.NumberOfLogicalProcessors; "
        "ram_gb=[math]::Round($cs.TotalPhysicalMemory/1GB,2); os=$os.Caption; build=$os.BuildNumber} | ConvertTo-Json -Compress"
    )
    res = subprocess.check_output(["powershell", "-NoProfile", "-Command", ps], text=True)
    return json.loads(res.strip())


def run_benchmark() -> dict:
    if not os.path.isfile(ATOM_EXE):
        raise SystemExit(f"Packaged binary not found: {ATOM_EXE}")

    sys_info = get_system_info()
    results = {"system": sys_info, "binary": ATOM_EXE, "measurements": {}}

    # 1. Cold & Warm Startup
    kill_atoms()
    if os.path.exists(BENCH_PROFILE):
        shutil.rmtree(BENCH_PROFILE, ignore_errors=True)
    os.makedirs(BENCH_PROFILE, exist_ok=True)
    with open(os.path.join(BENCH_PROFILE, "user.js"), "w", encoding="utf-8") as f:
        f.write('user_pref("atom.tabs.suspendMinutes", 1);\n')

    cold_ms = launch_and_time(BENCH_PROFILE)
    time.sleep(15.0)
    idle_stats = measure_cpu_window(5.0)
    results["measurements"]["cold_startup_ms"] = cold_ms
    results["measurements"]["idle_about_home"] = idle_stats

    kill_atoms()
    warm_ms = launch_and_time(BENCH_PROFILE)
    time.sleep(6.0)
    results["measurements"]["warm_startup_ms"] = warm_ms

    # 2. Multi-tab 5, 10, 20 tabs (Shield ON)
    print("Opening first 5 tabs...")
    open_tabs(BENCH_PROFILE, TEST_URLS[:5])
    time.sleep(10.0)
    results["measurements"]["tabs_5"] = measure_cpu_window(4.0)

    print("Opening next 5 tabs (total 10)...")
    open_tabs(BENCH_PROFILE, TEST_URLS[5:10])
    time.sleep(12.0)
    results["measurements"]["tabs_10_pre_suspend"] = measure_cpu_window(4.0)

    # Wait 130s for background-tab auto-suspender (suspendMinutes=1, 60s repeating slack timer)
    print("Waiting 130s for AtomTabSuspender (1 min threshold) on 10 tabs...")
    time.sleep(130.0)
    results["measurements"]["tabs_10_post_suspend"] = measure_cpu_window(4.0)

    print("Opening 10 more tabs (total 20)...")
    open_tabs(BENCH_PROFILE, TEST_URLS[10:20])
    time.sleep(14.0)
    results["measurements"]["tabs_20"] = measure_cpu_window(4.0)

    time.sleep(3.0)
    kill_atoms()
    shield_path = os.path.join(BENCH_PROFILE, "atom-shield.json")
    ext_dir = os.path.join(BENCH_PROFILE, "extensions")
    shield_stats = {}
    if os.path.isfile(shield_path):
        with open(shield_path, "r", encoding="utf-8") as f:
            shield_stats = json.load(f).get("stats", {})
    results["measurements"]["shield_20_tabs"] = {
        "extensions_installed": len(os.listdir(ext_dir)) if os.path.isdir(ext_dir) else 0,
        "ads_blocked": shield_stats.get("ads_blocked", 0),
        "trackers_blocked": shield_stats.get("trackers_blocked", 0),
        "cookies_blocked": shield_stats.get("cookies_blocked", 0),
        "third_party_cookies": shield_stats.get("third_party_cookies", 0),
        "popups_blocked": shield_stats.get("popups_blocked", 0),
        "malware_blocked": shield_stats.get("malware_blocked", 0),
        "consent_banners": shield_stats.get("consent_banners", 0),
        "params_stripped": shield_stats.get("params_stripped", 0),
        "tabs_suspended": shield_stats.get("tabs_suspended", 0),
    }

    # 3. Equivalent Baseline Comparison (same Gecko build with ATOM Shield & Tab Suspender disabled + Standard ETP)
    if os.path.exists(BASELINE_PROFILE):
        shutil.rmtree(BASELINE_PROFILE, ignore_errors=True)
    os.makedirs(BASELINE_PROFILE, exist_ok=True)
    with open(os.path.join(BASELINE_PROFILE, "user.js"), "w", encoding="utf-8") as f:
        f.write(
            'user_pref("atom.shield.enabled", false);\n'
            'user_pref("atom.shield.cosmeticEnabled", false);\n'
            'user_pref("atom.shield.stripParams", false);\n'
            'user_pref("atom.tabs.suspendEnabled", false);\n'
            'user_pref("browser.contentblocking.category", "standard");\n'
            'user_pref("dom.ipc.processPrelaunch.fission.number", 3);\n'
            'user_pref("privacy.trackingprotection.enabled", false);\n'
        )
    print("Running baseline 10-tab comparison (Shield OFF, Suspender OFF, Prelaunch 3)...")
    base_start = launch_and_time(BASELINE_PROFILE)
    time.sleep(6.0)
    base_idle = measure_cpu_window(4.0)
    open_tabs(BASELINE_PROFILE, TEST_URLS[:10])
    time.sleep(14.0)
    base_10 = measure_cpu_window(4.0)
    kill_atoms()

    results["measurements"]["baseline_unshielded"] = {
        "startup_ms": base_start,
        "idle": base_idle,
        "tabs_10": base_10,
    }

    out_json = os.path.join(REPO_ROOT, "docs", "benchmark-results.json")
    os.makedirs(os.path.dirname(out_json), exist_ok=True)
    with open(out_json, "w", encoding="utf-8") as f:
        json.dump(results, f, indent=2)
    print(json.dumps(results, indent=2))
    return results


if __name__ == "__main__":
    run_benchmark()
