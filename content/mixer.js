// Undertune mixer — the "virtual microphone".
//
// Runs in meet.google.com's own JS world at document_start, so it wraps
// getUserMedia before Meet ever calls it. Meet never receives the raw mic:
// it receives the output of a Web Audio mix bus whose inputs are
//   (a) the real microphone, always, and
//   (b) captured tab audio, whenever the user starts sharing a song.
//
// Graph:
//   mic ──────────────▶ micGain ──────────────────┐
//   tab ─▶ musicGain ─▶ duckGain (auto-duck) ─────┤─▶ mix bus ─▶ "mic" Meet sees
//    └──▶ monitorGain ─▶ speakers (capture mutes the source tab locally)
//
// Auto-ducking: an AnalyserNode watches raw mic energy (RMS). While the user
// is speaking, duckGain eases the music down; ~0.7s after they go quiet it
// eases back up. Fast attack, slow release, no ML runtime needed.

(() => {
  "use strict";
  if (window.__undertuneActive) return;
  window.__undertuneActive = true;

  const realGetUserMedia = navigator.mediaDevices.getUserMedia.bind(
    navigator.mediaDevices
  );

  let ctx = null;
  let mixBus = null;
  let micGain = null;
  let musicGain = null; // user's "music in call" level
  let duckGain = null; // automatic, driven by voice activity
  let monitorGain = null; // music into the user's own speakers
  let micAnalyser = null;

  let micSource = null;
  let musicSource = null;
  let musicStream = null;

  let userMusicVolume = 0.7;
  let musicMuted = false;
  let duckEnabled = true;
  let duckTimer = null;
  let lastSpeechAt = 0;

  const DUCK_LEVEL = 0.2; // music drops to 20% while you talk
  const SPEECH_RMS = 0.04; // mic energy that counts as "speaking"
  const HOLD_MS = 700; // how long after silence before music recovers

  function ensureGraph() {
    if (ctx) return;
    ctx = new AudioContext();
    mixBus = ctx.createMediaStreamDestination();

    // No compressor here on purpose: Chrome's DynamicsCompressorNode applies
    // fixed makeup gain, which amplifies quiet mic residue (speaker bleed,
    // leftover echo of the far end) until the other person can hear it.
    // Headroom comes from the 0.7 default music level + auto-ducking instead.
    micGain = new GainNode(ctx, { gain: 1 });
    micGain.connect(mixBus);

    duckGain = new GainNode(ctx, { gain: 1 });
    duckGain.connect(mixBus);
    musicGain = new GainNode(ctx, { gain: userMusicVolume });
    musicGain.connect(duckGain);

    monitorGain = new GainNode(ctx, { gain: 1 });
    monitorGain.connect(ctx.destination);

    micAnalyser = new AnalyserNode(ctx, { fftSize: 1024 });
  }

  // AudioContexts start suspended until a user gesture on the page.
  function resumeCtx() {
    if (ctx && ctx.state === "suspended") ctx.resume();
  }
  window.addEventListener("click", resumeCtx, true);
  window.addEventListener("keydown", resumeCtx, true);

  navigator.mediaDevices.getUserMedia = async function (constraints) {
    if (!constraints || !constraints.audio) return realGetUserMedia(constraints);

    // Force browser echo cancellation on the real mic no matter what Meet
    // asks for. With a virtual mic in the path, any residual far-end audio
    // (their voice out of your speakers, back into your mic) must be removed
    // at capture — otherwise the other person hears themselves.
    const audio =
      typeof constraints.audio === "object" && constraints.audio !== null
        ? { ...constraints.audio, echoCancellation: true }
        : { echoCancellation: true };
    const realStream = await realGetUserMedia({ ...constraints, audio });
    ensureGraph();
    resumeCtx();

    // Swap the mixer's mic input over to this stream — Meet re-requests the
    // mic on unmute and when the user switches input devices.
    if (micSource) micSource.disconnect();
    const micTracks = realStream.getAudioTracks();
    micSource = ctx.createMediaStreamSource(new MediaStream(micTracks));
    micSource.connect(micGain);
    micSource.connect(micAnalyser);
    const boundSource = micSource;

    // Meet gets a private clone of the mix bus, so its mute (enabled=false)
    // and stop() only affect its own copy.
    const mixedTrack = mixBus.stream.getAudioTracks()[0].clone();

    // When Meet stops its track, release the real mic too — otherwise the
    // "microphone in use" indicator would stay on forever.
    const realStop = mixedTrack.stop.bind(mixedTrack);
    mixedTrack.stop = () => {
      realStop();
      micTracks.forEach((t) => t.stop());
      boundSource.disconnect();
      if (micSource === boundSource) micSource = null;
    };

    const out = new MediaStream(realStream.getVideoTracks());
    out.addTrack(mixedTrack);
    return out;
  };

  // ---- auto-ducking -------------------------------------------------------

  function startDucking() {
    if (duckTimer) return;
    const samples = new Float32Array(micAnalyser.fftSize);
    duckTimer = setInterval(() => {
      if (!musicStream || !duckEnabled || musicMuted || !micSource) return;
      micAnalyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
      const rms = Math.sqrt(sum / samples.length);

      const now = performance.now();
      if (rms > SPEECH_RMS) lastSpeechAt = now;
      const speaking = now - lastSpeechAt < HOLD_MS;

      const target = speaking ? DUCK_LEVEL : 1;
      const timeConstant = speaking ? 0.05 : 0.25; // fast attack, slow release
      duckGain.gain.setTargetAtTime(target, ctx.currentTime, timeConstant);
    }, 50);
  }

  function stopDucking() {
    if (duckTimer) {
      clearInterval(duckTimer);
      duckTimer = null;
    }
    if (duckGain) duckGain.gain.setTargetAtTime(1, ctx.currentTime, 0.1);
  }

  // ---- music control ------------------------------------------------------

  function applyMusicVolume() {
    if (!musicGain) return;
    musicGain.gain.value = musicMuted ? 0 : userMusicVolume;
    monitorGain.gain.value = musicMuted ? 0 : 1;
  }

  async function startMusic(cmd) {
    ensureGraph();
    resumeCtx();
    stopMusic(true);

    if (typeof cmd.volume === "number") userMusicVolume = cmd.volume;
    if (typeof cmd.micVolume === "number") micGain.gain.value = cmd.micVolume;
    if (typeof cmd.duckEnabled === "boolean") duckEnabled = cmd.duckEnabled;
    musicMuted = false;

    let stream;
    try {
      stream = await realGetUserMedia({
        audio: {
          mandatory: {
            chromeMediaSource: "tab",
            chromeMediaSourceId: cmd.streamId,
          },
        },
        video: false,
      });
    } catch (err) {
      postStatus({ error: (err && err.message) || String(err) });
      return;
    }

    musicStream = stream;
    applyMusicVolume();
    musicSource = ctx.createMediaStreamSource(musicStream);
    musicSource.connect(musicGain); // into the call
    musicSource.connect(monitorGain); // into your own speakers
    startDucking();
    // If the source tab is closed, clean up and tell the popup.
    musicStream.getAudioTracks()[0].addEventListener("ended", () => stopMusic());
    postStatus();
  }

  function stopMusic(quiet) {
    stopDucking();
    if (musicSource) {
      musicSource.disconnect();
      musicSource = null;
    }
    if (musicStream) {
      musicStream.getTracks().forEach((t) => t.stop());
      musicStream = null;
    }
    if (!quiet) postStatus();
  }

  function postStatus(extra) {
    window.postMessage(
      {
        __undertuneStatus: {
          playing: !!musicStream,
          musicVolume: userMusicVolume,
          micVolume: micGain ? micGain.gain.value : 1,
          duckEnabled,
          musicMuted,
          ...extra,
        },
      },
      "*"
    );
  }

  // Commands arrive from the isolated-world bridge via postMessage.
  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const cmd = event.data && event.data.__undertuneCmd;
    if (!cmd) return;
    switch (cmd.type) {
      case "start":
        startMusic(cmd);
        break;
      case "stop":
        stopMusic();
        break;
      case "volume":
        ensureGraph();
        userMusicVolume = cmd.value;
        applyMusicVolume();
        postStatus();
        break;
      case "micVolume":
        ensureGraph();
        micGain.gain.value = cmd.value;
        postStatus();
        break;
      case "duck":
        ensureGraph();
        duckEnabled = !!cmd.enabled;
        if (!duckEnabled) duckGain.gain.setTargetAtTime(1, ctx.currentTime, 0.1);
        postStatus();
        break;
      case "muteMusic":
        if (!musicStream) return;
        musicMuted = !musicMuted;
        applyMusicVolume();
        postStatus();
        break;
      case "status":
        ensureGraph();
        postStatus();
        break;
    }
  });
})();
