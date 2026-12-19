# ATOM Browser

**ATOM** is an independent, privacy-first Windows desktop web browser powered by the genuine **Mozilla Gecko (`153.9.0esr`)** rendering engine with a **Cosmic Minimalism** visual identity, integrated native protections (**ATOM Shield**), automatic cookie consent rejection, real optional WireGuard / Windows VPN integration, and zero Firefox branding or telemetry bloat.

## Key Capabilities

- **Genuine Standalone Gecko (`153.9.0esr`) Build:** Compiles directly to `dist/ATOM/atom.exe` and NSIS Windows installer `ATOM-Setup-Win64.exe` (available via GitHub Releases) without requiring Firefox to be installed.
- **Cosmic Minimalism & Liquid Glass UI:** Obsidian (`#08090C`), Graphite (`#141518`), and Silver (`#D7D9DE`) palette, bundled `ATOM Inter` typography, celestial orbital branding, slim horizontal tabs (with optional collapsible vertical sidebar), and anchored translucent popovers.
- **Native Zero-Extension Privacy (`ATOM Shield`):**
  - Compiled EasyList (`54,348` ad domains), EasyPrivacy (`47,437` tracker domains), URLhaus Malware & Phishing Army (`129,436` threat domains), `366` exception domains, `1,662` URL patterns, `2,507` cosmetic selectors, custom user filters (`atom-custom-filters.txt`), and automatic idle (>72h) filter updates.
  - **Total Cookie Protection** (`cookieBehavior = 5`), bounce tracking protection, HTTPS-Only mode, URL tracking parameter stripping, and Gecko Safe Browsing.
  - **Automatic Cookie Consent Rejection** supporting 22+ CMPs + Shadow DOM roots in reject-only mode, distinguishing verified rejections from unresolved `"Manual"` banners.
  - **Private Browsing & Sanitized Inspector:** Events in private windows never persist to `atom-shield.json`, and blocked logs strip query strings/tokens.
- **Complete Internal Experience:**
  - Minimal Start Page (`about:home` / `about:newtab`) with customizable shortcuts, nebula backgrounds, brightness/blur controls, and minimal mode.
  - Integrated Privacy Dashboard (`about:atom-privacy`) with Blocked Activity Inspector.
  - Two-column 10-category Settings hub (`about:atom-settings`), Extensions Manager (`about:atom-extensions`), and Downloads Manager (`about:atom-downloads`) with truthful reputation status.
- **Real OS VPN Support (`AtomVpn`):** Integrates WireGuard for Windows and Windows native RAS (`rasdial`) with WebRTC leak protection and kill-switch support, reporting an honest `Setup required` state when unconfigured.

## Documentation & Verification

- **Architecture:** [ARCHITECTURE.md](docs/ARCHITECTURE.md)
- **Network Transparency, Security & ESR Maintenance:** [NETWORK_AND_SECURITY.md](docs/NETWORK_AND_SECURITY.md)
- **Measured Benchmarks:** [BENCHMARKS.md](docs/BENCHMARKS.md)
- **Third-Party & Asset Licenses:** [LICENSES.md](docs/LICENSES.md)
- **End-to-End Verification Suite:** [verify_atom_v3.py](scripts/verify_atom_v3.py) (`34/34` checks passing against packaged `dist\ATOM\atom.exe`)
