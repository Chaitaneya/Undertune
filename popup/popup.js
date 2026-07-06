// Undertune popup.
// Shows every tab currently playing audio; clicking one shares it into the
// Meet tab. The tab being shared is highlighted with a LIVE pill. Two live
// faders (music / mic) and a duck toggle drive the mixer's gain nodes.
//
// Note: Chrome may refuse to mint a capture stream ID for a tab the
// extension hasn't been "invoked" on. If that happens we tell the user to
// click Undertune while on that tab (which counts as invocation) — the
// original click-on-the-music-tab flow always works as the fallback.

const $ = (id) => document.getElementById(id);

let activeTab = null;
let meetTab = null;

function show(stateId) {
  for (const el of document.querySelectorAll(".state")) el.classList.add("hidden");
  $(stateId).classList.remove("hidden");
}

function sendToMeet(msg) {
  return chrome.tabs
    .sendMessage(meetTab.id, { undertune: true, ...msg })
    .catch(() => null);
}

async function findMeetTab() {
  const tabs = await chrome.tabs.query({ url: "https://meet.google.com/*" });
  // Prefer a tab that's in an actual meeting (room codes look like abc-defg-hij).
  return tabs.find((t) => /meet\.google\.com\/[a-z]+-/.test(t.url)) || tabs[0] || null;
}

function setError(text) {
  $("error").textContent = text;
  $("error").classList.remove("hidden");
}

function clearError() {
  $("error").classList.add("hidden");
}

const pct = (v) => Math.round(Number(v) * 100) + "%";

// ---- rendering ------------------------------------------------------------

async function render(status) {
  show("state-main");
  const playing = !!status.playing;

  $("status-dot").classList.toggle("live", playing);
  $("eq").classList.toggle("on", playing && !status.musicMuted);
  $("status-text").textContent = playing
    ? status.musicMuted
      ? "Live — music muted"
      : "Live in your call"
    : "Not sharing";

  $("now-playing").classList.toggle("hidden", !playing);
  if (playing) {
    const { sourceTitle } = await chrome.storage.session.get("sourceTitle");
    $("now-playing-title").textContent = sourceTitle || "Shared tab";
    $("mute").textContent = status.musicMuted ? "Unmute" : "Mute";
  }
  $("picker-label").textContent = playing ? "Switch source" : "Tabs playing audio";

  if (typeof status.musicVolume === "number") {
    $("volume").value = status.musicVolume;
    $("volume-val").textContent = pct(status.musicVolume);
  }
  if (typeof status.micVolume === "number") {
    $("mic-volume").value = status.micVolume;
    $("mic-val").textContent = pct(status.micVolume);
  }
  if (typeof status.duckEnabled === "boolean") $("duck").checked = status.duckEnabled;
  if (status.error) setError(status.error);

  await renderTabList(playing);
}

async function renderTabList(playing) {
  const { sourceTabId } = await chrome.storage.session.get("sourceTabId");
  const audible = await chrome.tabs.query({ audible: true });
  const candidates = audible.filter((t) => t.id !== meetTab.id);

  // The tab being shared may not register as audible while captured — make
  // sure it's in the list anyway, at the top.
  if (playing && sourceTabId && !candidates.some((t) => t.id === sourceTabId)) {
    try {
      candidates.unshift(await chrome.tabs.get(sourceTabId));
    } catch (_) {
      // source tab was closed
    }
  }
  // The active tab is always offered, even if paused right now.
  if (
    activeTab.id !== meetTab.id &&
    !candidates.some((t) => t.id === activeTab.id) &&
    activeTab.url &&
    activeTab.url.startsWith("http")
  ) {
    candidates.push(activeTab);
  }

  const list = $("tab-list");
  list.replaceChildren();
  $("no-audible").classList.toggle("hidden", candidates.length > 0);

  for (const tab of candidates) {
    const isSource = playing && tab.id === sourceTabId;
    const btn = document.createElement("button");
    btn.className = "tab-item" + (isSource ? " active" : "");

    if (tab.favIconUrl) {
      const img = document.createElement("img");
      img.src = tab.favIconUrl;
      btn.appendChild(img);
    }

    const title = document.createElement("span");
    title.className = "title";
    title.textContent = tab.title || tab.url;
    btn.appendChild(title);

    if (isSource) {
      const pill = document.createElement("span");
      pill.className = "pill";
      pill.textContent = "LIVE";
      btn.appendChild(pill);
    } else {
      btn.addEventListener("click", () => shareTab(tab));
    }
    list.appendChild(btn);
  }
}

async function refreshStatus() {
  const resp = await sendToMeet({ type: "getStatus" });
  if (resp) await render(resp.status);
  return resp;
}

// ---- actions ----------------------------------------------------------------

function shareTab(tab) {
  clearError();
  chrome.tabCapture.getMediaStreamId(
    { targetTabId: tab.id, consumerTabId: meetTab.id },
    async (streamId) => {
      if (chrome.runtime.lastError || !streamId) {
        const detail = chrome.runtime.lastError?.message || "";
        setError(
          tab.id !== activeTab.id
            ? `Chrome blocked capturing that tab from here (${detail}). ` +
              "Switch to that tab and click Undertune there instead."
            : detail || "Couldn't capture this tab."
        );
        return;
      }
      await chrome.storage.session.set({
        sourceTitle: tab.title,
        sourceTabId: tab.id,
      });
      await sendToMeet({
        type: "start",
        streamId,
        volume: Number($("volume").value),
        micVolume: Number($("mic-volume").value),
        duckEnabled: $("duck").checked,
      });
      // The mixer reports back asynchronously; give it a beat, then re-render.
      setTimeout(refreshStatus, 400);
    }
  );
}

$("stop").addEventListener("click", async () => {
  await sendToMeet({ type: "stop" });
  setTimeout(refreshStatus, 200);
});

$("mute").addEventListener("click", async () => {
  await sendToMeet({ type: "muteMusic" });
  setTimeout(refreshStatus, 200);
});

$("volume").addEventListener("input", () => {
  const value = Number($("volume").value);
  $("volume-val").textContent = pct(value);
  sendToMeet({ type: "volume", value });
  chrome.storage.sync.set({ musicVolume: value });
});

$("mic-volume").addEventListener("input", () => {
  const value = Number($("mic-volume").value);
  $("mic-val").textContent = pct(value);
  sendToMeet({ type: "micVolume", value });
  chrome.storage.sync.set({ micVolume: value });
});

$("duck").addEventListener("change", () => {
  const enabled = $("duck").checked;
  sendToMeet({ type: "duck", enabled });
  chrome.storage.sync.set({ duckEnabled: enabled });
});

// ---- init -------------------------------------------------------------------

(async function init() {
  [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  meetTab = await findMeetTab();

  if (!meetTab) {
    show("state-no-meet");
    return;
  }

  const prefs = await chrome.storage.sync.get([
    "musicVolume",
    "micVolume",
    "duckEnabled",
  ]);
  if (typeof prefs.musicVolume === "number") {
    $("volume").value = prefs.musicVolume;
    $("volume-val").textContent = pct(prefs.musicVolume);
  }
  if (typeof prefs.micVolume === "number") {
    $("mic-volume").value = prefs.micVolume;
    $("mic-val").textContent = pct(prefs.micVolume);
  }
  if (typeof prefs.duckEnabled === "boolean") $("duck").checked = prefs.duckEnabled;

  const resp = await refreshStatus();
  if (!resp) {
    // Content scripts aren't in the Meet tab — it was opened before the
    // extension was installed/reloaded.
    show("state-reload");
  }
})();
