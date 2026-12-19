# ATOM Browser Hardware Benchmarks

Measured on real packaged Windows 11 x64 binaries (`dist\ATOM\atom.exe`) using [benchmark_atom.py](../scripts/benchmark_atom.py) and [benchmark_v3_extra.py](../scripts/benchmark_v3_extra.py).

## Hardware & OS Environment

- **CPU:** Intel(R) Core(TM) Ultra 7 255H (16 cores / 16 logical processors)
- **RAM:** 31.4 GiB
- **OS:** Microsoft Windows 11 Pro (Build 26300)
- **Architecture:** Fission site isolation and Gecko sandboxing kept fully enabled across all runs.

---

## Measured Comparison: Baseline (v2) vs. Complete Overhaul (v3) & Unshielded Gecko

| Metric | v2 Baseline | v3 Complete Overhaul | Unshielded Baseline (Shield Off, Suspender Off, Prelaunch 3) |
|---|---|---|---|
| **Cold startup** | 816.6 ms | **803.2 ms** | 817.9 ms |
| **Warm startup** | 1,141.6 ms | **1,087.2 ms** | — |
| **Idle (`about:home`)** | 7 procs · 589.75 MB private (682.87 MB WS) · 0.08% CPU | 7 procs · 804.88 MB private (729.03 MB WS) · **0.06% CPU** | 10 procs · 884.09 MB private (853.39 MB WS) · 0.19% CPU |
| **5 live tabs** | 14 procs · 1,194.61 MB private (1,427.98 MB WS) · 0.24% CPU | 14 procs · 1,403.57 MB private (1,616.2 MB WS) · 3.02% CPU | — |
| **10 live tabs (pre-suspend)** | 22 procs · 2,740.8 MB private (3,253.23 MB WS) · 15.68% CPU | 24 procs · 2,623.18 MB private (3,178.56 MB WS) · **1.99% CPU** | 28 procs · 2,628.91 MB private (3,309.36 MB WS) · 5.74% CPU |
| **10 tabs (post-suspend, 60s threshold)** | 9 procs · 974.54 MB private (1,076.2 MB WS) · 0.14% CPU | 10 procs · 1,031.19 MB private (1,191.46 MB WS) · **0.0% CPU** | — |
| **20 live tabs (with suspension)** | 18 procs · 1,676.2 MB private (1,973.73 MB WS) · 1.54% CPU | 19 procs · 1,763.67 MB private (2,093.29 MB WS) · **1.31% CPU** | — |

---

## v3 Additional Measurements

- **10-tab suspension savings:** Private memory dropped from `2,623.18 MB` (24 processes) to `1,031.19 MB` (10 processes) with **0.0% idle CPU** (**1,591.99 MB** / 60.7% private RAM saved).
- **Tab-close memory reclamation (debounced `heap-minimize`):** Opening 10 local benchmark tabs measured `1,099.38 MB` private (`1,096.79 MB` WS, 12 processes); 5 seconds after closing all 10 tabs, memory dropped to `591.31 MB` private (`716.78 MB` WS, 8 processes) — reclaiming **508.07 MB private RAM (46.2%)** and **380.01 MB working set**.
- **Native filter-engine matching overhead (`AtomShield.benchmarkMatch`):** Evaluating `10,000` test URLs (`6,000` ad/tracker matches + `4,000` clean URLs) against `54,348` ad domains, `47,437` tracker domains, `129,436` malware domains, `366` exception domains, and `1,662` URL patterns completed in **91.58 ms total (`9.16 µs` per request)**.
- **Real protection events across 20 live websites (0 extensions installed):**
  - `96` ads blocked *(v2's pre-deduplication retry loop inflated this figure to `157,453`; v3's 1000ms per-tab/per-path deduplication reports real unique blocks)*
  - `72` trackers blocked
  - `10` third-party cookies isolated
  - `5` cookie consent banners automatically rejected
  - `1` tracking URL parameter stripped
  - `10` background tabs suspended

Raw machine-readable data: [benchmark-results.json](benchmark-results.json) (and archived v2 baseline: [benchmark-results-v2.json](benchmark-results-v2.json)).
