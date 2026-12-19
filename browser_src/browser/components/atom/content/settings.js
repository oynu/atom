/* ATOM Two-Column Settings Controller */
(function () {
  "use strict";

  const { AtomShield } = ChromeUtils.importESModule(
    "moz-src:///browser/components/atom/AtomShield.sys.mjs"
  );
  const { AtomUIController } = ChromeUtils.importESModule(
    "moz-src:///browser/components/atom/AtomUIController.sys.mjs"
  );
  const { AtomTabSuspender } = ChromeUtils.importESModule(
    "moz-src:///browser/components/atom/AtomTabSuspender.sys.mjs"
  );
  const { AtomVpn } = ChromeUtils.importESModule(
    "moz-src:///browser/components/atom/AtomVpn.sys.mjs"
  );
  const { SearchService } = ChromeUtils.importESModule(
    "moz-src:///toolkit/components/search/SearchService.sys.mjs"
  );
  const { AddonManager } = ChromeUtils.importESModule(
    "resource://gre/modules/AddonManager.sys.mjs"
  );
  const { toast } = window.AtomPageShared;

  const PRIVACY_CONTROLS = [
    {
      id: "priv-ads",
      name: "Block advertisements",
      desc: "Stops banner, video, and network advertising requests before loading.",
      get: () =>
        Services.prefs.getBoolPref("atom.shield.enabled", true) &&
        Services.prefs.getBoolPref("atom.shield.blockAds", true),
      set: v => {
        Services.prefs.setBoolPref("atom.shield.blockAds", v);
        Services.prefs.setBoolPref("atom.shield.cosmeticEnabled", v);
        if (v) Services.prefs.setBoolPref("atom.shield.enabled", true);
        AtomShield.setProtectionLevel("custom");
      },
    },
    {
      id: "priv-trackers",
      name: "Block trackers",
      desc: "Blocks third-party analytics scripts and cross-site tracking networks.",
      get: () =>
        Services.prefs.getBoolPref("atom.shield.enabled", true) &&
        Services.prefs.getBoolPref("atom.shield.blockTrackers", true),
      set: v => {
        Services.prefs.setBoolPref("atom.shield.blockTrackers", v);
        Services.prefs.setBoolPref("privacy.trackingprotection.enabled", v);
        Services.prefs.setBoolPref("privacy.trackingprotection.socialtracking.enabled", v);
        if (v) Services.prefs.setBoolPref("atom.shield.enabled", true);
        AtomShield.setProtectionLevel("custom");
      },
    },
    {
      id: "priv-consent",
      name: "Reject unnecessary cookies",
      desc: "Automatically rejects optional cookie banners using maintained consent rules.",
      get: () =>
        Services.prefs.getBoolPref("atom.consent.autoReject", true) ||
        Services.prefs.getIntPref("cookiebanners.service.mode", 1) === 1,
      set: v => {
        Services.prefs.setBoolPref("atom.consent.autoReject", v);
        Services.prefs.setIntPref("cookiebanners.service.mode", v ? 1 : 0);
        Services.prefs.setIntPref("cookiebanners.service.mode.privateBrowsing", v ? 1 : 0);
        AtomShield.setProtectionLevel("custom");
      },
    },
    {
      id: "priv-popups",
      name: "Block pop-ups",
      desc: "Prevents unwanted pop-up windows and automatic advertising tabs.",
      get: () => Services.prefs.getBoolPref("dom.disable_open_during_load", true),
      set: v => Services.prefs.setBoolPref("dom.disable_open_during_load", v),
    },
    {
      id: "priv-notif",
      name: "Block unwanted notifications",
      desc: "Denies desktop notification requests automatically unless you explicitly allow a site.",
      get: () => Services.prefs.getIntPref("permissions.default.desktop-notification", 2) === 2,
      set: v => Services.prefs.setIntPref("permissions.default.desktop-notification", v ? 2 : 0),
    },
    {
      id: "priv-threats",
      name: "Protect against dangerous websites",
      desc: "Blocks known phishing and malware domains via built-in threat intelligence.",
      get: () =>
        Services.prefs.getBoolPref("atom.shield.blockMalware", true) &&
        Services.prefs.getBoolPref("browser.safebrowsing.phishing.enabled", true),
      set: v => {
        Services.prefs.setBoolPref("atom.shield.blockMalware", v);
        Services.prefs.setBoolPref("browser.safebrowsing.phishing.enabled", v);
        Services.prefs.setBoolPref("browser.safebrowsing.malware.enabled", v);
        AtomShield.setProtectionLevel("custom");
      },
    },
    {
      id: "priv-downloads",
      name: "Warn about unsafe downloads",
      desc: "Verifies downloaded files against Gecko Safe Browsing reputation checks.",
      get: () => Services.prefs.getBoolPref("browser.safebrowsing.downloads.enabled", true),
      set: v => {
        Services.prefs.setBoolPref("browser.safebrowsing.downloads.enabled", v);
        Services.prefs.setBoolPref("browser.safebrowsing.downloads.remote.enabled", v);
      },
    },
    {
      id: "priv-https",
      name: "Prefer secure connections",
      desc: "Upgrades website connections to encrypted HTTPS whenever available.",
      get: () => Services.prefs.getBoolPref("dom.security.https_only_mode", true),
      set: v => {
        Services.prefs.setBoolPref("dom.security.https_only_mode", v);
        Services.prefs.setBoolPref("dom.security.https_only_mode_pbm", v);
        AtomShield.setProtectionLevel("custom");
      },
    },
    {
      id: "priv-params",
      name: "Remove URL tracking parameters",
      desc: "Strips tracking parameters such as utm_*, fbclid, and gclid from visited links.",
      get: () => Services.prefs.getBoolPref("atom.shield.stripParams", true),
      set: v => {
        Services.prefs.setBoolPref("atom.shield.stripParams", v);
        Services.prefs.setBoolPref("privacy.query_stripping.enabled", v);
      },
    },
    {
      id: "priv-cookies",
      name: "Isolate third-party cookies",
      desc: "Partitions cookies per website so trackers cannot follow you across sites.",
      get: () => Services.prefs.getIntPref("network.cookie.cookieBehavior", 5) === 5,
      set: v => {
        Services.prefs.setIntPref("network.cookie.cookieBehavior", v ? 5 : 4);
        AtomShield.setProtectionLevel("custom");
      },
    },
    {
      id: "priv-fp",
      name: "Strict fingerprinting protection",
      desc: "Hardens browser properties against passive fingerprinting (may alter timezone or canvas behavior on some sites).",
      get: () => Services.prefs.getBoolPref("privacy.fingerprintingProtection", false),
      set: v => {
        Services.prefs.setBoolPref("privacy.fingerprintingProtection", v);
        Services.prefs.setBoolPref("privacy.trackingprotection.fingerprinting.enabled", v);
        AtomShield.setProtectionLevel("custom");
      },
    },
    {
      id: "priv-sanitize",
      name: "Clear browsing data on exit",
      desc: "Automatically clears cache, cookies, and history when ATOM closes.",
      get: () => Services.prefs.getBoolPref("privacy.sanitize.sanitizeOnShutdown", false),
      set: v => Services.prefs.setBoolPref("privacy.sanitize.sanitizeOnShutdown", v),
    },
  ];

  const PERM_KEYS = [
    { key: "camera", label: "Camera" },
    { key: "microphone", label: "Microphone" },
    { key: "geo", label: "Location" },
    { key: "desktop-notification", label: "Notifications (Default: Block)" },
    { key: "clipboard", label: "Clipboard access" },
    { key: "automatic-downloads", label: "Automatic downloads" },
    { key: "popup", label: "Pop-ups (Default: Block)" },
    { key: "screen", label: "Screen sharing" },
    { key: "persistent-storage", label: "Website storage" },
  ];

  const TOOLBAR_ITEMS = [
    { pref: "atom.ui.toolbar.shield", label: "ATOM Shield" },
    { pref: "atom.ui.toolbar.vpn", label: "VPN Status" },
    { pref: "atom.ui.toolbar.downloads", label: "Downloads" },
    { pref: "atom.ui.toolbar.layout", label: "Layout Toggle" },
    { pref: "atom.ui.toolbar.extensions", label: "Extensions" },
    { pref: "atom.ui.toolbar.settings", label: "ATOM Settings" },
    { pref: "atom.ui.toolbar.home", label: "Home Button" },
  ];

  function activateCategory(cat) {
    let valid = new Set(
      Array.from(document.querySelectorAll("#settings-nav .cat-btn")).map(b =>
        b.getAttribute("data-cat")
      )
    );
    let target = valid.has(cat) ? cat : "general";
    document.querySelectorAll("#settings-nav .cat-btn").forEach(btn => {
      btn.classList.toggle("active", btn.getAttribute("data-cat") === target);
    });
    document.querySelectorAll(".cat-panel").forEach(panel => {
      panel.classList.toggle("active", panel.id === "cat-" + target);
    });
  }

  function renderPrivacyToggles() {
    let lvl = AtomShield.getProtectionLevel();
    document.getElementById("cfg-shield-level").value = lvl === "off" ? "custom" : lvl;
    document.getElementById("level-desc").textContent =
      lvl === "strict"
        ? "Strict enforces maximum tracking, cookie, and fingerprinting protection. Some websites may require site-level exceptions."
        : lvl === "custom"
          ? "Custom protection settings active."
          : "Standard delivers strong ad, tracker, cookie, and threat protection with high website compatibility.";

    let root = document.getElementById("privacy-toggles-root");
    root.textContent = "";
    for (let item of PRIVACY_CONTROLS) {
      let on = item.get();
      let row = document.createElement("div");
      row.className = "setting-row";

      let info = document.createElement("div");
      info.className = "setting-info";
      let nm = document.createElement("span");
      nm.className = "setting-name";
      nm.textContent = item.name;
      let ds = document.createElement("span");
      ds.className = "setting-desc";
      ds.textContent = item.desc;
      info.appendChild(nm);
      info.appendChild(ds);

      let lbl = document.createElement("label");
      lbl.className = "switch";
      let input = document.createElement("input");
      input.type = "checkbox";
      input.id = item.id;
      input.checked = on;
      input.addEventListener("change", () => {
        item.set(input.checked);
        document.getElementById("cfg-shield-level").value =
          AtomShield.getProtectionLevel() === "off" ? "custom" : AtomShield.getProtectionLevel();
        toast(`${item.name}: ${input.checked ? "On" : "Off"}`);
      });
      let slider = document.createElement("span");
      slider.className = "slider";
      lbl.appendChild(input);
      lbl.appendChild(slider);

      row.appendChild(info);
      row.appendChild(lbl);
      root.appendChild(row);
    }
  }

  function renderPerms(host) {
    let container = document.getElementById("perm-rows");
    container.textContent = "";
    let principal = null;
    if (host) {
      try {
        let uri = Services.io.newURI("https://" + host.replace(/^https?:\/\//i, ""));
        principal = Services.scriptSecurityManager.createContentPrincipal(uri, {});
      } catch (_) {}
    }

    PERM_KEYS.forEach(({ key, label }) => {
      let row = document.createElement("div");
      row.className = "setting-row";
      let stateVal = "prompt";
      if (principal) {
        let v = Services.perms.testPermissionFromPrincipal(principal, key);
        if (v === Ci.nsIPermissionManager.ALLOW_ACTION) stateVal = "allow";
        else if (v === Ci.nsIPermissionManager.DENY_ACTION) stateVal = "deny";
      }

      let info = document.createElement("div");
      info.className = "setting-info";
      let lbl = document.createElement("span");
      lbl.className = "setting-name";
      lbl.textContent = label;
      info.appendChild(lbl);

      let sel = document.createElement("select");
      for (let [optVal, optTxt] of [
        ["prompt", key === "desktop-notification" || key === "popup" ? "Default (Block)" : "Ask"],
        ["allow", "Allow"],
        ["deny", "Block"],
      ]) {
        let opt = document.createElement("option");
        opt.value = optVal;
        opt.textContent = optTxt;
        if (optVal === stateVal) opt.selected = true;
        sel.appendChild(opt);
      }

      sel.addEventListener("change", ev => {
        let h = document.getElementById("perm-host-input").value.trim();
        if (!h) {
          toast("Enter a domain first");
          return;
        }
        try {
          let uri = Services.io.newURI("https://" + h.replace(/^https?:\/\//i, ""));
          let p = Services.scriptSecurityManager.createContentPrincipal(uri, {});
          if (ev.target.value === "allow") {
            Services.perms.addFromPrincipal(p, key, Ci.nsIPermissionManager.ALLOW_ACTION);
          } else if (ev.target.value === "deny") {
            Services.perms.addFromPrincipal(p, key, Ci.nsIPermissionManager.DENY_ACTION);
          } else {
            Services.perms.removeFromPrincipal(p, key);
          }
          toast(`${label} set to ${ev.target.value} for ${h}`);
        } catch (_) {
          toast("Invalid domain");
        }
      });

      row.appendChild(info);
      row.appendChild(sel);
      container.appendChild(row);
    });
  }

  function renderToolbarChecks() {
    let wrap = document.getElementById("toolbar-toggles");
    wrap.textContent = "";
    for (let item of TOOLBAR_ITEMS) {
      let lbl = document.createElement("label");
      lbl.className = "check-chip";
      let cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = Services.prefs.getBoolPref(item.pref, false);
      cb.addEventListener("change", () => {
        Services.prefs.setBoolPref(item.pref, cb.checked);
        toast(`${item.label} ${cb.checked ? "shown" : "hidden"}`);
      });
      let sp = document.createElement("span");
      sp.textContent = item.label;
      lbl.appendChild(cb);
      lbl.appendChild(sp);
      wrap.appendChild(lbl);
    }
  }

  function renderVpnState(vpn) {
    if (!vpn) vpn = AtomVpn.getStatus();
    let title = document.getElementById("vpn-state-title");
    let desc = document.getElementById("vpn-state-desc");
    let pill = document.getElementById("vpn-state-pill");
    let sw = document.getElementById("cfg-vpn-toggle");
    let ks = document.getElementById("cfg-vpn-killswitch");
    let ac = document.getElementById("cfg-vpn-autoconnect");
    let sel = document.getElementById("cfg-vpn-profile");
    let rmBtn = document.getElementById("btn-remove-vpn");

    sw.checked = vpn.status === "connected";
    sw.disabled = vpn.profiles.length === 0 || vpn.status === "connecting";
    ks.checked = Boolean(vpn.killSwitch);
    ac.checked = Boolean(vpn.autoConnect);

    if (vpn.status === "connected") {
      title.textContent = "Connected · System-Wide Protection Active";
      desc.textContent = `Endpoint: ${vpn.serverLabel}${vpn.dnsServers ? " · Tunnel DNS: " + vpn.dnsServers : ""}. Protects the entire Windows device.`;
      pill.textContent = "Protected";
      pill.className = "badge badge-ok";
    } else if (vpn.status === "killswitch_blocked") {
      title.textContent = "Tunnel Disconnected · Kill-Switch Active";
      desc.textContent = vpn.lastError || "Outbound web traffic inside ATOM is blocked until tunnel reconnects.";
      pill.textContent = "Blocked";
      pill.className = "badge badge-danger";
    } else if (vpn.status === "error") {
      title.textContent = "VPN Connection Failed";
      desc.textContent = vpn.lastError || "Unable to activate OS VPN tunnel.";
      pill.textContent = "Error";
      pill.className = "badge badge-danger";
    } else if (vpn.profiles.length > 0) {
      title.textContent = "Disconnected";
      desc.textContent = `Selected configuration: ${vpn.serverLabel} (system-wide Windows tunnel when connected).`;
      pill.textContent = "Off";
      pill.className = "badge";
    } else {
      title.textContent = "Setup Required · No VPN Configured";
      desc.textContent = vpn.wireguardInstalled
        ? "WireGuard for Windows is installed. Import a .conf file from your VPN provider to connect."
        : "No VPN server or profile is configured. Install WireGuard for Windows or configure a Windows VPN profile, then import a .conf file.";
      pill.textContent = "Not Set Up";
      pill.className = "badge badge-warn";
    }

    sel.textContent = "";
    if (vpn.profiles.length === 0) {
      let opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "No imported WireGuard / Windows VPN profiles";
      sel.appendChild(opt);
      sel.disabled = true;
      rmBtn.disabled = true;
    } else {
      sel.disabled = false;
      for (let p of vpn.profiles) {
        let opt = document.createElement("option");
        opt.value = p.id;
        opt.textContent = `${p.name} — ${p.serverLabel}`;
        if (p.id === vpn.activeProfileId) opt.selected = true;
        sel.appendChild(opt);
      }
      let curProf = vpn.profiles.find(p => p.id === vpn.activeProfileId);
      rmBtn.disabled = !curProf || curProf.kind !== "wireguard";
    }
  }

  function syncAccentUi() {
    let cur = Services.prefs.getStringPref("atom.ui.accentColor", "monochrome");
    document.querySelectorAll("#accent-swatches .swatch").forEach(sw => {
      sw.classList.toggle("active", sw.getAttribute("data-accent") === cur);
    });
    if (cur.startsWith("#")) {
      document.getElementById("cfg-accent-picker").value = cur;
    }
  }

  async function refreshSearchEngines() {
    await SearchService.init();
    let engines = (await SearchService.getEngines()).filter(e => !e.hidden);
    let def = await SearchService.getDefault();
    let defPriv = await SearchService.getDefaultPrivate();

    let sel = document.getElementById("cfg-search");
    let selPriv = document.getElementById("cfg-search-private");
    sel.textContent = "";
    selPriv.textContent = "";

    for (let eng of engines) {
      let opt1 = document.createElement("option");
      opt1.value = eng.name;
      opt1.textContent = eng.name;
      if (def && eng.name === def.name) opt1.selected = true;
      sel.appendChild(opt1);

      let opt2 = document.createElement("option");
      opt2.value = eng.name;
      opt2.textContent = eng.name;
      if (defPriv && eng.name === defPriv.name) opt2.selected = true;
      selPriv.appendChild(opt2);
    }
    let sepOn = Services.prefs.getBoolPref("browser.search.separatePrivateDefault", false);
    document.getElementById("cfg-search-priv-enable").checked = sepOn;
    selPriv.disabled = !sepOn;
  }

  async function init() {
    window.AtomPageShared.applyTheme();
    activateCategory((location.hash || "#general").slice(1));

    // General
    document.getElementById("cfg-restore").checked =
      Services.prefs.getIntPref("browser.startup.page", 3) === 3;
    document.getElementById("cfg-homepage").value = Services.prefs.getStringPref(
      "browser.startup.homepage",
      "about:home"
    );
    try {
      let { ShellService } = ChromeUtils.importESModule(
        "moz-src:///browser/components/shell/ShellService.sys.mjs"
      );
      let isDef = ShellService.isDefaultBrowser(false);
      document.getElementById("default-browser-status").textContent = isDef
        ? "ATOM is currently your default Windows browser."
        : "ATOM is not currently your default Windows browser.";
      document.getElementById("btn-set-default").disabled = isDef;
    } catch (_) {
      document.getElementById("default-browser-status").textContent =
        "Default browser status unavailable in portable mode.";
    }

    // Privacy
    renderPrivacyToggles();
    renderPerms("");

    // Appearance
    let curTheme = Services.prefs.getStringPref("atom.ui.theme", "dark");
    document.getElementById("cfg-theme").value = curTheme === "mono" ? "dark" : curTheme;
    document.getElementById("cfg-mono").checked =
      Services.prefs.getBoolPref("atom.ui.monochrome", false) || curTheme === "mono";
    syncAccentUi();
    document.getElementById("cfg-density").value = Services.prefs.getStringPref("atom.ui.density", "balanced");
    document.getElementById("cfg-transparency").value = String(
      Services.prefs.getIntPref("atom.ui.transparency", 78)
    );
    document.getElementById("cfg-reduced-effects").checked = Services.prefs.getBoolPref(
      "atom.ui.reducedEffects",
      false
    );
    document.getElementById("cfg-reduced-motion").checked = Services.prefs.getBoolPref(
      "atom.ui.reducedMotion",
      false
    );
    document.getElementById("cfg-bookmarks-bar").value = Services.prefs.getStringPref(
      "browser.toolbars.bookmarks.visibility",
      "never"
    );
    renderToolbarChecks();

    // Tabs & Layout
    document.getElementById("cfg-layout").value = Services.prefs.getBoolPref("sidebar.verticalTabs", false)
      ? "vertical"
      : "horizontal";
    document.getElementById("cfg-sidebar-width").value = String(
      Services.prefs.getIntPref("atom.ui.sidebarWidth", 240)
    );
    document.getElementById("cfg-compact-tabs").checked = Services.prefs.getBoolPref(
      "atom.ui.compactTabs",
      false
    );
    document.getElementById("cfg-tab-groups").checked = Services.prefs.getBoolPref(
      "browser.tabs.groups.enabled",
      true
    );
    document.getElementById("cfg-suspend-enabled").checked = Services.prefs.getBoolPref(
      "atom.tabs.suspendEnabled",
      true
    );
    document.getElementById("cfg-suspend-mins").value = String(
      Services.prefs.getIntPref("atom.tabs.suspendMinutes", 15)
    );

    // Search
    await refreshSearchEngines();
    document.getElementById("cfg-search-suggest").checked = Services.prefs.getBoolPref(
      "browser.urlbar.suggest.searches",
      false
    );
    document.getElementById("cfg-local-suggest").checked = Services.prefs.getBoolPref(
      "browser.urlbar.suggest.history",
      true
    );

    // Downloads
    let useDir = Services.prefs.getBoolPref("browser.download.useDownloadDir", true);
    document.getElementById("cfg-dl-ask").checked = !useDir;
    document.getElementById("cfg-dl-reputation").checked = Services.prefs.getBoolPref(
      "browser.safebrowsing.downloads.remote.enabled",
      true
    );
    try {
      let { Downloads } = ChromeUtils.importESModule("resource://gre/modules/Downloads.sys.mjs");
      let dir = await Downloads.getPreferredDownloadsDirectory();
      document.getElementById("dl-folder-path").textContent = dir || "Default Windows Downloads";
    } catch (_) {}

    // Extensions
    try {
      let addons = await AddonManager.getAddonsByTypes(["extension"]);
      let visible = addons.filter(a => !a.hidden && !a.isSystem && !a.isBuiltin);
      let enabledCount = visible.filter(a => a.isActive).length;
      document.getElementById("ext-summary-text").textContent =
        visible.length === 0
          ? "No optional extensions installed."
          : `${visible.length} installed (${enabledCount} enabled).`;
    } catch (_) {}
    let sigReq = Services.prefs.getBoolPref("xpinstall.signatures.required", true);
    document.getElementById("ext-sig-badge").textContent = sigReq ? "Enforced" : "Disabled";

    // Advanced & About
    document.getElementById("cfg-auto-filters").checked = Services.prefs.getBoolPref(
      "atom.shield.autoUpdateFilters",
      true
    );
    document.getElementById("cfg-ai-enabled").checked = Services.prefs.getBoolPref(
      "atom.ai.enabled",
      false
    );
    document.getElementById("cfg-hw-accel").checked = !Services.prefs.getBoolPref(
      "layers.acceleration.disabled",
      false
    );
    document.getElementById("custom-filters-box").value = AtomShield.getCustomFilters();
    document.getElementById("engine-info").textContent =
      `ATOM ${Services.appinfo.version} · Gecko ESR ${Services.appinfo.platformVersion} · Build ${Services.appinfo.appBuildID}`;

    // VPN
    renderVpnState(await AtomVpn.refreshState());
  }

  // Category Navigation
  document.getElementById("settings-nav").addEventListener("click", ev => {
    let btn = ev.target.closest(".cat-btn");
    if (!btn) return;
    let cat = btn.getAttribute("data-cat");
    history.replaceState(null, "", "#" + cat);
    activateCategory(cat);
  });
  window.addEventListener("hashchange", () => {
    activateCategory((location.hash || "#general").slice(1));
  });

  // General
  document.getElementById("cfg-restore").addEventListener("change", ev => {
    Services.prefs.setIntPref("browser.startup.page", ev.target.checked ? 3 : 1);
    toast("Session restore updated");
  });
  document.getElementById("cfg-homepage").addEventListener("change", ev => {
    Services.prefs.setStringPref("browser.startup.homepage", ev.target.value.trim() || "about:home");
    toast("Homepage saved");
  });
  document.getElementById("btn-set-default").addEventListener("click", async () => {
    try {
      let { ShellService } = ChromeUtils.importESModule(
        "moz-src:///browser/components/shell/ShellService.sys.mjs"
      );
      await ShellService.setDefaultBrowser(false);
      let isDef = ShellService.isDefaultBrowser(false);
      document.getElementById("default-browser-status").textContent = isDef
        ? "ATOM is now your default Windows browser."
        : "Windows Default Apps opened for confirmation.";
      document.getElementById("btn-set-default").disabled = isDef;
    } catch (err) {
      toast("Unable to set default browser: " + err.message);
    }
  });
  document.getElementById("btn-import").addEventListener("click", () => {
    try {
      let { MigrationUtils } = ChromeUtils.importESModule(
        "resource:///modules/MigrationUtils.sys.mjs"
      );
      let win = Services.wm.getMostRecentWindow("navigator:browser");
      MigrationUtils.showMigrationWizard(win, []);
    } catch (err) {
      toast("Import error: " + err.message);
    }
  });

  // Privacy
  document.getElementById("cfg-shield-level").addEventListener("change", ev => {
    AtomShield.setProtectionLevel(ev.target.value);
    renderPrivacyToggles();
    toast("Protection level set to " + ev.target.value);
  });
  document.getElementById("btn-clear-data").addEventListener("click", () => {
    let flags =
      Ci.nsIClearDataService.CLEAR_COOKIES |
      Ci.nsIClearDataService.CLEAR_ALL_CACHES |
      Ci.nsIClearDataService.CLEAR_HISTORY |
      Ci.nsIClearDataService.CLEAR_DOM_STORAGES;
    Services.clearData.deleteData(flags, () => {
      toast("Browsing data cleared");
    });
  });
  document.getElementById("btn-load-perms").addEventListener("click", () => {
    renderPerms(document.getElementById("perm-host-input").value.trim());
  });

  // VPN
  document.getElementById("cfg-vpn-toggle").addEventListener("change", async ev => {
    let wantOn = ev.target.checked;
    ev.target.disabled = true;
    let st = wantOn
      ? await AtomVpn.connect(document.getElementById("cfg-vpn-profile").value)
      : await AtomVpn.disconnect();
    renderVpnState(st);
    toast(st.status === "connected" ? "VPN connected" : st.lastError || "VPN disconnected");
  });
  document.getElementById("cfg-vpn-profile").addEventListener("change", ev => {
    AtomVpn.selectProfile(ev.target.value);
    renderVpnState(AtomVpn.getStatus());
  });
  document.getElementById("btn-remove-vpn").addEventListener("click", async () => {
    let id = document.getElementById("cfg-vpn-profile").value;
    if (!id) return;
    await AtomVpn.removeProfile(id);
    renderVpnState(AtomVpn.getStatus());
    toast("VPN profile removed");
  });
  document.getElementById("cfg-vpn-autoconnect").addEventListener("change", ev => {
    Services.prefs.setBoolPref("atom.vpn.autoConnect", ev.target.checked);
    toast("VPN auto-connect " + (ev.target.checked ? "enabled" : "disabled"));
  });
  document.getElementById("cfg-vpn-killswitch").addEventListener("change", ev => {
    Services.prefs.setBoolPref("atom.vpn.killSwitch", ev.target.checked);
    toast("VPN Kill-Switch: " + (ev.target.checked ? "On" : "Off"));
  });
  document.getElementById("btn-refresh-vpn").addEventListener("click", async () => {
    renderVpnState(await AtomVpn.refreshState());
    toast("OS VPN status refreshed");
  });
  document.getElementById("btn-import-wg").addEventListener("click", () => {
    let fp = Cc["@mozilla.org/filepicker;1"].createInstance(Ci.nsIFilePicker);
    fp.init(window.browsingContext, "Import WireGuard Configuration (.conf)", Ci.nsIFilePicker.modeOpen);
    fp.appendFilter("WireGuard Config (*.conf)", "*.conf");
    fp.open(async res => {
      if (res !== Ci.nsIFilePicker.returnOK || !fp.file) return;
      try {
        let st = await AtomVpn.importWireGuardConfig(fp.file.path);
        renderVpnState(st);
        toast("Imported WireGuard profile");
      } catch (err) {
        toast(err.message);
      }
    });
  });

  // Appearance
  document.getElementById("cfg-theme").addEventListener("change", ev => {
    Services.prefs.setStringPref("atom.ui.theme", ev.target.value);
    window.AtomPageShared.applyTheme();
    toast("Theme updated");
  });
  document.getElementById("cfg-mono").addEventListener("change", ev => {
    Services.prefs.setBoolPref("atom.ui.monochrome", ev.target.checked);
    window.AtomPageShared.applyTheme();
    toast("Monochromatic mode " + (ev.target.checked ? "enabled" : "disabled"));
  });
  document.getElementById("accent-swatches").addEventListener("click", ev => {
    let sw = ev.target.closest(".swatch");
    if (!sw) return;
    Services.prefs.setStringPref("atom.ui.accentColor", sw.getAttribute("data-accent"));
    syncAccentUi();
    window.AtomPageShared.applyTheme();
    toast("Accent updated");
  });
  document.getElementById("cfg-accent-picker").addEventListener("input", ev => {
    Services.prefs.setStringPref("atom.ui.accentColor", ev.target.value);
    syncAccentUi();
    window.AtomPageShared.applyTheme();
  });
  document.getElementById("cfg-density").addEventListener("change", ev => {
    Services.prefs.setStringPref("atom.ui.density", ev.target.value);
    toast("Density updated");
  });
  document.getElementById("cfg-transparency").addEventListener("input", ev => {
    Services.prefs.setIntPref("atom.ui.transparency", Number(ev.target.value));
    window.AtomPageShared.applyTheme();
  });
  document.getElementById("cfg-reduced-effects").addEventListener("change", ev => {
    Services.prefs.setBoolPref("atom.ui.reducedEffects", ev.target.checked);
    window.AtomPageShared.applyTheme();
    toast("Visual effects preference saved");
  });
  document.getElementById("cfg-reduced-motion").addEventListener("change", ev => {
    Services.prefs.setBoolPref("atom.ui.reducedMotion", ev.target.checked);
    window.AtomPageShared.applyTheme();
    toast("Animation preference saved");
  });
  document.getElementById("cfg-bookmarks-bar").addEventListener("change", ev => {
    Services.prefs.setStringPref("browser.toolbars.bookmarks.visibility", ev.target.value);
    toast("Bookmarks bar updated");
  });
  document.getElementById("btn-customize-toolbar").addEventListener("click", () => {
    let win = Services.wm.getMostRecentWindow("navigator:browser");
    if (win?.gCustomizeMode) win.gCustomizeMode.enter();
  });

  // Tabs & Layout
  document.getElementById("cfg-layout").addEventListener("change", ev => {
    AtomUIController.setLayoutMode(ev.target.value);
    toast("Layout switched to " + ev.target.value);
  });
  document.getElementById("cfg-sidebar-width").addEventListener("input", ev => {
    Services.prefs.setIntPref("atom.ui.sidebarWidth", Number(ev.target.value));
  });
  document.getElementById("cfg-compact-tabs").addEventListener("change", ev => {
    Services.prefs.setBoolPref("atom.ui.compactTabs", ev.target.checked);
    toast("Compact tabs " + (ev.target.checked ? "enabled" : "disabled"));
  });
  document.getElementById("cfg-tab-groups").addEventListener("change", ev => {
    Services.prefs.setBoolPref("browser.tabs.groups.enabled", ev.target.checked);
    toast("Tab groups " + (ev.target.checked ? "enabled" : "disabled"));
  });
  document.getElementById("cfg-suspend-enabled").addEventListener("change", ev => {
    Services.prefs.setBoolPref("atom.tabs.suspendEnabled", ev.target.checked);
    toast("Auto-suspend " + (ev.target.checked ? "enabled" : "disabled"));
  });
  document.getElementById("cfg-suspend-mins").addEventListener("change", ev => {
    Services.prefs.setIntPref("atom.tabs.suspendMinutes", Number(ev.target.value));
    toast("Suspend timeout updated");
  });
  document.getElementById("btn-suspend-now").addEventListener("click", () => {
    let count = AtomTabSuspender.suspendInactiveTabs(true);
    toast(`Suspended ${count} background tab(s)`);
  });

  // Search
  document.getElementById("cfg-search").addEventListener("change", async ev => {
    await SearchService.init();
    let engines = await SearchService.getEngines();
    let target = engines.find(e => e.name === ev.target.value);
    if (target) {
      await SearchService.setDefault(target, SearchService.CHANGE_REASON.USER);
      toast("Default search set to " + target.name);
    }
  });
  document.getElementById("cfg-search-priv-enable").addEventListener("change", ev => {
    Services.prefs.setBoolPref("browser.search.separatePrivateDefault", ev.target.checked);
    Services.prefs.setBoolPref("browser.search.separatePrivateDefault.ui.enabled", ev.target.checked);
    document.getElementById("cfg-search-private").disabled = !ev.target.checked;
    toast("Private search setting updated");
  });
  document.getElementById("cfg-search-private").addEventListener("change", async ev => {
    await SearchService.init();
    let engines = await SearchService.getEngines();
    let target = engines.find(e => e.name === ev.target.value);
    if (target) {
      await SearchService.setDefaultPrivate(target, SearchService.CHANGE_REASON.USER);
      toast("Private search set to " + target.name);
    }
  });
  document.getElementById("cfg-search-suggest").addEventListener("change", ev => {
    Services.prefs.setBoolPref("browser.urlbar.suggest.searches", ev.target.checked);
    Services.prefs.setBoolPref("browser.search.suggest.enabled", ev.target.checked);
    toast("Online search suggestions " + (ev.target.checked ? "enabled" : "disabled"));
  });
  document.getElementById("cfg-local-suggest").addEventListener("change", ev => {
    Services.prefs.setBoolPref("browser.urlbar.suggest.history", ev.target.checked);
    Services.prefs.setBoolPref("browser.urlbar.suggest.bookmark", ev.target.checked);
    toast("Local suggestions " + (ev.target.checked ? "enabled" : "disabled"));
  });
  document.getElementById("custom-search-form").addEventListener("submit", async ev => {
    ev.preventDefault();
    let name = document.getElementById("cs-name").value.trim();
    let url = document.getElementById("cs-url").value.trim();
    if (!name || !url || !url.includes("%s")) {
      toast("URL template must include %s");
      return;
    }
    try {
      await SearchService.addUserEngine({
        name,
        url: url.replaceAll("%s", "{searchTerms}"),
      });
      document.getElementById("cs-name").value = "";
      document.getElementById("cs-url").value = "";
      await refreshSearchEngines();
      toast(`Added search provider: ${name}`);
    } catch (err) {
      toast("Could not add provider: " + err.message);
    }
  });

  // Downloads
  document.getElementById("btn-choose-dl-dir").addEventListener("click", () => {
    let fp = Cc["@mozilla.org/filepicker;1"].createInstance(Ci.nsIFilePicker);
    fp.init(window.browsingContext, "Select Download Folder", Ci.nsIFilePicker.modeGetFolder);
    fp.open(res => {
      if (res !== Ci.nsIFilePicker.returnOK || !fp.file) return;
      Services.prefs.setComplexValue("browser.download.dir", Ci.nsIFile, fp.file);
      Services.prefs.setIntPref("browser.download.folderList", 2);
      Services.prefs.setBoolPref("browser.download.useDownloadDir", true);
      document.getElementById("cfg-dl-ask").checked = false;
      document.getElementById("dl-folder-path").textContent = fp.file.path;
      toast("Download folder updated");
    });
  });
  document.getElementById("cfg-dl-ask").addEventListener("change", ev => {
    Services.prefs.setBoolPref("browser.download.useDownloadDir", !ev.target.checked);
    toast("Download prompt updated");
  });
  document.getElementById("cfg-dl-reputation").addEventListener("change", ev => {
    Services.prefs.setBoolPref("browser.safebrowsing.downloads.enabled", ev.target.checked);
    Services.prefs.setBoolPref("browser.safebrowsing.downloads.remote.enabled", ev.target.checked);
    toast("Download reputation check " + (ev.target.checked ? "enabled" : "disabled"));
  });

  // Advanced
  document.getElementById("cfg-auto-filters").addEventListener("change", ev => {
    Services.prefs.setBoolPref("atom.shield.autoUpdateFilters", ev.target.checked);
    toast("Automatic filter updates " + (ev.target.checked ? "enabled" : "disabled"));
  });
  document.getElementById("cfg-ai-enabled").addEventListener("change", ev => {
    Services.prefs.setBoolPref("atom.ai.enabled", ev.target.checked);
    Services.prefs.setBoolPref("browser.ml.enable", ev.target.checked);
    toast("Optional AI features " + (ev.target.checked ? "enabled" : "disabled"));
  });
  document.getElementById("cfg-hw-accel").addEventListener("change", ev => {
    Services.prefs.setBoolPref("layers.acceleration.disabled", !ev.target.checked);
    toast("Hardware acceleration updated (takes effect on restart)");
  });
  document.getElementById("btn-save-filters").addEventListener("click", async () => {
    let text = document.getElementById("custom-filters-box").value;
    let res = await AtomShield.saveCustomFilters(text);
    toast(
      `Saved (${res.blockCount} block, ${res.exceptionCount} allow, ${res.cosmeticCount} hide)`
    );
  });

  const vpnObs = { observe: () => renderVpnState(AtomVpn.getStatus()) };
  Services.obs.addObserver(vpnObs, "atom-vpn-updated");
  window.addEventListener(
    "unload",
    () => {
      try {
        Services.obs.removeObserver(vpnObs, "atom-vpn-updated");
      } catch (_) {}
    },
    { once: true }
  );

  init().catch(console.error);
})();
