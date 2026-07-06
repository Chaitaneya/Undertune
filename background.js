// Undertune background worker — orchestration only, no media work (MV3 service
// workers have no DOM/AudioContext and can be suspended at any time).
// Jobs: keep the "LIVE" badge honest, and handle the global mute hotkey.

const MEET_URL = "https://meet.google.com/*";

function setBadge(playing) {
  chrome.action.setBadgeText({ text: playing ? "LIVE" : "" });
  if (playing) {
    chrome.action.setBadgeBackgroundColor({ color: "#ff3b30" });
    chrome.action.setBadgeTextColor({ color: "#ffffff" });
  }
}

// The mixer (via the bridge) reports every state change.
chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.undertuneStatus) setBadge(!!msg.undertuneStatus.playing);
});

// Safety net: if no Meet tab exists anymore, nothing can be mixing.
// (The pipeline itself lives inside the Meet tab, so closing or navigating
// that tab already destroys it — this just keeps the badge in sync.)
async function reconcileBadge() {
  const meetTabs = await chrome.tabs.query({ url: MEET_URL });
  if (meetTabs.length === 0) setBadge(false);
}
chrome.tabs.onRemoved.addListener(reconcileBadge);
chrome.tabs.onUpdated.addListener((_tabId, changeInfo) => {
  if (changeInfo.url) reconcileBadge();
});

// Alt+Shift+M — instantly mute/unmute the shared music (e.g. an ad starts).
chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "toggle-music-mute") return;
  const meetTabs = await chrome.tabs.query({ url: MEET_URL });
  for (const tab of meetTabs) {
    chrome.tabs
      .sendMessage(tab.id, { undertune: true, type: "muteMusic" })
      .catch(() => {});
  }
});
