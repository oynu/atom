/* ATOM Shared Theme, Accent, Reduced Effects & Accessible Toast Helper for Chrome-Privileged Internal Pages */
(function () {
  "use strict";

  const ACCENT_MAP = {
    monochrome: { dark: "#D7D9DE", darkInk: "#08090C", light: "#141518", lightInk: "#F5F5F7" },
    silver: { dark: "#D7D9DE", darkInk: "#08090C", light: "#52525B", lightInk: "#FFFFFF" },
    slate: { dark: "#94A3B8", darkInk: "#08090C", light: "#334155", lightInk: "#FFFFFF" },
    graphite: { dark: "#A1A1AA", darkInk: "#08090C", light: "#27272A", lightInk: "#FFFFFF" },
    emerald: { dark: "#34D399", darkInk: "#052E16", light: "#059669", lightInk: "#FFFFFF" },
    amber: { dark: "#FBBF24", darkInk: "#271400", light: "#B45309", lightInk: "#FFFFFF" },
  };

  function resolveAccent(accentVal, effectiveTheme, monochrome) {
    let isLight = effectiveTheme === "light";
    if (monochrome) {
      return isLight
        ? { accent: "#141518", ink: "#F5F5F7" }
        : { accent: "#D7D9DE", ink: "#08090C" };
    }
    if (accentVal && accentVal.startsWith("#") && /^#[0-9a-fA-F]{6}$/.test(accentVal)) {
      let r = parseInt(accentVal.slice(1, 3), 16);
      let g = parseInt(accentVal.slice(3, 5), 16);
      let b = parseInt(accentVal.slice(5, 7), 16);
      let luma = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      return { accent: accentVal, ink: luma > 0.56 ? "#08090C" : "#F5F5F7" };
    }
    let item = ACCENT_MAP[accentVal] || ACCENT_MAP.monochrome;
    return {
      accent: isLight ? item.light : item.dark,
      ink: isLight ? item.lightInk : item.darkInk,
    };
  }

  function applyThemeFromPrefs() {
    let prefTheme = Services.prefs.getStringPref("atom.ui.theme", "dark");
    let monochrome = Services.prefs.getBoolPref("atom.ui.monochrome", false) || prefTheme === "mono";
    let effective = prefTheme === "mono" ? "dark" : prefTheme;
    if (prefTheme === "system") {
      effective = window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
    }
    let root = document.documentElement;
    root.setAttribute("data-theme", effective);
    root.setAttribute("data-mono", monochrome ? "true" : "false");

    let transparency = Math.max(40, Math.min(100, Services.prefs.getIntPref("atom.ui.transparency", 78)));
    root.style.setProperty("--glass-alpha", (transparency / 100).toFixed(2));

    let reducedEffects = Services.prefs.getBoolPref("atom.ui.reducedEffects", false);
    let reducedMotion = Services.prefs.getBoolPref("atom.ui.reducedMotion", false);
    root.setAttribute("data-reduced-effects", reducedEffects ? "true" : "false");
    root.setAttribute("data-reduced-motion", reducedMotion ? "true" : "false");

    let accentPref = Services.prefs.getStringPref("atom.ui.accentColor", "monochrome");
    let { accent, ink } = resolveAccent(accentPref, effective, monochrome);
    root.style.setProperty("--accent", accent);
    root.style.setProperty("--accent-ink", ink);
  }

  function toast(msg) {
    let el = document.getElementById("atom-toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "atom-toast";
      el.className = "toast";
      el.setAttribute("role", "status");
      el.setAttribute("aria-live", "polite");
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(el._timer);
    el._timer = setTimeout(() => el.classList.remove("show"), 2400);
  }

  const WATCHED = [
    "atom.ui.theme",
    "atom.ui.monochrome",
    "atom.ui.accentColor",
    "atom.ui.transparency",
    "atom.ui.reducedEffects",
    "atom.ui.reducedMotion",
  ];
  const themeObserver = { observe: () => applyThemeFromPrefs() };
  for (let p of WATCHED) {
    Services.prefs.addObserver(p, themeObserver);
  }
  const mq = window.matchMedia?.("(prefers-color-scheme: light)");
  const onMqChange = () => applyThemeFromPrefs();
  mq?.addEventListener?.("change", onMqChange);

  window.addEventListener(
    "unload",
    () => {
      for (let p of WATCHED) {
        try {
          Services.prefs.removeObserver(p, themeObserver);
        } catch (_) {}
      }
      mq?.removeEventListener?.("change", onMqChange);
    },
    { once: true }
  );

  applyThemeFromPrefs();

  window.AtomPageShared = {
    applyTheme: applyThemeFromPrefs,
    toast,
    resolveAccent,
  };
})();
