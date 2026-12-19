"""Download and compile EasyList, EasyPrivacy, Peter Lowe, URLhaus, and Phishing Army into native ATOM Gecko rules."""
import json
import os
import re
import time
import urllib.request

SOURCES = [
    ("EasyList", "https://easylist.to/easylist/easylist.txt", "ad"),
    ("EasyPrivacy", "https://easylist.to/easylist/easyprivacy.txt", "tracker"),
    (
        "Peter Lowe",
        "https://pgl.yoyo.org/adservers/serverlist.php?hostformat=hosts&showintro=0&mimetype=plaintext",
        "ad",
    ),
    (
        "URLhaus Malware",
        "https://malware-filter.gitlab.io/malware-filter/urlhaus-filter-hosts.txt",
        "malware",
    ),
    (
        "Phishing Army",
        "https://phishing.army/download/phishing_army_blocklist_extended.txt",
        "malware",
    ),
]

VIDEO_AD_DOMAINS = (
    "imasdk.googleapis.com",
    "ads.youtube.com",
    "pagead2.googlesyndication.com",
)

VIDEO_AD_URL_PATTERNS = (
    "/pagead/",
    "/api/stats/ads",
    "/ptracking",
    "/get_midroll_info",
)

VIDEO_AD_COSMETIC_SELECTORS = (
    ".video-ads",
    ".ytp-ad-module",
    ".ytp-ad-overlay-container",
    "ytd-ad-slot-renderer",
    "ytd-promoted-sparkles-web-renderer",
    "ytd-display-ad-renderer",
    "ytd-banner-promo-renderer",
)

TRACKING_PARAMS = [
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "utm_term",
    "utm_content",
    "utm_id",
    "utm_name",
    "fbclid",
    "gclid",
    "dclid",
    "msclkid",
    "mc_cid",
    "mc_eid",
    "yclid",
    "igshid",
    "igsh",
    "_hsenc",
    "_hsmi",
    "vero_conv",
    "vero_id",
    "si",
    "ref_src",
    "ref_url",
    "spm",
    "oly_anon_id",
    "oly_enc_id",
    "__s",
]

HOST_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9_-]{0,61}[a-z0-9])?)+$")
SAFE_SELECTOR_RE = re.compile(r"^[.#][A-Za-z0-9_-]{3,80}$")
REGEX_CHARS = set("\\{}()[]|+^$")


def is_valid_host(host: str) -> bool:
    if not host or len(host) > 253 or host in ("localhost", "0.0.0.0", "127.0.0.1"):
        return False
    if not any("a" <= c <= "z" for c in host):
        return False
    return bool(HOST_RE.match(host))


def deduplicate_subdomains(domains: set[str]) -> set[str]:
    """Remove subdomains when a parent domain already exists in the exact same category set."""
    kept: set[str] = set()
    for dom in domains:
        parts = dom.split(".")
        has_parent = False
        for i in range(1, len(parts) - 1):
            parent = ".".join(parts[i:])
            if parent in domains:
                has_parent = True
                break
        if not has_parent:
            kept.add(dom)
    return kept


def fetch_text(url: str, cache_path: str) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": "ATOM-Filter-Compiler/2.0"})
    with urllib.request.urlopen(req, timeout=45) as resp:
        raw = resp.read().decode("utf-8", errors="replace")
    os.makedirs(os.path.dirname(cache_path), exist_ok=True)
    with open(cache_path, "w", encoding="utf-8", newline="\n") as f:
        f.write(raw)
    return raw


def compile_all(out_json: str, out_css: str, cache_dir: str) -> dict:
    ad_domains: set[str] = set()
    tracker_domains: set[str] = set()
    malware_domains: set[str] = set()
    third_party_domains: set[str] = set()
    exception_domains: set[str] = set()
    url_patterns: set[str] = set()
    cosmetic_selectors: set[str] = set()
    active_sources: list[dict] = []

    for name, url, cat in SOURCES:
        cache_path = os.path.join(cache_dir, name.lower().replace(" ", "-") + ".txt")
        source_status = "live"
        try:
            text = fetch_text(url, cache_path)
        except Exception as exc:
            if os.path.exists(cache_path):
                with open(cache_path, "r", encoding="utf-8", errors="replace") as f:
                    text = f.read()
                source_status = "cached"
            else:
                print(f"WARN: skipped {name}: {exc}")
                continue

        target_set = (
            ad_domains
            if cat == "ad"
            else tracker_domains if cat == "tracker" else malware_domains
        )
        before_count = len(target_set)

        for raw_line in text.splitlines():
            line = raw_line.strip()
            if not line or line[0] in ("!", "[") or (line[0] == "#" and not line.startswith("##")):
                continue

            # Domain-level filter exceptions (@@||domain.com^)
            if line.startswith("@@"):
                ex_body = line[2:]
                if ex_body.startswith("||"):
                    ex_dom = ex_body[2:].split("$", 1)[0].rstrip("^").lower()
                    if "/" not in ex_dom and "*" not in ex_dom and is_valid_host(ex_dom):
                        if "$" not in ex_body or "document" in ex_body or "elemhide" not in ex_body:
                            exception_domains.add(ex_dom)
                continue

            # Generic cosmetic hiding rules (e.g. ##.ad-banner or ###sponsor-box)
            if line.startswith("##") and not line.startswith("##+js"):
                sel = line[2:].strip()
                if SAFE_SELECTOR_RE.match(sel) and len(cosmetic_selectors) < 2500:
                    cosmetic_selectors.add(sel)
                continue
            if "##" in line or "#@#" in line or "#?#" in line:
                continue

            # Hosts format
            if line.startswith("0.0.0.0") or line.startswith("127.0.0.1"):
                parts = line.split()
                if len(parts) >= 2:
                    host = parts[1].split("#")[0].strip().lower()
                    if host.startswith("www."):
                        host = host[4:]
                    if is_valid_host(host):
                        target_set.add(host)
                continue

            # ABP domain rule: ||domain.com^ or ||domain.com^$third-party
            if line.startswith("||"):
                body = line[2:]
                opts = ""
                if "$" in body:
                    body, opts = body.split("$", 1)
                if any(bad in opts for bad in ("domain=", "csp=", "removeparam=")):
                    continue
                is_3p = "third-party" in [o.strip().lower() for o in opts.split(",")]
                dom = body[:-1].lower() if body.endswith("^") else body.lower()
                if "/" not in dom and "*" not in dom and is_valid_host(dom):
                    target_set.add(dom)
                    if is_3p:
                        third_party_domains.add(dom)
                continue

            # Bare hostname list format (e.g. Phishing Army)
            if " " not in line and "/" not in line and "*" not in line and "." in line and "$" not in line:
                host = line.lower()
                if host.startswith("www."):
                    host = host[4:]
                if is_valid_host(host):
                    target_set.add(host)
                continue

            # Literal path patterns only (reject regex lines like /.../.../ or escaped chars)
            if (
                line.startswith("/")
                and not (line.endswith("/") and len(line) > 2)
                and "*" not in line
                and not any(ch in REGEX_CHARS for ch in line)
                and 14 <= len(line) <= 96
                and len(url_patterns) < 4000
            ):
                url_patterns.add(line)

        active_sources.append({
            "name": name,
            "category": cat,
            "status": source_status,
            "rules": max(0, len(target_set) - before_count),
        })

    for dom in VIDEO_AD_DOMAINS:
        ad_domains.add(dom)
    for safe in ("googlevideo.com", "github.com", "wikipedia.org", "youtube.com", "mozilla.org"):
        ad_domains.discard(safe)
        tracker_domains.discard(safe)
        malware_domains.discard(safe)
    for pat in VIDEO_AD_URL_PATTERNS:
        url_patterns.add(pat)
    for sel in VIDEO_AD_COSMETIC_SELECTORS:
        cosmetic_selectors.add(sel)

    # Deduplicate redundant subdomains while keeping third-party constraints accurate
    ad_domains = deduplicate_subdomains(ad_domains - exception_domains)
    tracker_domains = deduplicate_subdomains(tracker_domains - exception_domains)
    malware_domains = deduplicate_subdomains(malware_domains)
    third_party_domains = third_party_domains & (ad_domains | tracker_domains)

    now_epoch = int(time.time())
    meta = {
        "updated_at_epoch": now_epoch,
        "ad_domains_count": len(ad_domains),
        "tracker_domains_count": len(tracker_domains),
        "malware_domains_count": len(malware_domains),
        "third_party_domains_count": len(third_party_domains),
        "exception_domains_count": len(exception_domains),
        "url_patterns_count": len(url_patterns),
        "cosmetic_selectors_count": len(cosmetic_selectors),
        "sources": active_sources,
    }
    bundle = {
        "meta": meta,
        "ad_domains": sorted(ad_domains),
        "tracker_domains": sorted(tracker_domains),
        "malware_domains": sorted(malware_domains),
        "third_party_domains": sorted(third_party_domains),
        "exception_domains": sorted(exception_domains),
        "url_patterns": sorted(url_patterns),
        "tracking_params": TRACKING_PARAMS,
    }

    os.makedirs(os.path.dirname(out_json), exist_ok=True)
    with open(out_json, "w", encoding="utf-8", newline="\n") as f:
        json.dump(bundle, f, separators=(",", ":"))

    # Compact cosmetic CSS sheet batched into chunks of 80 selectors per rule
    sels = sorted(cosmetic_selectors)
    css_lines = ["/* ATOM Built-in Cosmetic Ad Hiding Rules */"]
    for i in range(0, len(sels), 80):
        chunk = ", ".join(sels[i : i + 80])
        css_lines.append(f"{chunk} {{ display: none !important; }}")
    os.makedirs(os.path.dirname(out_css), exist_ok=True)
    with open(out_css, "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(css_lines) + "\n")

    return meta


if __name__ == "__main__":
    root = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
    rules_dir = os.path.join(root, "browser_src", "browser", "components", "atom", "content", "rules")
    meta = compile_all(
        os.path.join(rules_dir, "atom-rules.json"),
        os.path.join(rules_dir, "atom-cosmetic.css"),
        os.path.join(root, "build", "filter-cache"),
    )
    print(json.dumps(meta, indent=2))
