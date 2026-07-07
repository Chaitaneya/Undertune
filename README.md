# Undertune

**Listen to music together on a Google Meet call — without sharing your screen.**

Undertune plays the audio of any browser tab (YouTube, YouTube Music, whatever)
straight into your outgoing Meet microphone. The person on the other end just
hears it, mixed with your voice. They install nothing. Your screen stays yours.

> **[Install from the Chrome Web Store](https://chromewebstore.google.com/detail/nidgcpmdlbgblcagkcpbanebhlhfaijh?utm_source=item-share-cb)** · [Privacy policy](PRIVACY.md)

## Why I built this

I was on a Meet call with someone, wanted to play a song for both of us, and
realised my options were all bad:

1. **Share my screen/tab** — now the call is a presentation, they see everything I do, and I can't switch tabs freely.
2. **"Okay, press play on 3... 2... 1..."** — desynced within thirty seconds, every time.
3. **Install a virtual audio cable driver** — OS-level, system-wide, and I'm not asking the other person to configure loopback devices to listen to a song.

What I actually wanted was simple: *my voice + the music, in the same audio
they're already hearing from me.* Which led to the realization the whole
project is built on:

**Google Meet already has a perfect low-latency audio channel to the other
person — my microphone stream. I don't need a new connection. I need a fake
microphone.**

## How do you fake a microphone?

Meet gets your mic the same way every web app does:

```js
navigator.mediaDevices.getUserMedia({ audio: true, video: true })
```

That's a function. On a mutable global. In JavaScript.

You can see where this is going.

Chrome extensions can inject content scripts into a page's **MAIN world** — the
page's own JavaScript context, not the usual isolated sandbox — and they can do
it at `document_start`, *before the page's own code runs*. So Undertune gets
there first and wraps the function:

```js
const realGetUserMedia =
  navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);

navigator.mediaDevices.getUserMedia = async function (constraints) {
  if (!constraints?.audio) return realGetUserMedia(constraints); // camera-only? not our business

  const realStream = await realGetUserMedia(constraints); // still ask for the real mic
  ensureGraph();                                          // lazy-build the mixer

  // wire the real mic into the mix
  micSource = ctx.createMediaStreamSource(new MediaStream(realStream.getAudioTracks()));
  micSource.connect(micGain);

  // hand Meet a private clone of the mixer's output instead of the mic
  const mixedTrack = mixBus.stream.getAudioTracks()[0].clone();
  const out = new MediaStream(realStream.getVideoTracks());
  out.addTrack(mixedTrack);
  return out;
};
```

Meet calls what it believes is `getUserMedia`, receives a perfectly
normal-looking `MediaStream`, and never learns that its "microphone" is
actually the output of a mixing console I control. No renegotiation, no new
WebRTC connection, no server. The other person hears whatever I put on that bus.

## The mixing console

The mixer is a small Web Audio graph that lives inside the Meet tab:

```mermaid
flowchart LR
    MIC[Real microphone] --> MG[micGain]
    TAB[Captured tab audio] --> MUG[musicGain<br/>user fader]
    MUG --> DG[duckGain<br/>auto-duck]
    MG --> BUS((mix bus))
    DG --> BUS
    TAB --> MON[monitorGain] --> SPK[Your own speakers]
    BUS --> MEET[The track Meet<br/>thinks is your mic]
```

Design decisions hiding in that picture:

- **`musicGain` and `duckGain` are separate nodes** so the user's volume slider and the automatic ducking compose instead of fighting over one value.
- **`monitorGain` exists because Chrome mutes a tab locally while capturing it** — without that branch, you'd be DJing a party you can't hear.
- **Meet gets a `.clone()` of the output track**, not the track itself. Meet's mute button sets `track.enabled = false` and sometimes calls `stop()` — on a clone, that only affects Meet's copy, not the mixer. And the clone's `stop()` is patched to also release the real hardware mic underneath, otherwise Chrome's "mic in use" dot stays on forever. That one's a privacy bug if you get it wrong.

## Getting audio out of another tab

The music lives in a different tab, and tabs are deliberately sandboxed from
each other. The one door through the wall is `chrome.tabCapture`, and it has a
neat two-tab handshake:

```js
// in the popup: mint a one-time ID — capture THIS tab, redeemable only by THAT tab
chrome.tabCapture.getMediaStreamId(
  { targetTabId: musicTab.id, consumerTabId: meetTab.id },
  (streamId) => { /* send streamId to the Meet tab */ }
);
```

```js
// inside the Meet tab: redeem it with a Chrome-specific getUserMedia constraint
const musicStream = await realGetUserMedia({
  audio: { mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: streamId } },
  video: false,
});
```

Capture is initiated in one tab, consumed in another, authorized by a
single-use token. Connect the result to `musicGain`, and the song is in the
call.

## Auto-ducking: 20 lines instead of 2 MB

I wanted the music to lower itself while I talk — like a radio DJ desk. The
fancy way is a WASM voice-activity-detection model (Silero et al.). I went with
an `AnalyserNode` and RMS energy instead:

```js
const samples = new Float32Array(micAnalyser.fftSize);
setInterval(() => {
  micAnalyser.getFloatTimeDomainData(samples);
  const rms = Math.sqrt(samples.reduce((s, x) => s + x * x, 0) / samples.length);

  if (rms > SPEECH_RMS) lastSpeechAt = performance.now();
  const speaking = performance.now() - lastSpeechAt < HOLD_MS; // 700ms hysteresis

  duckGain.gain.setTargetAtTime(
    speaking ? 0.2 : 1.0,
    ctx.currentTime,
    speaking ? 0.05 : 0.25   // fast attack, slow release — this is what makes it feel good
  );
}, 50);
```

Three small things doing all the work: a **hysteresis hold** (700 ms) so the
music doesn't flutter between your words, and an **asymmetric envelope** — duck
fast (50 ms) so your first word is audible, recover slow (250 ms) so it doesn't
pump. It runs on-device, adds zero bytes of dependencies, and ships inside a
page where loading a WASM ML runtime would probably get eaten by CSP anyway.
Boring beat clever, and I'd make the same call again.

## Architecture: four worlds, one conversation

A thing nobody tells you about MV3 extensions: your code runs in four different
JavaScript contexts that **cannot call each other**. Everything is message
passing:

```mermaid
flowchart TB
    subgraph Toolbar
        P[popup.js<br/>UI, tab picker, faders]
    end
    subgraph "Meet tab — isolated world"
        B[bridge.js<br/>relay + status cache]
    end
    subgraph "Meet tab — MAIN world"
        M[mixer.js<br/>the virtual mic]
    end
    subgraph "Service worker"
        BG[background.js<br/>LIVE badge + hotkey]
    end
    P -- "chrome.tabs.sendMessage" --> B
    B -- "window.postMessage" --> M
    M -- "window.postMessage (status)" --> B
    B -- "chrome.runtime.sendMessage" --> BG
```

| Piece | Where it runs | What it does |
|---|---|---|
| `content/mixer.js` | Inside meet.google.com, in the page's own JS world | The core: wraps `getUserMedia`, owns the audio graph, runs the ducker |
| `content/bridge.js` | Same tab, isolated extension world | Relay between the page world and the extension (they can't talk directly) |
| `background.js` | MV3 service worker | Badge + hotkey only — service workers can be suspended anytime and have no `AudioContext`, so no audio work lives here |
| `popup/` | The toolbar UI | Tab picker, faders, start/stop |

The mixer needs the MAIN world (that's the only place you can overwrite the
page's `getUserMedia`) — but the MAIN world has **zero** `chrome.*` APIs. The
popup has all the APIs but dies the instant it closes. The service worker can
be suspended mid-thought and has no `AudioContext` at all. So each piece does
the only job it's physically able to do, and the bridge shuttles messages
between them.

## The bug that taught me the most

First real-world test call, the person on the other end says two things:

1. *"I can hear your music... but you're not sharing anything?"*
2. *"I can hear myself echoing."*

I had added a `DynamicsCompressorNode` on the mix bus — you know, "for
professional clipping protection." Here's what I didn't know: **Chrome's
compressor applies fixed makeup gain.** It doesn't just tame loud peaks; it
*amplifies quiet signals*.

And what's quiet on a mic signal? The faint bleed of your speakers — your
background music, and the other person's own voice — which echo cancellation
had already attenuated down to near-inaudible. My compressor was dutifully
dragging all of it back up to audible levels and shipping it into the call.

Deleting the "professional" node fixed both complaints. I also started forcing
`echoCancellation: true` on the real mic regardless of what Meet requests,
because with a virtual mic in the path, residual echo has to die at capture:

```js
const audio = typeof constraints.audio === "object"
  ? { ...constraints.audio, echoCancellation: true }
  : { echoCancellation: true };
const realStream = await realGetUserMedia({ ...constraints, audio });
```

Lesson that stuck: in audio pipelines, every node you add is a node that can
hurt you. The final voice path is `mic → gain(1.0) → mix bus`. Unity gain, no
processing, nothing to break.

## What it does

- **One click to share** — the popup lists every tab currently playing audio; click one and it's in the call. Switch sources mid-call instantly.
- **Auto-ducking** — music lowers itself while you talk, eases back when you stop.
- **A real mix console** — separate live faders for music and mic.
- **Panic button** — `Alt+Shift+M` instantly mutes the shared audio from any tab, for when an ad starts screaming mid-song.
- **Impossible to forget it's on** — a red LIVE badge sits on the toolbar icon the whole time, and closing or leaving the Meet tab physically destroys the audio pipeline, so nothing can leak into your next call.
- **Least privilege** — host access is scoped to `meet.google.com` only. No `<all_urls>`, no remote code, no dependencies, ~50 KB total.
- **No backend, at all** — no server, no account, no analytics, zero network requests. Every sample is mixed locally in the browser.

## Using it

1. Join a Google Meet. (If the Meet tab was open before you installed Undertune, reload it once.)
2. Play something in another tab, click the Undertune icon, click that tab in the list. Done.
3. Balance the faders. Talk — the music ducks itself. `Alt+Shift+M` for instant mute, Stop to end.

**Two setup tips that genuinely matter:** wear headphones (on speakers, your
mic hears everything acoustically — including the other person, who then hears
themselves), and turn Meet's noise cancellation off *while sharing music*
(Settings → Audio), or Meet's denoiser eats the song as "background noise".

## Running it from source

1. `chrome://extensions` → enable **Developer mode**
2. **Load unpacked** → select this folder

That's the whole build process. There isn't one — it's vanilla JavaScript,
Manifest V3, and the Web Audio API, shipped exactly as written.

## Honest limitations

- Chrome/Chromium only (`tabCapture` and MAIN-world scripts are Chromium APIs).
- Some DRM-protected sources (a few Spotify Web tracks) capture as silence. YouTube and YouTube Music work great.
- The listener hears voice-bitrate Opus (~32–64 kbps) - that's Meet's ceiling, not mine. SDP munging for stereo/music bitrate is on the roadmap.
- This rides an undocumented integration point; if Meet fundamentally changes how it acquires the mic, the technique needs revisiting. Known tradeoff, accepted with eyes open.

## Privacy

Nothing leaves your browser. No server, no analytics, no network requests, no
recording. Full policy: [PRIVACY.md](PRIVACY.md).


---

Built by **Chaitanya Pareek** — [LinkedIn](https://www.linkedin.com/in/chaitanyap03/)
