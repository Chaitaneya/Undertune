// Undertune bridge — isolated-world content script on meet.google.com.
// Relays commands from the popup/background to the MAIN-world mixer via
// postMessage, caches the mixer's last reported status for the popup, and
// forwards status changes to the background worker (which drives the badge).

let lastStatus = {
  playing: false,
  musicVolume: 0.7,
  micVolume: 1,
  duckEnabled: true,
  musicMuted: false,
};

window.addEventListener("message", (event) => {
  if (event.source !== window) return;
  const status = event.data && event.data.__undertuneStatus;
  if (!status) return;
  lastStatus = status;
  // May fail if the extension was reloaded under this page; ignore.
  try {
    chrome.runtime.sendMessage({ undertuneStatus: status }).catch(() => {});
  } catch (_) {}
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || !msg.undertune) return;
  if (msg.type !== "getStatus") {
    window.postMessage({ __undertuneCmd: msg }, "*");
  }
  sendResponse({ ok: true, status: lastStatus });
});
