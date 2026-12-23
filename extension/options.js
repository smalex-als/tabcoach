const DEFAULT_SETTINGS = {
  localServerEnabled: true,
  serverBaseUrl: "http://127.0.0.1:3847",
  autoCloseDuplicates: true,
  fetchDiagnostics: true,
  syncIntervalMinutes: 1,
  switcherOpenLeft: false,
  showRecentTabIndent: true,
  openNearSimilarTabs: true,
  badgeMode: "both",
  smartGroupMode: "off",
  smartGroupRules: "",
  workspaceLaunchGroups: []
};

const form = document.getElementById("settingsForm");
const status = document.getElementById("status");
const resetButton = document.getElementById("resetButton");
const statsButton = document.getElementById("statsButton");
const fields = {
  localServerEnabled: document.getElementById("localServerEnabled"),
  serverBaseUrl: document.getElementById("serverBaseUrl"),
  autoCloseDuplicates: document.getElementById("autoCloseDuplicates"),
  fetchDiagnostics: document.getElementById("fetchDiagnostics"),
  syncIntervalMinutes: document.getElementById("syncIntervalMinutes"),
  switcherOpenLeft: document.getElementById("switcherOpenLeft"),
  showRecentTabIndent: document.getElementById("showRecentTabIndent"),
  openNearSimilarTabs: document.getElementById("openNearSimilarTabs"),
  badgeMode: document.getElementById("badgeMode"),
  smartGroupMode: document.getElementById("smartGroupMode"),
  smartGroupRules: document.getElementById("smartGroupRules"),
  workspaceLaunchGroups: document.getElementById("workspaceLaunchGroups")
};

let statusTimer = null;

function showStatus(message, tone = "success") {
  status.textContent = message;
  status.dataset.tone = tone;
  if (statusTimer !== null) {
    clearTimeout(statusTimer);
  }

  statusTimer = setTimeout(() => {
    statusTimer = null;
    status.textContent = "";
    delete status.dataset.tone;
  }, 1800);
}

function sanitizeServerBaseUrl(value) {
  return value.trim().replace(/\/+$/, "");
}

function sanitizeWorkspaceUrl(rawUrl) {
  if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) {
    return "";
  }

  try {
    const parsed = new URL(rawUrl.trim());
    if (!["http:", "https:"].includes(parsed.protocol)) {
      return "";
    }

    return parsed.toString();
  } catch {
    return "";
  }
}

function getWorkspaceLaunchGroupId(group, index) {
  if (typeof group?.id === "string" && group.id.trim().length > 0) {
    return group.id.trim();
  }

  if (typeof group?.label === "string" && group.label.trim().length > 0) {
    const slug = group.label
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    if (slug) {
      return slug;
    }
  }

  return `workspace-${index + 1}`;
}

function sanitizeWorkspaceLaunchGroups(groups) {
  return groups
    .map((group, index) => {
      const label = typeof group?.label === "string" ? group.label.trim() : "";
      const urls = Array.isArray(group?.urls)
        ? [...new Set(group.urls.map(sanitizeWorkspaceUrl).filter(Boolean))]
        : [];

      return {
        id: getWorkspaceLaunchGroupId(group, index),
        label,
        urls
      };
    })
    .filter((group) => group.label && group.urls.length > 0);
}

function readWorkspaceLaunchGroups() {
  const rawValue = fields.workspaceLaunchGroups.value.trim();
  if (!rawValue) {
    return { groups: [], error: "" };
  }

  let parsed;
  try {
    parsed = JSON.parse(rawValue);
  } catch {
    return { groups: [], error: "Space JSON is invalid" };
  }

  if (!Array.isArray(parsed)) {
    return { groups: [], error: "Space JSON must be an array" };
  }

  const groups = sanitizeWorkspaceLaunchGroups(parsed);
  if (groups.length === 0 && parsed.length > 0) {
    return { groups: [], error: "Each space needs a label and at least one URL" };
  }

  return { groups, error: "" };
}

function readFormSettings(workspaceLaunchGroups) {
  return {
    localServerEnabled: fields.localServerEnabled.checked,
    serverBaseUrl: sanitizeServerBaseUrl(fields.serverBaseUrl.value),
    autoCloseDuplicates: fields.autoCloseDuplicates.checked,
    fetchDiagnostics: fields.fetchDiagnostics.checked,
    syncIntervalMinutes: Number(fields.syncIntervalMinutes.value),
    switcherOpenLeft: fields.switcherOpenLeft.checked,
    showRecentTabIndent: fields.showRecentTabIndent.checked,
    openNearSimilarTabs: fields.openNearSimilarTabs.checked,
    badgeMode: fields.badgeMode.value,
    smartGroupMode: fields.smartGroupMode.value,
    smartGroupRules: fields.smartGroupRules.value.trim(),
    workspaceLaunchGroups
  };
}

function writeFormSettings(settings) {
  fields.localServerEnabled.checked = settings.localServerEnabled !== false;
  fields.serverBaseUrl.value = settings.serverBaseUrl;
  fields.autoCloseDuplicates.checked = Boolean(settings.autoCloseDuplicates);
  fields.fetchDiagnostics.checked = Boolean(settings.fetchDiagnostics);
  fields.syncIntervalMinutes.value = String(settings.syncIntervalMinutes);
  fields.switcherOpenLeft.checked = Boolean(settings.switcherOpenLeft);
  fields.showRecentTabIndent.checked = settings.showRecentTabIndent !== false;
  fields.openNearSimilarTabs.checked = settings.openNearSimilarTabs !== false;
  fields.badgeMode.value = settings.badgeMode;
  fields.smartGroupMode.value = settings.smartGroupMode;
  fields.smartGroupRules.value = settings.smartGroupRules ?? "";
  fields.workspaceLaunchGroups.value = JSON.stringify(settings.workspaceLaunchGroups || [], null, 2);
  updateServerFieldState();
}

function updateServerFieldState() {
  const enabled = fields.localServerEnabled.checked;
  fields.serverBaseUrl.disabled = !enabled;
  fields.fetchDiagnostics.disabled = !enabled;
}

async function loadSettings() {
  const settings = await chrome.storage.sync.get(DEFAULT_SETTINGS);
  writeFormSettings(settings);
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const workspaceResult = readWorkspaceLaunchGroups();
  if (workspaceResult.error) {
    fields.workspaceLaunchGroups.focus();
    showStatus(workspaceResult.error, "error");
    return;
  }

  const settings = readFormSettings(workspaceResult.groups);

  if (settings.localServerEnabled && !settings.serverBaseUrl) {
    fields.serverBaseUrl.focus();
    return;
  }

  if (!Number.isFinite(settings.syncIntervalMinutes) || settings.syncIntervalMinutes < 1) {
    fields.syncIntervalMinutes.focus();
    return;
  }

  void chrome.storage.sync.set(settings).then(() => {
    writeFormSettings(settings);
    showStatus("Saved");
  });
});

resetButton.addEventListener("click", () => {
  void chrome.storage.sync.set(DEFAULT_SETTINGS).then(() => {
    writeFormSettings(DEFAULT_SETTINGS);
    showStatus("Reset");
  });
});

statsButton.addEventListener("click", () => {
  void chrome.tabs.create({ url: chrome.runtime.getURL("stats.html") });
});

fields.localServerEnabled.addEventListener("change", updateServerFieldState);

void loadSettings();

async function loadJiraSites() {
  const container = document.getElementById("jiraSites");
  const [tabs, permissions] = await Promise.all([
    chrome.tabs.query({ url: "https://*.atlassian.net/*" }),
    chrome.permissions.getAll()
  ]);
  const granted = (permissions.origins ?? []).filter(origin => /^https:\/\/[\w.-]+\.atlassian\.net\/\*$/.test(origin));
  const sites = new Set(granted);
  for (const tab of tabs) {
    if (tab.incognito || !tab.url) continue;
    const url = new URL(tab.url);
    if (url.protocol === "https:" && url.hostname.endsWith(".atlassian.net")) sites.add(url.origin + "/*");
  }
  container.replaceChildren();
  if (!sites.size) container.textContent = "Open a Jira tab to manage access for that site.";
  for (const site of [...sites].sort()) {
    const label = document.createElement("label");
    label.className = "toggle";
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.checked = granted.includes(site);
    toggle.addEventListener("change", async () => {
      toggle.disabled = true;
      const permission = { origins: [site] };
      try {
        const changed = toggle.checked
          ? await chrome.permissions.request(permission)
          : await chrome.permissions.remove(permission);
        if (!changed) toggle.checked = !toggle.checked;
      } catch (error) {
        toggle.checked = !toggle.checked;
        showStatus(error.message, "error");
      } finally {
        toggle.disabled = false;
      }
    });
    label.append(toggle, new URL(site).hostname);
    container.append(label);
  }
}

window.addEventListener("focus", loadJiraSites);
void loadJiraSites();
