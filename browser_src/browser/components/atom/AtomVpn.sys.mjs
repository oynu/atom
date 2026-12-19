/* ATOM Real OS-Level Encrypted VPN Manager (WireGuard for Windows & Windows Native VPN) */

import { AtomShield } from "moz-src:///browser/components/atom/AtomShield.sys.mjs";

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  Subprocess: "resource://gre/modules/Subprocess.sys.mjs",
});

const WIREGUARD_CANDIDATES = [
  "C:\\Program Files\\WireGuard\\wireguard.exe",
  "C:\\Program Files (x86)\\WireGuard\\wireguard.exe",
];

function sanitizeTunnelName(raw) {
  return (
    String(raw || "atom-vpn")
      .replace(/\.conf$/i, "")
      .replace(/[^A-Za-z0-9_-]/g, "_")
      .slice(0, 32) || "atom-vpn"
  );
}

function parseWireGuardConf(text) {
  let endpoint = "";
  let dns = "";
  let address = "";
  let allowedIPs = "";
  for (let line of String(text || "").split(/\r?\n/)) {
    let clean = line.split("#")[0].trim();
    if (!clean || !clean.includes("=")) continue;
    let eq = clean.indexOf("=");
    let k = clean.slice(0, eq).trim().toLowerCase();
    let v = clean.slice(eq + 1).trim();
    if (k === "endpoint") endpoint = v;
    else if (k === "dns") dns = v;
    else if (k === "address") address = v;
    else if (k === "allowedips") allowedIPs = v;
  }
  return { endpoint, dns, address, allowedIPs };
}

export const AtomVpn = {
  _initialized: false,
  _wireguardExe: "",
  _profiles: [],
  _state: {
    status: "unconfigured", // unconfigured | disconnected | connecting | connected | error | killswitch_blocked
    activeProfileId: "",
    activeKind: "",
    serverLabel: "",
    dnsServers: "",
    lastError: "",
    wireguardInstalled: false,
    trafficProtected: false,
    killSwitch: false,
    scope: "system",
  },
  _healthTimer: null,
  _preConnectIcePref: false,
  _preConnectNoHostPref: false,

  get _vpnDir() {
    return PathUtils.join(PathUtils.profileDir, "atom-vpn");
  },

  init() {
    if (this._initialized) return;
    this._initialized = true;
    Services.obs.addObserver(this, "quit-application");
    Services.prefs.addObserver("atom.vpn.killSwitch", this);
    this._state.killSwitch = Services.prefs.getBoolPref("atom.vpn.killSwitch", false);
    this._fastStartupScan().catch(e => console.error("AtomVpn startup scan:", e));
  },

  async _fastStartupScan() {
    await this._findWireGuard();
    let wgProfiles = await this._scanStoredConfigs();
    let savedId = Services.prefs.getStringPref("atom.vpn.selectedProfile", "");
    if (wgProfiles.length > 0 || savedId.startsWith("ras:")) {
      await this.refreshState();
      if (
        Services.prefs.getBoolPref("atom.vpn.autoConnect", false) &&
        this._profiles.length > 0 &&
        this._state.status === "disconnected"
      ) {
        await this.connect(this._state.activeProfileId);
      }
    } else {
      this._profiles = [];
      this._state.status = "unconfigured";
      Services.obs.notifyObservers(null, "atom-vpn-updated");
    }
  },

  observe(_subject, topic, data) {
    if (topic === "quit-application") {
      if (this._healthTimer) {
        this._healthTimer.cancel();
        this._healthTimer = null;
      }
      try {
        Services.obs.removeObserver(this, "quit-application");
        Services.prefs.removeObserver("atom.vpn.killSwitch", this);
      } catch (_) {}
    } else if (topic === "nsPref:changed" && data === "atom.vpn.killSwitch") {
      this._state.killSwitch = Services.prefs.getBoolPref("atom.vpn.killSwitch", false);
      if (!this._state.killSwitch) {
        AtomShield.setKillSwitchEngaged(false);
        if (this._state.status === "killswitch_blocked") {
          this._state.status = this._profiles.length ? "disconnected" : "unconfigured";
        }
      }
      Services.obs.notifyObservers(null, "atom-vpn-updated");
    }
  },

  async _findWireGuard() {
    for (let p of WIREGUARD_CANDIDATES) {
      try {
        if (await IOUtils.exists(p)) {
          this._wireguardExe = p;
          this._state.wireguardInstalled = true;
          return p;
        }
      } catch (_) {}
    }
    this._wireguardExe = "";
    this._state.wireguardInstalled = false;
    return "";
  },

  async _runCommand(exe, args) {
    let proc = await lazy.Subprocess.call({
      command: exe,
      arguments: args,
      stdout: "pipe",
      stderr: "pipe",
    });
    let stdout = "";
    let stderr = "";
    try {
      while (true) {
        let chunk = await proc.stdout.readString();
        if (!chunk) break;
        stdout += chunk;
      }
    } catch (_) {}
    try {
      while (true) {
        let chunk = await proc.stderr.readString();
        if (!chunk) break;
        stderr += chunk;
      }
    } catch (_) {}
    let { exitCode } = await proc.wait();
    return { exitCode, stdout: stdout.trim(), stderr: stderr.trim() };
  },

  async _queryOsTunnels() {
    try {
      let ps =
        "$wg = @(Get-Service 'WireGuardTunnel$*' -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Running' } | ForEach-Object { $_.Name -replace '^WireGuardTunnel\\$','' }); " +
        "$ras = @(Get-VpnConnection -ErrorAction SilentlyContinue | ForEach-Object { [PSCustomObject]@{ name=$_.Name; server=$_.ServerAddress; status=[string]$_.ConnectionStatus } }); " +
        "@{ wgActive = $wg; ras = $ras } | ConvertTo-Json -Compress -Depth 4";
      let res = await this._runCommand("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        ps,
      ]);
      if (res.exitCode === 0 && res.stdout) {
        return JSON.parse(res.stdout);
      }
    } catch (e) {
      console.error("AtomVpn _queryOsTunnels:", e);
    }
    return { wgActive: [], ras: [] };
  },

  async _scanStoredConfigs() {
    let wgProfiles = [];
    try {
      await IOUtils.makeDirectory(this._vpnDir, { ignoreExisting: true, createAncestors: true });
      let entries = await IOUtils.getChildren(this._vpnDir);
      for (let child of entries) {
        if (!child.toLowerCase().endsWith(".conf")) continue;
        let base = PathUtils.filename(child);
        let id = sanitizeTunnelName(base);
        let parsed = { endpoint: "", dns: "", address: "", allowedIPs: "" };
        try {
          parsed = parseWireGuardConf(await IOUtils.readUTF8(child));
        } catch (_) {}
        wgProfiles.push({
          id: "wg:" + id,
          tunnelName: id,
          name: base.replace(/\.conf$/i, ""),
          kind: "wireguard",
          path: child,
          serverLabel: parsed.endpoint || "WireGuard Tunnel",
          dnsServers: parsed.dns,
        });
      }
    } catch (_) {}
    return wgProfiles;
  },

  async refreshState() {
    await this._findWireGuard();
    let wgProfiles = await this._scanStoredConfigs();
    let osState = await this._queryOsTunnels();

    let rasList = Array.isArray(osState.ras)
      ? osState.ras
      : osState.ras && osState.ras.name
        ? [osState.ras]
        : [];
    let rasProfiles = rasList.map(r => ({
      id: "ras:" + r.name,
      tunnelName: r.name,
      name: r.name,
      kind: "ras",
      serverLabel: r.server || "Windows VPN Profile",
      dnsServers: "",
      osStatus: r.status,
    }));

    this._profiles = [...wgProfiles, ...rasProfiles];

    let activeWg = Array.isArray(osState.wgActive)
      ? osState.wgActive
      : osState.wgActive
        ? [osState.wgActive]
        : [];

    let connectedProfile =
      wgProfiles.find(p => activeWg.includes(p.tunnelName)) ||
      rasProfiles.find(p => String(p.osStatus).toLowerCase() === "connected") ||
      null;

    let wasConnected = this._state.status === "connected" && this._state.trafficProtected;
    let savedId = Services.prefs.getStringPref("atom.vpn.selectedProfile", "");

    if (connectedProfile) {
      this._state.status = "connected";
      this._state.activeProfileId = connectedProfile.id;
      this._state.activeKind = connectedProfile.kind;
      this._state.serverLabel = connectedProfile.serverLabel;
      this._state.dnsServers = connectedProfile.dnsServers || "";
      this._state.trafficProtected = true;
      this._state.lastError = "";
      AtomShield.setKillSwitchEngaged(false);
      this._enableLeakProtection();
      this._ensureHealthPoll();
    } else if (wasConnected && this._state.killSwitch) {
      this._state.status = "killswitch_blocked";
      this._state.trafficProtected = false;
      this._state.lastError =
        "VPN tunnel dropped unexpectedly. Kill-switch is blocking outbound web traffic.";
      AtomShield.setKillSwitchEngaged(true);
    } else {
      AtomShield.setKillSwitchEngaged(false);
      this._disableLeakProtection();
      if (this._profiles.length === 0) {
        this._state.status = "unconfigured";
        this._state.activeProfileId = "";
        this._state.serverLabel = "";
      } else {
        this._state.status = "disconnected";
        let match = this._profiles.find(p => p.id === savedId) || this._profiles[0];
        this._state.activeProfileId = match.id;
        this._state.activeKind = match.kind;
        this._state.serverLabel = match.serverLabel;
        this._state.dnsServers = match.dnsServers || "";
      }
      this._state.trafficProtected = false;
    }

    Services.obs.notifyObservers(null, "atom-vpn-updated");
    return this.getStatus();
  },

  _enableLeakProtection() {
    try {
      this._preConnectIcePref = Services.prefs.getBoolPref(
        "media.peerconnection.ice.default_address_only",
        false
      );
      this._preConnectNoHostPref = Services.prefs.getBoolPref(
        "media.peerconnection.ice.no_host",
        false
      );
      Services.prefs.setBoolPref("media.peerconnection.ice.default_address_only", true);
      Services.prefs.setBoolPref("media.peerconnection.ice.no_host", true);
    } catch (_) {}
  },

  _disableLeakProtection() {
    try {
      if (!this._preConnectIcePref) {
        Services.prefs.setBoolPref("media.peerconnection.ice.default_address_only", false);
      }
      if (!this._preConnectNoHostPref) {
        Services.prefs.setBoolPref("media.peerconnection.ice.no_host", false);
      }
    } catch (_) {}
  },

  _ensureHealthPoll() {
    if (this._healthTimer) return;
    let timer = Cc["@mozilla.org/timer;1"].createInstance(Ci.nsITimer);
    this._healthTimer = timer;
    timer.initWithCallback(
      () => {
        if (this._state.status !== "connected") {
          timer.cancel();
          this._healthTimer = null;
          return;
        }
        this.refreshState().catch(() => {});
      },
      10000,
      Ci.nsITimer.TYPE_REPEATING_SLACK
    );
  },

  selectProfile(profileId) {
    let found = this._profiles.find(p => p.id === profileId);
    if (!found) return false;
    Services.prefs.setStringPref("atom.vpn.selectedProfile", found.id);
    if (this._state.status !== "connected") {
      this._state.activeProfileId = found.id;
      this._state.activeKind = found.kind;
      this._state.serverLabel = found.serverLabel;
      this._state.dnsServers = found.dnsServers || "";
      Services.obs.notifyObservers(null, "atom-vpn-updated");
    }
    return true;
  },

  async removeProfile(profileId) {
    let found = this._profiles.find(p => p.id === profileId);
    if (!found || found.kind !== "wireguard" || !found.path) return false;
    if (this._state.status === "connected" && this._state.activeProfileId === found.id) {
      await this.disconnect();
    }
    await IOUtils.remove(found.path, { ignoreAbsent: true });
    await this.refreshState();
    return true;
  },

  async importWireGuardConfig(sourcePath) {
    if (!sourcePath) throw new Error("No configuration file selected.");
    let raw = await IOUtils.readUTF8(sourcePath);
    let parsed = parseWireGuardConf(raw);
    if (!raw.includes("[Interface]") || !raw.includes("[Peer]") || !parsed.endpoint) {
      throw new Error("Invalid WireGuard .conf file (missing [Interface], [Peer], or Endpoint).");
    }
    await IOUtils.makeDirectory(this._vpnDir, { ignoreExisting: true, createAncestors: true });
    let safeName = sanitizeTunnelName(PathUtils.filename(sourcePath));
    let dest = PathUtils.join(this._vpnDir, `${safeName}.conf`);
    await IOUtils.writeUTF8(dest, raw);
    Services.prefs.setStringPref("atom.vpn.selectedProfile", "wg:" + safeName);
    await this.refreshState();
    return this.getStatus();
  },

  async connect(profileId) {
    await this.refreshState();
    let target =
      this._profiles.find(p => p.id === (profileId || this._state.activeProfileId)) ||
      this._profiles[0];

    if (!target) {
      this._state.status = "unconfigured";
      this._state.lastError =
        "No VPN profile configured. Import a WireGuard .conf file or add a Windows VPN connection.";
      Services.obs.notifyObservers(null, "atom-vpn-updated");
      return this.getStatus();
    }

    this._state.status = "connecting";
    this._state.lastError = "";
    Services.obs.notifyObservers(null, "atom-vpn-updated");

    if (target.kind === "wireguard") {
      if (!this._wireguardExe) {
        this._state.status = "error";
        this._state.lastError =
          "WireGuard for Windows (C:\\Program Files\\WireGuard\\wireguard.exe) is required to run WireGuard tunnels.";
        Services.obs.notifyObservers(null, "atom-vpn-updated");
        return this.getStatus();
      }
      let res = await this._runCommand(this._wireguardExe, [
        "/installtunnelservice",
        target.path,
      ]);
      if (res.exitCode !== 0) {
        this._state.status = "error";
        this._state.lastError =
          res.stderr ||
          res.stdout ||
          `WireGuard returned exit code ${res.exitCode} (Administrator privileges may be required to install a tunnel service).`;
        Services.obs.notifyObservers(null, "atom-vpn-updated");
        return this.getStatus();
      }
    } else if (target.kind === "ras") {
      let res = await this._runCommand("C:\\Windows\\System32\\rasdial.exe", [
        target.tunnelName,
      ]);
      if (res.exitCode !== 0) {
        this._state.status = "error";
        this._state.lastError = res.stderr || res.stdout || `rasdial failed (code ${res.exitCode}).`;
        Services.obs.notifyObservers(null, "atom-vpn-updated");
        return this.getStatus();
      }
    }

    await new Promise(r => Services.tm.dispatchToMainThread(() => r()));
    await this.refreshState();
    if (this._state.status !== "connected") {
      this._state.status = "error";
      if (!this._state.lastError) {
        this._state.lastError = "Windows did not confirm an active encrypted tunnel.";
      }
      Services.obs.notifyObservers(null, "atom-vpn-updated");
    }
    return this.getStatus();
  },

  async disconnect() {
    AtomShield.setKillSwitchEngaged(false);
    let target = this._profiles.find(p => p.id === this._state.activeProfileId);
    if (target?.kind === "wireguard" && this._wireguardExe) {
      await this._runCommand(this._wireguardExe, ["/uninstalltunnelservice", target.tunnelName]);
    } else if (target?.kind === "ras") {
      await this._runCommand("C:\\Windows\\System32\\rasdial.exe", [
        target.tunnelName,
        "/DISCONNECT",
      ]);
    }
    if (this._healthTimer) {
      this._healthTimer.cancel();
      this._healthTimer = null;
    }
    this._state.status = this._profiles.length ? "disconnected" : "unconfigured";
    this._state.trafficProtected = false;
    this._state.lastError = "";
    this._disableLeakProtection();
    await this.refreshState();
    return this.getStatus();
  },

  getStatus() {
    return {
      ...this._state,
      killSwitch: Services.prefs.getBoolPref("atom.vpn.killSwitch", false),
      autoConnect: Services.prefs.getBoolPref("atom.vpn.autoConnect", false),
      profiles: this._profiles.map(p => ({ ...p })),
    };
  },
};
