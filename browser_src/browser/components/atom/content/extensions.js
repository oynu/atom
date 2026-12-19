/* ATOM Native Extensions Manager Controller */
(function () {
  "use strict";

  const { AddonManager } = ChromeUtils.importESModule(
    "resource://gre/modules/AddonManager.sys.mjs"
  );
  const { CustomizableUI } = ChromeUtils.importESModule(
    "moz-src:///browser/components/customizableui/CustomizableUI.sys.mjs"
  );
  const { toast } = window.AtomPageShared;

  const FALLBACK_ICON = "chrome://browser/content/atom/icons/extensions.svg";

  function formatPerms(addon) {
    let perms = [];
    let up = addon.userPermissions;
    if (up) {
      if (Array.isArray(up.permissions)) perms.push(...up.permissions);
      if (Array.isArray(up.origins)) perms.push(...up.origins);
    }
    return perms;
  }

  function getWidgetId(addon) {
    try {
      let clean = addon.id.toLowerCase().replace(/[^a-z0-9_-]/g, "_");
      let candidates = [`${clean}-browser-action`, `${clean}_-browser-action`];
      for (let c of candidates) {
        if (CustomizableUI.getWidget(c)) return c;
      }
    } catch (_) {}
    return null;
  }

  function signedLabel(addon) {
    if (addon.signedState === AddonManager.SIGNEDSTATE_SIGNED || addon.signedState === AddonManager.SIGNEDSTATE_PRELIMINARY) {
      return ["Verified signature", "badge badge-ok"];
    }
    if (addon.signedState === AddonManager.SIGNEDSTATE_NOT_REQUIRED) {
      return ["Local / Unsigned", "badge"];
    }
    return ["Unverified signature", "badge badge-warn"];
  }

  async function render() {
    window.AtomPageShared.applyTheme();
    let listEl = document.getElementById("ext-list");
    listEl.textContent = "";

    let addons = await AddonManager.getAddonsByTypes(["extension"]);
    let visible = addons.filter(a => !a.hidden && !a.isSystem && !a.isBuiltin);

    if (visible.length === 0) {
      let card = document.createElement("div");
      card.className = "glass-card";
      let h = document.createElement("h2");
      h.className = "section-title";
      h.textContent = "No Optional Extensions Installed";
      let p = document.createElement("p");
      p.className = "section-sub";
      p.style.marginBottom = "0";
      p.textContent =
        "ATOM remains clean and lightweight. Signed .xpi WebExtensions you install appear here with enable/disable, toolbar pinning, permission inspection, update, and removal controls.";
      card.appendChild(h);
      card.appendChild(p);
      listEl.appendChild(card);
      return;
    }

    for (let addon of visible) {
      let card = document.createElement("div");
      card.className = "glass-card ext-card";

      let top = document.createElement("div");
      top.className = "ext-top";

      let idBox = document.createElement("div");
      idBox.className = "ext-id";
      let img = document.createElement("img");
      img.className = "ext-icon";
      img.src = addon.iconURL || addon.icon64URL || FALLBACK_ICON;
      img.alt = addon.name;

      let meta = document.createElement("div");
      meta.className = "ext-meta";
      let title = document.createElement("span");
      title.className = "ext-title";
      title.textContent = addon.name;

      let sub = document.createElement("span");
      sub.className = "ext-sub";
      let creatorName = addon.creator?.name || "Publisher not specified";
      sub.textContent = `v${addon.version || "?"} · ${creatorName}`;

      let desc = document.createElement("span");
      desc.className = "ext-sub";
      desc.textContent = addon.description || "";

      meta.appendChild(title);
      meta.appendChild(sub);
      if (addon.description) meta.appendChild(desc);

      idBox.appendChild(img);
      idBox.appendChild(meta);

      let actions = document.createElement("div");
      actions.className = "ext-actions";

      let [sigTxt, sigCls] = signedLabel(addon);
      let sigBadge = document.createElement("span");
      sigBadge.className = sigCls;
      sigBadge.textContent = sigTxt;

      let detailsBtn = document.createElement("button");
      detailsBtn.type = "button";
      detailsBtn.className = "btn";
      detailsBtn.textContent = "Details";

      let widgetId = getWidgetId(addon);
      if (widgetId) {
        let placement = CustomizableUI.getPlacementOfWidget(widgetId);
        let isPinned = placement?.area === CustomizableUI.AREA_NAVBAR;
        let pinBtn = document.createElement("button");
        pinBtn.type = "button";
        pinBtn.className = "btn";
        pinBtn.textContent = isPinned ? "Unpin" : "Pin to Toolbar";
        pinBtn.addEventListener("click", () => {
          if (isPinned) {
            CustomizableUI.removeWidgetFromArea(widgetId);
            toast(`Unpinned ${addon.name}`);
          } else {
            CustomizableUI.addWidgetToArea(widgetId, CustomizableUI.AREA_NAVBAR);
            toast(`Pinned ${addon.name} to toolbar`);
          }
          render();
        });
        actions.appendChild(pinBtn);
      }

      let swLabel = document.createElement("label");
      swLabel.className = "switch";
      let sw = document.createElement("input");
      sw.type = "checkbox";
      sw.checked = addon.isActive;
      sw.addEventListener("change", async () => {
        try {
          if (sw.checked) {
            await addon.enable();
            toast(`Enabled ${addon.name}`);
          } else {
            await addon.disable();
            toast(`Disabled ${addon.name}`);
          }
          render();
        } catch (err) {
          toast("Failed: " + err.message);
          render();
        }
      });
      let slider = document.createElement("span");
      slider.className = "slider";
      swLabel.appendChild(sw);
      swLabel.appendChild(slider);

      let rmBtn = document.createElement("button");
      rmBtn.type = "button";
      rmBtn.className = "btn btn-danger";
      rmBtn.textContent = "Remove";
      rmBtn.addEventListener("click", async () => {
        try {
          await addon.uninstall();
          toast(`Removed ${addon.name}`);
          render();
        } catch (err) {
          toast("Remove failed: " + err.message);
        }
      });

      actions.appendChild(sigBadge);
      actions.appendChild(detailsBtn);
      actions.appendChild(swLabel);
      actions.appendChild(rmBtn);
      top.appendChild(idBox);
      top.appendChild(actions);
      card.appendChild(top);

      let detailsBox = document.createElement("div");
      detailsBox.className = "ext-details";
      let idLine = document.createElement("div");
      idLine.className = "ext-sub mono";
      idLine.textContent = `Extension ID: ${addon.id}`;
      detailsBox.appendChild(idLine);

      let permLabel = document.createElement("div");
      permLabel.className = "ext-sub";
      permLabel.textContent = "Granted permissions:";
      detailsBox.appendChild(permLabel);

      let perms = formatPerms(addon);
      let permWrap = document.createElement("div");
      permWrap.className = "perm-list";
      if (perms.length === 0) {
        let b = document.createElement("span");
        b.className = "badge";
        b.textContent = "No special permissions requested";
        permWrap.appendChild(b);
      } else {
        for (let p of perms) {
          let b = document.createElement("span");
          b.className = "badge mono";
          b.textContent = p;
          permWrap.appendChild(b);
        }
      }
      detailsBox.appendChild(permWrap);
      card.appendChild(detailsBox);

      detailsBtn.addEventListener("click", () => {
        detailsBox.classList.toggle("open");
      });

      listEl.appendChild(card);
    }
  }

  document.getElementById("btn-check-updates").addEventListener("click", async () => {
    toast("Checking extensions for updates...");
    try {
      let addons = await AddonManager.getAddonsByTypes(["extension"]);
      let visible = addons.filter(a => !a.hidden && !a.isSystem && !a.isBuiltin);
      let found = 0;
      for (let addon of visible) {
        await new Promise(resolve => {
          addon.findUpdates(
            {
              onUpdateAvailable: (_a, install) => {
                found += 1;
                install.install().catch(() => {});
              },
              onUpdateFinished: () => resolve(),
            },
            AddonManager.UPDATE_WHEN_USER_REQUESTED
          );
        });
      }
      toast(found > 0 ? `Installed ${found} extension update(s)` : "All extensions are up to date");
      render();
    } catch (err) {
      toast("Update check failed: " + err.message);
    }
  });

  document.getElementById("btn-install-xpi").addEventListener("click", () => {
    try {
      let fp = Cc["@mozilla.org/filepicker;1"].createInstance(Ci.nsIFilePicker);
      fp.init(window.browsingContext, "Select Signed Extension (.xpi)", Ci.nsIFilePicker.modeOpen);
      fp.appendFilter("Browser Extension (*.xpi)", "*.xpi");
      fp.open(async res => {
        if (res !== Ci.nsIFilePicker.returnOK || !fp.file) return;
        try {
          let install = await AddonManager.getInstallForFile(fp.file, "application/x-xpinstall");
          await install.install();
          toast("Extension installed");
          render();
        } catch (err) {
          toast("Install failed: " + err.message);
        }
      });
    } catch (err) {
      toast("File picker error: " + err.message);
    }
  });

  const addonListener = {
    onInstalled: () => render(),
    onUninstalled: () => render(),
    onEnabled: () => render(),
    onDisabled: () => render(),
  };
  AddonManager.addAddonListener(addonListener);
  window.addEventListener(
    "unload",
    () => {
      try {
        AddonManager.removeAddonListener(addonListener);
      } catch (_) {}
    },
    { once: true }
  );

  render().catch(console.error);
})();
