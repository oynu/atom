/* ATOM Privacy Dashboard & Blocked Activity Inspector Controller */
(function () {
  "use strict";

  const { AtomShield } = ChromeUtils.importESModule(
    "moz-src:///browser/components/atom/AtomShield.sys.mjs"
  );
  const { toast } = window.AtomPageShared;

  const CATEGORY_INFO = {
    ad: {
      title: "Ads blocked",
      text: "Network requests to ad servers, video ad endpoints, and display ad scripts blocked before loading.",
    },
    tracker: {
      title: "Trackers blocked",
      text: "Cross-site analytics, tracking scripts, fingerprinting attempts, and cryptominers blocked natively.",
    },
    cookie: {
      title: "Cookies blocked",
      text: "Unwanted tracking cookies rejected by ATOM privacy rules and cookie policies.",
    },
    third_party_cookie: {
      title: "Third-party cookies isolated",
      text: "Cross-site cookies partitioned per website by Gecko Total Cookie Protection so trackers cannot follow you across sites.",
    },
    popup: {
      title: "Pop-ups & redirects prevented",
      text: "Unwanted pop-up windows and automatic advertising redirects stopped before opening.",
    },
    malware: {
      title: "Malicious & phishing requests blocked",
      text: "Requests to known phishing or malware domains cancelled automatically using Phishing Army and URLhaus rules.",
    },
    consent: {
      title: "Cookie consent banners rejected",
      text: "Cookie notices automatically rejected or set to essential-only via Gecko's Cookie Banner service and ATOM Consent Engine.",
    },
  };

  let activeRange = "today"; // today | 7d | 30d | all
  let activeCategory = "";
  let searchFilter = "";

  function renderGraph(snap) {
    let wrap = document.getElementById("timeline-bars");
    wrap.textContent = "";

    let series =
      activeRange === "today" && (snap.stats?.timeline || []).length > 0
        ? (snap.stats.timeline || []).slice(-14).map(b => ({
            label: (b.hour || "").slice(-2) + "h",
            title: `${b.hour}: ${b.total} events`,
            total: b.total || 0,
          }))
        : (snap.stats?.daily_series || []).map(d => ({
            label: (d.date || "").slice(5),
            title: `${d.date}: ${d.total} events`,
            total: d.total || 0,
          }));

    document.getElementById("graph-sub").textContent =
      activeRange === "today"
        ? "Hourly protection events today."
        : "Daily protection events (last 14 days).";

    let totalEvents = series.reduce((sum, b) => sum + b.total, 0);
    document.getElementById("timeline-summary").textContent = `${totalEvents.toLocaleString()} events`;

    if (totalEvents === 0) {
      let empty = document.createElement("div");
      empty.className = "section-sub";
      empty.style.margin = "auto 0";
      empty.textContent = "Browse websites to observe real protection events here.";
      wrap.appendChild(empty);
      return;
    }

    let maxVal = Math.max(1, ...series.map(b => b.total));
    for (let b of series) {
      let col = document.createElement("div");
      col.className = "t-col";
      col.title = b.title;
      let bar = document.createElement("div");
      bar.className = "t-bar";
      let px = b.total > 0 ? Math.max(6, Math.round((b.total / maxVal) * 62)) : 3;
      bar.style.height = px + "px";
      bar.style.opacity = b.total > 0 ? "0.85" : "0.18";
      let lbl = document.createElement("span");
      lbl.className = "t-lbl mono";
      lbl.textContent = b.label;
      col.appendChild(bar);
      col.appendChild(lbl);
      wrap.appendChild(col);
    }
  }

  function renderBreakdown(viewStats) {
    let bar = document.getElementById("breakdown-bar");
    bar.textContent = "";
    let segments = [
      { key: "ads_blocked", label: "Ads", color: "#F5F5F7" },
      { key: "trackers_blocked", label: "Trackers", color: "#B8BCC4" },
      { key: "cookies_blocked", label: "Cookies", color: "#8C9099" },
      { key: "third_party_cookies", label: "Isolated Cookies", color: "#686B73" },
      { key: "consent_banners", label: "Consent", color: "#4D5057" },
      { key: "popups_blocked", label: "Pop-ups", color: "#34D399" },
      { key: "malware_blocked", label: "Threats", color: "#F87171" },
    ];
    let total = segments.reduce((s, seg) => s + (viewStats[seg.key] || 0), 0);
    if (total === 0) return;
    for (let seg of segments) {
      let val = viewStats[seg.key] || 0;
      if (!val) continue;
      let div = document.createElement("div");
      div.style.width = ((val / total) * 100).toFixed(2) + "%";
      div.style.background = seg.color;
      div.title = `${seg.label}: ${val.toLocaleString()}`;
      bar.appendChild(div);
    }
  }

  function renderPerSite(bySite, allowlistSet) {
    let tbody = document.getElementById("site-table-body");
    tbody.textContent = "";
    let entries = Object.entries(bySite || {})
      .sort((a, b) => (b[1]?.total || 0) - (a[1]?.total || 0))
      .slice(0, 20);

    if (entries.length === 0) {
      let tr = document.createElement("tr");
      let td = document.createElement("td");
      td.colSpan = 4;
      td.style.color = "var(--text-muted)";
      td.textContent = "No per-website statistics recorded yet.";
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    for (let [host, data] of entries) {
      let tr = document.createElement("tr");
      let tdHost = document.createElement("td");
      tdHost.className = "mono";
      tdHost.textContent = host;

      let tdTot = document.createElement("td");
      tdTot.className = "mono";
      tdTot.textContent = (data.total || 0).toLocaleString();

      let tdBrk = document.createElement("td");
      tdBrk.style.color = "var(--text-muted)";
      let parts = [];
      if (data.ad) parts.push(`${data.ad} ads`);
      if (data.tracker) parts.push(`${data.tracker} trackers`);
      if (data.cookie || data.third_party_cookie) {
        parts.push(`${(data.cookie || 0) + (data.third_party_cookie || 0)} cookies`);
      }
      if (data.popup) parts.push(`${data.popup} pop-ups`);
      if (data.consent) parts.push(`${data.consent} consent`);
      if (data.malware) parts.push(`${data.malware} threats`);
      tdBrk.textContent = parts.join(" · ") || "-";

      let tdAct = document.createElement("td");
      let btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn";
      btn.style.minHeight = "28px";
      btn.style.padding = "4px 10px";
      let paused = allowlistSet.has(host);
      btn.textContent = paused ? "Resume" : "Pause";
      btn.addEventListener("click", () => {
        AtomShield.toggleSite(host);
        toast(paused ? `Resumed protection on ${host}` : `Paused protection on ${host}`);
        render();
      });
      tdAct.appendChild(btn);

      tr.appendChild(tdHost);
      tr.appendChild(tdTot);
      tr.appendChild(tdBrk);
      tr.appendChild(tdAct);
      tbody.appendChild(tr);
    }
  }

  function render() {
    window.AtomPageShared.applyTheme();
    let snap = AtomShield.getSnapshot();
    let st = snap.stats || {};
    let viewStats =
      activeRange === "today"
        ? st.today || {}
        : activeRange === "7d"
          ? st.last_7d || {}
          : activeRange === "30d"
            ? st.last_30d || {}
            : st;

    document.getElementById("toggle-master-shield").checked = snap.enabled;
    document.getElementById("toggle-record-history").checked = snap.recordDetailedHistory;

    let badgeEl = document.getElementById("overall-badge");
    badgeEl.textContent = "";
    let dot = document.createElement("span");
    dot.className = snap.killSwitchEngaged
      ? "status-dot danger"
      : snap.enabled
        ? "status-dot on"
        : "status-dot";
    let bTxt = document.createElement("span");
    bTxt.textContent = snap.killSwitchEngaged
      ? "VPN Kill-Switch Active"
      : snap.enabled
        ? "Protection Active"
        : "Shield Paused";
    badgeEl.appendChild(dot);
    badgeEl.appendChild(bTxt);

    document.getElementById("m-ads").textContent = (viewStats.ads_blocked || 0).toLocaleString();
    document.getElementById("m-trackers").textContent = (viewStats.trackers_blocked || 0).toLocaleString();
    document.getElementById("m-cookies").textContent = (viewStats.cookies_blocked || 0).toLocaleString();
    document.getElementById("m-3pcookies").textContent = (viewStats.third_party_cookies || 0).toLocaleString();
    document.getElementById("m-popups").textContent = (viewStats.popups_blocked || 0).toLocaleString();
    document.getElementById("m-malware").textContent = (viewStats.malware_blocked || 0).toLocaleString();
    document.getElementById("m-consent").textContent = (viewStats.consent_banners || 0).toLocaleString();

    document.querySelectorAll(".metric-card").forEach(card => {
      card.classList.toggle("selected", card.getAttribute("data-cat") === activeCategory);
    });

    let expBar = document.getElementById("explain-bar");
    if (activeCategory && CATEGORY_INFO[activeCategory]) {
      document.getElementById("explain-title").textContent = CATEGORY_INFO[activeCategory].title;
      document.getElementById("explain-text").textContent = CATEGORY_INFO[activeCategory].text;
      expBar.classList.add("open");
    } else {
      expBar.classList.remove("open");
    }

    renderGraph(snap);
    renderBreakdown(viewStats);

    let allowlistSet = new Set(snap.allowlist || []);
    let tagsEl = document.getElementById("allowlist-tags");
    tagsEl.textContent = "";
    if (!snap.allowlist || snap.allowlist.length === 0) {
      let empty = document.createElement("span");
      empty.className = "section-sub";
      empty.textContent = "No paused sites. All websites are protected.";
      tagsEl.appendChild(empty);
    } else {
      for (let site of snap.allowlist) {
        let tag = document.createElement("span");
        tag.className = "tag mono";
        let sp = document.createElement("span");
        sp.textContent = site;
        let btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = "×";
        btn.title = "Resume protection";
        btn.addEventListener("click", () => {
          AtomShield.removeAllowlistSite(site);
          toast("Resumed protection on " + site);
          render();
        });
        tag.appendChild(sp);
        tag.appendChild(btn);
        tagsEl.appendChild(tag);
      }
    }

    renderPerSite(st.by_site, allowlistSet);

    let meta = snap.meta || {};
    document.getElementById("filter-meta-text").textContent =
      `${(meta.ad_domains_count || 0).toLocaleString()} ad domains · ${(meta.tracker_domains_count || 0).toLocaleString()} tracker domains · ${(meta.malware_domains_count || 0).toLocaleString()} threat domains · ${(meta.exception_domains_count || 0).toLocaleString()} exceptions · ${(meta.cosmetic_selectors_count || 0).toLocaleString()} cosmetic rules`;

    let httpsOn = Services.prefs.getBoolPref("dom.security.https_only_mode", true);
    let tcpOn = Services.prefs.getIntPref("network.cookie.cookieBehavior", 5) === 5;
    let consentOn = Services.prefs.getBoolPref("atom.consent.autoReject", true);
    document.getElementById("badge-level").textContent =
      "Level: " + (snap.level || "standard").replace(/^\w/, c => c.toUpperCase());
    document.getElementById("badge-https").textContent = "HTTPS-Only: " + (httpsOn ? "Active" : "Off");
    document.getElementById("badge-tcp").textContent = "Cookie Isolation: " + (tcpOn ? "Active" : "Off");
    document.getElementById("badge-consent").textContent =
      "Consent Reject: " + (consentOn ? "Active" : "Off");
    document.getElementById("badge-params").textContent = `${(viewStats.params_stripped || 0).toLocaleString()} Params Stripped`;
    document.getElementById("badge-updated").textContent = meta.updated_at_epoch
      ? "Updated: " + new Date(meta.updated_at_epoch * 1000).toLocaleDateString()
      : "Updated: Built-in";

    let tbody = document.getElementById("blocked-feed");
    tbody.textContent = "";
    let q = searchFilter.toLowerCase();
    let recent = (st.recent_blocked || []).filter(ev => {
      if (activeCategory && ev.category !== activeCategory) return false;
      if (!q) return true;
      return (
        String(ev.domain || "").toLowerCase().includes(q) ||
        String(ev.page_host || "").toLowerCase().includes(q) ||
        String(ev.description || "").toLowerCase().includes(q)
      );
    });

    if (recent.length === 0) {
      let tr = document.createElement("tr");
      let td = document.createElement("td");
      td.colSpan = 5;
      td.style.color = "var(--text-muted)";
      td.textContent = !snap.recordDetailedHistory
        ? "Detailed activity history is disabled."
        : "No matching protection events recorded yet.";
      tr.appendChild(td);
      tbody.appendChild(tr);
    } else {
      for (let ev of recent.slice(0, 60)) {
        let tr = document.createElement("tr");
        let tdTime = document.createElement("td");
        tdTime.className = "mono";
        tdTime.textContent = ev.timestamp ? new Date(ev.timestamp * 1000).toLocaleTimeString() : "-";

        let tdDom = document.createElement("td");
        tdDom.className = "mono";
        tdDom.textContent = ev.domain || "-";

        let tdDesc = document.createElement("td");
        tdDesc.textContent = ev.description || ev.category;

        let tdRule = document.createElement("td");
        tdRule.style.color = "var(--text-muted)";
        tdRule.textContent = [ev.rule, ev.source].filter(Boolean).join(" · ") || "-";

        let tdHost = document.createElement("td");
        tdHost.className = "mono";
        tdHost.textContent = ev.page_host || "-";

        tr.appendChild(tdTime);
        tr.appendChild(tdDom);
        tr.appendChild(tdDesc);
        tr.appendChild(tdRule);
        tr.appendChild(tdHost);
        tbody.appendChild(tr);
      }
    }
  }

  document.getElementById("range-group").addEventListener("click", ev => {
    let btn = ev.target.closest(".seg-btn");
    if (!btn) return;
    activeRange = btn.getAttribute("data-range") || "today";
    document.querySelectorAll("#range-group .seg-btn").forEach(b => {
      b.classList.toggle("active", b === btn);
    });
    render();
  });

  document.getElementById("metrics-grid").addEventListener("click", ev => {
    let card = ev.target.closest(".metric-card");
    if (!card) return;
    let cat = card.getAttribute("data-cat");
    activeCategory = activeCategory === cat ? "" : cat;
    render();
  });

  document.getElementById("btn-clear-cat").addEventListener("click", () => {
    activeCategory = "";
    render();
  });

  document.getElementById("toggle-master-shield").addEventListener("change", ev => {
    Services.prefs.setBoolPref("atom.shield.enabled", ev.target.checked);
    toast(ev.target.checked ? "ATOM Shield enabled" : "ATOM Shield paused");
    render();
  });

  document.getElementById("toggle-record-history").addEventListener("change", ev => {
    Services.prefs.setBoolPref("atom.shield.recordDetailedHistory", ev.target.checked);
    toast(ev.target.checked ? "Detailed activity history enabled" : "Detailed activity history paused");
    render();
  });

  document.getElementById("inspector-search").addEventListener("input", ev => {
    searchFilter = ev.target.value.trim();
    render();
  });

  document.getElementById("allowlist-form").addEventListener("submit", ev => {
    ev.preventDefault();
    let val = document.getElementById("allowlist-input").value.trim();
    if (!val) return;
    AtomShield.addAllowlistSite(val);
    document.getElementById("allowlist-input").value = "";
    toast("Paused protection on " + val);
    render();
  });

  document.getElementById("btn-update-filters").addEventListener("click", async () => {
    toast("Updating filter lists...");
    try {
      await AtomShield.updateFilterLists();
      toast("Filter lists updated");
      render();
    } catch (err) {
      toast("Update failed: " + err.message);
    }
  });

  document.getElementById("btn-reset-stats").addEventListener("click", () => {
    AtomShield.resetStats();
    toast("Statistics reset");
    render();
  });

  const shieldObserver = { observe: () => render() };
  Services.obs.addObserver(shieldObserver, "atom-shield-updated");
  window.addEventListener(
    "unload",
    () => {
      try {
        Services.obs.removeObserver(shieldObserver, "atom-shield-updated");
      } catch (_) {}
    },
    { once: true }
  );

  render();
})();
