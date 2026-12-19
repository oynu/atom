/* ATOM Native Downloads Manager with Honest Reputation Status */
(function () {
  "use strict";

  const { Downloads } = ChromeUtils.importESModule("resource://gre/modules/Downloads.sys.mjs");
  const { toast } = window.AtomPageShared;

  let downloadList = null;

  function formatBytes(n) {
    let bytes = Number(n || 0);
    if (bytes <= 0) return "0 B";
    let units = ["B", "KB", "MB", "GB"];
    let i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
    return (bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1) + " " + units[i];
  }

  function securityInfo(dl) {
    if (dl.error?.becauseBlockedByReputationCheck) {
      let verdict = dl.error.reputationCheckVerdict;
      let reason =
        verdict === Downloads.Error.BLOCK_VERDICT_MALWARE
          ? "Blocked: Known malware signature"
          : verdict === Downloads.Error.BLOCK_VERDICT_UNWANTED
            ? "Blocked: Potentially unwanted software"
            : "Blocked: Uncommon or suspicious download";
      return { text: reason, cls: "badge badge-danger", dangerous: true };
    }
    if (dl.error?.becauseBlockedByParentalControls || dl.error?.becauseBlocked) {
      return { text: "Blocked by system policy", cls: "badge badge-danger", dangerous: true };
    }
    if (!dl.succeeded) {
      if (dl.canceled) return { text: "Paused / Canceled", cls: "badge", dangerous: false };
      if (dl.error) return { text: "Failed", cls: "badge badge-warn", dangerous: false };
      return { text: "Downloading...", cls: "badge", dangerous: false };
    }
    let scanEnabled = Services.prefs.getBoolPref("browser.safebrowsing.downloads.remote.enabled", true);
    if (!scanEnabled) {
      return { text: "Not scanned (reputation check disabled)", cls: "badge badge-warn", dangerous: false };
    }
    return { text: "Not flagged by Safe Browsing (not locally scanned)", cls: "badge", dangerous: false };
  }

  async function render() {
    window.AtomPageShared.applyTheme();
    try {
      let dir = await Downloads.getPreferredDownloadsDirectory();
      document.getElementById("dl-folder-summary").textContent = "Saving files to: " + dir;
    } catch (_) {}

    let listEl = document.getElementById("dl-list");
    listEl.textContent = "";

    let items = downloadList ? await downloadList.getAll() : [];
    items = [...items].reverse();

    if (items.length === 0) {
      let card = document.createElement("div");
      card.className = "glass-card";
      let h = document.createElement("h2");
      h.className = "section-title";
      h.textContent = "No Downloads Yet";
      let p = document.createElement("p");
      p.className = "section-sub";
      p.style.marginBottom = "0";
      p.textContent = "Files you download appear here with pause, resume, folder reveal, and reputation check status.";
      card.appendChild(h);
      card.appendChild(p);
      listEl.appendChild(card);
      return;
    }

    for (let dl of items) {
      let card = document.createElement("div");
      card.className = "glass-card dl-card";

      let top = document.createElement("div");
      top.className = "dl-top";

      let info = document.createElement("div");
      info.className = "dl-info";

      let nameEl = document.createElement("div");
      nameEl.className = "dl-name";
      let fileName = dl.target?.path ? PathUtils.filename(dl.target.path) : dl.source?.url || "Download";
      nameEl.textContent = fileName;

      let sourceHost = "";
      try {
        sourceHost = new URL(dl.source?.url || "").hostname;
      } catch (_) {}

      let metaEl = document.createElement("div");
      metaEl.className = "dl-meta mono";
      let sizeStr = dl.totalBytes > 0
        ? `${formatBytes(dl.currentBytes)} / ${formatBytes(dl.totalBytes)}`
        : formatBytes(dl.currentBytes);
      metaEl.textContent = [sourceHost, sizeStr].filter(Boolean).join(" · ");

      info.appendChild(nameEl);
      info.appendChild(metaEl);

      let sec = securityInfo(dl);
      let acts = document.createElement("div");
      acts.className = "dl-actions";

      let badge = document.createElement("span");
      badge.className = sec.cls;
      badge.textContent = sec.text;
      acts.appendChild(badge);

      if (!dl.stopped && !dl.succeeded) {
        let pauseBtn = document.createElement("button");
        pauseBtn.type = "button";
        pauseBtn.className = "btn";
        pauseBtn.textContent = "Pause";
        pauseBtn.addEventListener("click", () => dl.cancel().then(render));

        let cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "btn btn-danger";
        cancelBtn.textContent = "Cancel";
        cancelBtn.addEventListener("click", async () => {
          await dl.finalize(true);
          downloadList.remove(dl);
          render();
        });
        acts.appendChild(pauseBtn);
        acts.appendChild(cancelBtn);
      } else if (dl.canceled && dl.hasPartialData) {
        let resBtn = document.createElement("button");
        resBtn.type = "button";
        resBtn.className = "btn btn-primary";
        resBtn.textContent = "Resume";
        resBtn.addEventListener("click", () => dl.start().then(render));
        acts.appendChild(resBtn);
      } else if (dl.error && !sec.dangerous) {
        let retryBtn = document.createElement("button");
        retryBtn.type = "button";
        retryBtn.className = "btn";
        retryBtn.textContent = "Retry";
        retryBtn.addEventListener("click", () => dl.start().then(render));
        acts.appendChild(retryBtn);
      }

      if (dl.succeeded && dl.target?.path) {
        let openBtn = document.createElement("button");
        openBtn.type = "button";
        openBtn.className = "btn btn-primary";
        openBtn.textContent = "Open File";
        openBtn.addEventListener("click", () => {
          dl.launch().catch(err => toast("Could not open file: " + err.message));
        });

        let showBtn = document.createElement("button");
        showBtn.type = "button";
        showBtn.className = "btn";
        showBtn.textContent = "Show in Folder";
        showBtn.addEventListener("click", () => {
          dl.showContainingDirectory().catch(err => toast("Folder error: " + err.message));
        });
        acts.appendChild(openBtn);
        acts.appendChild(showBtn);
      }

      let rmBtn = document.createElement("button");
      rmBtn.type = "button";
      rmBtn.className = "btn";
      rmBtn.textContent = "Remove";
      rmBtn.addEventListener("click", async () => {
        await dl.finalize(true).catch(() => {});
        await downloadList.remove(dl);
        render();
      });
      acts.appendChild(rmBtn);

      top.appendChild(info);
      top.appendChild(acts);
      card.appendChild(top);

      if (!dl.stopped && dl.hasProgress) {
        let prog = document.createElement("progress");
        prog.className = "dl-progress";
        prog.max = 100;
        prog.value = dl.progress || 0;
        card.appendChild(prog);
      }

      if (sec.dangerous) {
        let warn = document.createElement("div");
        warn.className = "dl-warning";
        let wTxt = document.createElement("span");
        wTxt.textContent =
          "This file was flagged as potentially dangerous. Do not open it unless you are certain of its source.";
        let delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "btn btn-danger";
        delBtn.textContent = "Delete File";
        delBtn.addEventListener("click", async () => {
          await dl.confirmBlock().catch(() => {});
          await downloadList.remove(dl);
          toast("Blocked file deleted");
          render();
        });
        warn.appendChild(wTxt);
        warn.appendChild(delBtn);
        card.appendChild(warn);
      }

      listEl.appendChild(card);
    }
  }

  document.getElementById("btn-dl-folder").addEventListener("click", () => {
    let fp = Cc["@mozilla.org/filepicker;1"].createInstance(Ci.nsIFilePicker);
    fp.init(window.browsingContext, "Select Download Folder", Ci.nsIFilePicker.modeGetFolder);
    fp.open(res => {
      if (res !== Ci.nsIFilePicker.returnOK || !fp.file) return;
      Services.prefs.setComplexValue("browser.download.dir", Ci.nsIFile, fp.file);
      Services.prefs.setIntPref("browser.download.folderList", 2);
      Services.prefs.setBoolPref("browser.download.useDownloadDir", true);
      toast("Download location updated");
      render();
    });
  });

  document.getElementById("btn-clear-finished").addEventListener("click", async () => {
    if (!downloadList) return;
    await downloadList.removeFinished();
    toast("Cleared finished downloads");
    render();
  });

  async function init() {
    downloadList = await Downloads.getList(Downloads.ALL);
    const view = {
      onDownloadAdded: () => render(),
      onDownloadChanged: () => render(),
      onDownloadRemoved: () => render(),
    };
    await downloadList.addView(view);
    window.addEventListener(
      "unload",
      () => {
        try {
          downloadList.removeView(view);
        } catch (_) {}
      },
      { once: true }
    );
    await render();
  }

  init().catch(console.error);
})();
