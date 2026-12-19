/* global atomQuery, atomSend */
(function () {
  "use strict";

  const WALLPAPER_URLS = {
    "nebula-obsidian": "chrome://browser/content/atom/wallpapers/nebula-obsidian.webp",
    "cosmic-dust": "chrome://browser/content/atom/wallpapers/cosmic-dust.webp",
    "galactic-halo": "chrome://browser/content/atom/wallpapers/galactic-halo.webp",
  };

  const SVG_NS = "http://www.w3.org/2000/svg";
  let state = null;

  function makeShortcutSvg(host) {
    let svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("width", "20");
    svg.setAttribute("height", "20");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.7");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");

    if (host.includes("youtube.com")) {
      let r = document.createElementNS(SVG_NS, "rect");
      r.setAttribute("x", "3");
      r.setAttribute("y", "6");
      r.setAttribute("width", "18");
      r.setAttribute("height", "12");
      r.setAttribute("rx", "3.5");
      let p = document.createElementNS(SVG_NS, "polygon");
      p.setAttribute("points", "10,9.5 15.5,12 10,14.5");
      p.setAttribute("fill", "currentColor");
      p.setAttribute("stroke", "none");
      svg.appendChild(r);
      svg.appendChild(p);
      return svg;
    }

    if (host.includes("github.com")) {
      let p = document.createElementNS(SVG_NS, "path");
      p.setAttribute(
        "d",
        "M9 19c-4 1.2-4-2-5.5-2.5M14.5 21v-3.2a2.8 2.8 0 0 0-.8-2.2c2.6-.3 5.3-1.3 5.3-5.8a4.5 4.5 0 0 0-1.2-3.1 4.2 4.2 0 0 0-.1-3.1s-1-.3-3.2 1.2a11 11 0 0 0-5.8 0C6.5 3.3 5.5 3.6 5.5 3.6a4.2 4.2 0 0 0-.1 3.1 4.5 4.5 0 0 0-1.2 3.1c0 4.5 2.7 5.5 5.3 5.8a2.8 2.8 0 0 0-.8 2.2V21"
      );
      svg.appendChild(p);
      return svg;
    }

    if (host.includes("wikipedia.org")) {
      let t = document.createElementNS(SVG_NS, "text");
      t.setAttribute("x", "12");
      t.setAttribute("y", "16.5");
      t.setAttribute("text-anchor", "middle");
      t.setAttribute("fill", "currentColor");
      t.setAttribute("stroke", "none");
      t.setAttribute("font-family", "Georgia, serif");
      t.setAttribute("font-size", "15");
      t.setAttribute("font-weight", "600");
      t.textContent = "W";
      svg.appendChild(t);
      return svg;
    }

    return null;
  }

  function applyAppearance(st) {
    let theme = st.theme || "dark";
    let mono = Boolean(st.monochrome) || theme === "mono";
    let effective = theme === "mono" ? "dark" : theme;
    if (theme === "system") {
      effective = window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
    }
    let root = document.documentElement;
    root.setAttribute("data-theme", effective);
    root.setAttribute("data-mono", mono ? "true" : "false");
    root.setAttribute("data-reduced-effects", st.reducedEffects ? "true" : "false");
    root.setAttribute("data-reduced-motion", st.reducedMotion ? "true" : "false");

    let bgLayer = document.getElementById("bg-layer");
    let bgVig = document.getElementById("bg-vignette");
    let bgType = st.minimalMode ? "none" : st.startBg || "nebula-obsidian";
    if (bgType === "mesh") bgType = "nebula-obsidian";

    if (bgType === "none" || bgType === "solid") {
      bgLayer.style.backgroundImage = "none";
      bgLayer.style.opacity = "0";
      bgVig.classList.add("hidden");
    } else if (bgType === "custom" && st.startBgData) {
      bgLayer.style.backgroundImage = `url("${st.startBgData}")`;
      bgLayer.style.opacity = "1";
      bgVig.classList.remove("hidden");
    } else {
      let url = WALLPAPER_URLS[bgType] || WALLPAPER_URLS["nebula-obsidian"];
      bgLayer.style.backgroundImage = `url("${url}")`;
      bgLayer.style.opacity = "1";
      bgVig.classList.remove("hidden");
    }

    let bright = Number(st.startBgBrightness ?? 100);
    let blur = Number(st.startBgBlur ?? 0);
    bgLayer.style.filter = `brightness(${bright}%) blur(${blur}px)`;

    document.getElementById("hero-block").classList.toggle("hidden", !st.showLogo);
    document.getElementById("search-form").classList.toggle("hidden", !st.showSearch);
    document
      .getElementById("shortcuts-grid")
      .classList.toggle("hidden", st.minimalMode || !st.showShortcuts);

    let searchInput = document.getElementById("search-input");
    if (searchInput) {
      searchInput.placeholder = "Search anything";
    }
  }

  function looksLikeUrl(input) {
    if (/^https?:\/\//i.test(input)) return input;
    if (!input.includes(" ") && /^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(input)) {
      return "https://" + input;
    }
    return null;
  }

  async function saveShortcuts(next) {
    state.shortcuts = next;
    await window.atomQuery("Atom:SaveShortcuts", { shortcuts: next });
    renderShortcuts(next);
  }

  function renderShortcuts(list) {
    let grid = document.getElementById("shortcuts-grid");
    grid.textContent = "";

    (list || []).forEach((item, idx) => {
      let tile = document.createElement("a");
      tile.className = "shortcut-item";
      tile.href = item.url;
      let host = "";
      try {
        host = new URL(item.url).hostname.replace(/^www\./, "").toLowerCase();
      } catch (_) {}

      let iconBox = document.createElement("div");
      iconBox.className = "shortcut-icon-box";
      let svg = makeShortcutSvg(host);
      if (svg) {
        iconBox.appendChild(svg);
      } else {
        let letter = document.createElement("span");
        letter.style.fontSize = "16px";
        letter.style.fontWeight = "500";
        letter.textContent = (item.title || host || "?").trim().charAt(0).toUpperCase();
        iconBox.appendChild(letter);
      }

      let lbl = document.createElement("span");
      lbl.className = "shortcut-label";
      lbl.textContent = item.title;

      let acts = document.createElement("div");
      acts.className = "shortcut-actions";

      if (idx > 0) {
        let leftBtn = document.createElement("button");
        leftBtn.type = "button";
        leftBtn.className = "sc-mini-btn";
        leftBtn.textContent = "‹";
        leftBtn.title = "Move left";
        leftBtn.addEventListener("click", ev => {
          ev.preventDefault();
          ev.stopPropagation();
          let next = [...state.shortcuts];
          [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
          saveShortcuts(next);
        });
        acts.appendChild(leftBtn);
      }

      let delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "sc-mini-btn";
      delBtn.textContent = "×";
      delBtn.title = "Remove shortcut";
      delBtn.addEventListener("click", ev => {
        ev.preventDefault();
        ev.stopPropagation();
        let next = state.shortcuts.filter((_, i) => i !== idx);
        saveShortcuts(next);
      });
      acts.appendChild(delBtn);

      tile.appendChild(iconBox);
      tile.appendChild(lbl);
      tile.appendChild(acts);
      grid.appendChild(tile);
    });

    let addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "shortcut-item";
    addBtn.id = "btn-show-add";
    let addBox = document.createElement("div");
    addBox.className = "shortcut-icon-box";
    let plusSvg = document.createElementNS(SVG_NS, "svg");
    plusSvg.setAttribute("width", "18");
    plusSvg.setAttribute("height", "18");
    plusSvg.setAttribute("viewBox", "0 0 24 24");
    plusSvg.setAttribute("fill", "none");
    plusSvg.setAttribute("stroke", "currentColor");
    plusSvg.setAttribute("stroke-width", "1.7");
    plusSvg.setAttribute("stroke-linecap", "round");
    let l1 = document.createElementNS(SVG_NS, "line");
    l1.setAttribute("x1", "12");
    l1.setAttribute("y1", "5");
    l1.setAttribute("x2", "12");
    l1.setAttribute("y2", "19");
    let l2 = document.createElementNS(SVG_NS, "line");
    l2.setAttribute("x1", "5");
    l2.setAttribute("y1", "12");
    l2.setAttribute("x2", "19");
    l2.setAttribute("y2", "12");
    plusSvg.appendChild(l1);
    plusSvg.appendChild(l2);
    addBox.appendChild(plusSvg);

    let addLbl = document.createElement("span");
    addLbl.className = "shortcut-label";
    addLbl.textContent = "Add shortcut";
    addBtn.appendChild(addBox);
    addBtn.appendChild(addLbl);
    addBtn.addEventListener("click", () => {
      document.getElementById("add-shortcut-dialog").showModal();
    });
    grid.appendChild(addBtn);
  }

  function syncCustomizeDialog() {
    if (!state) return;
    let curBg = state.startBg || "nebula-obsidian";
    document.querySelectorAll("#bg-gallery .bg-choice").forEach(btn => {
      btn.classList.toggle("active", btn.getAttribute("data-bg") === curBg);
    });
    document.getElementById("cust-brightness").value = String(state.startBgBrightness ?? 100);
    document.getElementById("cust-blur").value = String(state.startBgBlur ?? 0);
    document.getElementById("cust-logo").checked = Boolean(state.showLogo);
    document.getElementById("cust-search").checked = Boolean(state.showSearch);
    document.getElementById("cust-shortcuts").checked = Boolean(state.showShortcuts);
    document.getElementById("cust-minimal").checked = Boolean(state.minimalMode);
  }

  async function refresh() {
    state = await window.atomQuery("Atom:GetStartState", {});
    applyAppearance(state);

    let dot = document.getElementById("shield-dot");
    let txt = document.getElementById("shield-status-text");
    if (state.shield.enabled) {
      dot.className = "status-dot on";
      txt.textContent =
        state.shield.todayBlocked > 0
          ? `Shield active · ${state.shield.todayBlocked.toLocaleString()} blocked today`
          : "Shield active";
    } else {
      dot.className = "status-dot";
      txt.textContent = "Shield paused";
    }

    renderShortcuts(state.shortcuts);
    syncCustomizeDialog();
  }

  document.getElementById("search-form").addEventListener("submit", async ev => {
    ev.preventDefault();
    let raw = document.getElementById("search-input").value.trim();
    if (!raw) return;
    let direct = looksLikeUrl(raw);
    if (direct) {
      window.location.href = direct;
      return;
    }
    let target = await window.atomQuery("Atom:Search", { query: raw });
    if (target) {
      window.location.href = target;
    }
  });

  document.getElementById("shield-pill").addEventListener("click", () => {
    window.atomSend("Atom:OpenAbout", { url: "about:atom-privacy" });
  });

  document.getElementById("btn-customize").addEventListener("click", () => {
    syncCustomizeDialog();
    document.getElementById("customize-dialog").showModal();
  });

  document.getElementById("btn-close-sc-dlg").addEventListener("click", () => {
    document.getElementById("add-shortcut-dialog").close();
  });
  document.getElementById("btn-cancel-add").addEventListener("click", () => {
    document.getElementById("add-shortcut-dialog").close();
  });
  document.getElementById("btn-close-cust-dlg").addEventListener("click", () => {
    document.getElementById("customize-dialog").close();
  });

  document.getElementById("add-shortcut-form").addEventListener("submit", async ev => {
    ev.preventDefault();
    let title = document.getElementById("sc-title").value.trim();
    let url = document.getElementById("sc-url").value.trim();
    if (!title || !url || !state) return;
    if (!/^https?:\/\//i.test(url)) url = "https://" + url;
    await saveShortcuts([...(state.shortcuts || []), { title, url }]);
    document.getElementById("sc-title").value = "";
    document.getElementById("sc-url").value = "";
    document.getElementById("add-shortcut-dialog").close();
  });

  document.getElementById("bg-gallery").addEventListener("click", async ev => {
    let btn = ev.target.closest(".bg-choice");
    if (!btn || !state) return;
    let choice = btn.getAttribute("data-bg");
    if (choice === "custom") {
      document.getElementById("bg-file-input").click();
      return;
    }
    state.startBg = choice;
    state.minimalMode = false;
    await window.atomQuery("Atom:SaveStartPrefs", { startBg: choice, minimalMode: false });
    applyAppearance(state);
    syncCustomizeDialog();
  });

  document.getElementById("bg-file-input").addEventListener("change", ev => {
    let file = ev.target.files?.[0];
    if (!file || file.size > 3 * 1024 * 1024) return;
    let reader = new FileReader();
    reader.onload = async () => {
      let dataUrl = String(reader.result || "");
      if (!dataUrl.startsWith("data:image/")) return;
      state.startBg = "custom";
      state.startBgData = dataUrl;
      state.minimalMode = false;
      await window.atomQuery("Atom:SaveStartPrefs", { customBgData: dataUrl, minimalMode: false });
      applyAppearance(state);
      syncCustomizeDialog();
    };
    reader.readAsDataURL(file);
  });

  document.getElementById("cust-brightness").addEventListener("input", async ev => {
    if (!state) return;
    state.startBgBrightness = Number(ev.target.value);
    applyAppearance(state);
    await window.atomQuery("Atom:SaveStartPrefs", { startBgBrightness: state.startBgBrightness });
  });

  document.getElementById("cust-blur").addEventListener("input", async ev => {
    if (!state) return;
    state.startBgBlur = Number(ev.target.value);
    applyAppearance(state);
    await window.atomQuery("Atom:SaveStartPrefs", { startBgBlur: state.startBgBlur });
  });

  for (let [id, key] of [
    ["cust-logo", "showLogo"],
    ["cust-search", "showSearch"],
    ["cust-shortcuts", "showShortcuts"],
    ["cust-minimal", "minimalMode"],
  ]) {
    document.getElementById(id).addEventListener("change", async ev => {
      if (!state) return;
      state[key] = ev.target.checked;
      applyAppearance(state);
      await window.atomQuery("Atom:SaveStartPrefs", { [key]: state[key] });
    });
  }

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      refresh().catch(() => {});
    }
  });

  refresh().catch(console.error);
})();
