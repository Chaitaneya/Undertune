# Undertune 🎧

**Share the music you're playing — YouTube, YouTube Music, any tab — into a Google Meet call without sharing your screen. The other person installs nothing.**

## The problem

You're on a Meet call with someone and want to listen to songs together. Your options today:

- **Share your screen/tab** — now they see everything you do, you can't switch tabs freely, and the call turns into a presentation.
- **Both open the song and press play together** — sync drifts within seconds.
- **OS-level virtual audio cables** — driver installs, system-wide routing, per-OS pain.

## Why this is a browser extension, not a web app

Regular websites are sandboxed from each other on purpose: one tab cannot read another tab's audio, and cannot change what a third-party site like Meet receives as "your microphone." Only an extension gets the elevated APIs needed (`chrome.tabCapture`, script injection into another origin with user consent). It's still 100% web technology — JavaScript and the Web Audio API — just packaged as an extension instead of a URL.

## The insight

Google Meet already has a high-quality, low-latency audio channel to the other person: **your microphone stream**. Undertune doesn't build a second connection — it builds a *virtual microphone*.

```
 YouTube Music tab ──(chrome.tabCapture)──▶ music fader ──▶ auto-duck ──┐
                                                │                      ▼
                                                │                 ┌─────────┐
 Real microphone ──▶ mic fader ──────────────────────────────────▶│ mix bus │──▶ what Meet
                          │                     │                 └─────────┘    thinks is
                          ▼                     ▼                                "your mic"
                    voice-activity        your own speakers
                    detector (RMS)        (so you hear it too)
```

Meet calls `navigator.mediaDevices.getUserMedia()` to get your mic. Undertune's content script runs in the page's JS world at `document_start` — *before Meet's code loads* — and wraps that function. Meet receives the output of a Web Audio `MediaStreamAudioDestinationNode` instead of the raw mic. Your voice is always routed into it; captured tab audio is mixed in or out live with gain nodes. Meet never renegotiates, never notices, and the other side just hears music behind your voice.

## Features

- **One-click sharing** — the popup lists every tab currently playing audio; click one and it's in the call. Swap sources mid-call instantly.
- **Two live faders** — music level and mic level, applied in real time via gain nodes.
- **Auto-ducking** — a voice-activity detector (RMS energy + hysteresis on an `AnalyserNode`) smoothly lowers the music while you talk and eases it back ~0.7s after you stop. Fast attack, slow release, fully on-device.
- **LIVE badge** — the toolbar icon shows a red "LIVE" badge whenever audio is being shared, so you can never forget it's on.
- **Instant mute hotkey** — `Alt+Shift+M` mutes/unmutes the shared audio from any tab (ad starts playing? kill it without finding the popup).
- **Auto-stop safety** — the entire pipeline lives inside the Meet tab, so closing or navigating it physically destroys the audio routing; nothing can bleed into a future call. The badge is reconciled by the background worker.
- **Preference persistence** — fader positions and the ducking toggle survive browser restarts (`chrome.storage.sync`).
- **Zero backend** — no server, no account, no audio ever leaves the browser.

## Architecture

| Component | Context | Job |
|---|---|---|
| `content/mixer.js` | MAIN (page) world of meet.google.com | Wraps `getUserMedia`, owns the Web Audio graph, runs the voice-activity ducker |
| `content/bridge.js` | Isolated content-script world | Message relay between extension and page world (they can't talk directly) |
| `background.js` | MV3 service worker | Orchestration only — badge state, mute hotkey. No media work (service workers have no `AudioContext` and can be suspended at any time) |
| `popup/` | Extension UI | Audible-tab picker, faders, duck toggle, start/stop |

Interesting engineering details:

- **Cross-tab capture:** `chrome.tabCapture.getMediaStreamId({targetTabId, consumerTabId})` mints a one-time ID in the popup that only the Meet tab can redeem — capture happens in one tab, consumption in another.
- **Mute still works:** Meet gets a *clone* of the mix-bus track, so its mute button (`track.enabled = false`) and `stop()` affect only its private copy.
- **No mic leak:** stopping Meet's clone also stops the underlying hardware mic track, so the "mic in use" indicator behaves correctly.
- **Local monitoring:** capturing a tab mutes it locally, so the mixer routes the music back to your own speakers through a separate gain node.
- **Echo cancellation is forced on:** the mixer overrides Meet's mic constraints to always request `echoCancellation: true` on the raw mic — with a virtual mic in the path, residual far-end audio must be removed at capture or the other person hears themselves.
- **Deliberately no compressor:** Chrome's `DynamicsCompressorNode` applies fixed makeup gain that amplifies quiet mic residue (speaker bleed, leftover echo) until it becomes audible to the other side. Headroom comes from the 0.7 default music level plus auto-ducking instead.
- **Least-privilege permissions:** host access is scoped to `meet.google.com` only — no `<all_urls>`.
- **Why RMS instead of an ML VAD:** a WASM model (e.g. Silero) inside Meet's page world risks CSP blocks and adds megabytes for what a 20-line analyser loop achieves within the same latency budget. Silero via an offscreen document is the documented upgrade path if false-triggering on background noise ever becomes a real problem.

## Install (Chrome)

1. Open `chrome://extensions`
2. Turn on **Developer mode** (top right)
3. Click **Load unpacked** and select this folder

## Usage

1. Join your Google Meet. (If the Meet tab was already open when you installed Undertune, reload it and rejoin.)
2. Click the Undertune icon, pick the tab that's playing music from the list, done — they hear it, your screen stays private.
3. Balance the two faders; talk normally and watch the music duck itself.
4. `Alt+Shift+M` to instantly mute the music, popup → Stop to end sharing.

> **Important — audio setup:**
> - **Wear headphones.** On speakers, everything they play (your music, the other person's voice) leaks into your mic acoustically — the other person hears your music even when you're not sharing, and hears an echo of themselves. Headphones eliminate the acoustic path entirely.
> - In Meet, turn **noise cancellation OFF only while sharing music** (Settings → Audio), otherwise Meet's denoiser filters the music out as "background noise". Turn it back on when you stop sharing.

## Known constraints (stated plainly)

- Chrome/Chromium only (`tabCapture` and MAIN-world content scripts are Chrome APIs).
- The `getUserMedia` wrap must exist before Meet first asks for the mic — the content script installs automatically on every Meet page load, so in practice this only matters if you install/reload the extension while a Meet tab is already open (reload the tab).
- DRM-protected sources (e.g. some Spotify web tracks) may capture as silence — YouTube and YouTube Music work great.
- The listener hears music at voice bitrate (~32–64 kbps Opus) — fine for sharing songs, not audiophile-grade.
- Built against an undocumented integration point: if Meet fundamentally changes how it acquires the mic, the technique needs revisiting. Known tradeoff, accepted deliberately.

## Roadmap

- Zoom Web / Teams Web support (same core technique; each platform needs its own content-script matching + testing pass)
- SDP munging (`stereo=1; maxaveragebitrate`) for music-quality audio in the call
- Silero VAD (ONNX/WASM in an offscreen document) as a drop-in upgrade for the RMS ducker
- Optional, consent-gated meeting-notes module via a serverless proxy (the one feature that legitimately needs a backend — API keys can't live in unpacked extension code)

## Privacy

Undertune collects nothing: no server, no analytics, no network requests. All
audio is mixed locally in your browser. Full policy: [PRIVACY.md](PRIVACY.md).

## Disclaimer

Undertune is an independent project, not affiliated with, endorsed by, or
sponsored by Google. "Google Meet" is a trademark of Google LLC, used here
only to describe compatibility.

## One-line pitch

*"A Chrome extension that blends any browser tab's audio into a live Google Meet call by intercepting `getUserMedia` and mixing streams with the Web Audio API — with real-time on-device voice-activity detection that auto-ducks music while you speak. Entirely client-side; no server, no audio ever leaves the browser."*
