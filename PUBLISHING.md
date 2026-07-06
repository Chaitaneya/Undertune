# Publishing Undertune to the Chrome Web Store

A checklist + copy-paste answers for every field the review process asks for.
Rejections are almost always for predictable reasons; this covers each one.

## Before you upload

- [ ] **Developer account** — register at the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole) ($5 one-time fee, requires a verified email).
- [ ] **Icons in the manifest** — required before packaging (see Icons section below).
- [ ] **Host the privacy policy** — push this repo to GitHub and use the URL of `PRIVACY.md` (e.g. `https://github.com/<you>/undertune/blob/main/PRIVACY.md`). The store requires a working privacy policy URL because we use `tabCapture`.
- [ ] **Screenshots** — at least one, 1280×800 or 640×400 PNG. Take: (1) the popup with a tab list showing, (2) the popup while live with the LIVE pill, (3) optionally a diagram slide of how it works. No Google logos in the images.
- [ ] **Zip the folder** — from the parent directory:
  `zip -r undertune.zip extension -x "extension/.git/*" "extension/.DS_Store" "extension/PUBLISHING.md"`

## Icons (add when the logo is ready)

Place PNGs in `icons/` and add to `manifest.json`:

```json
"icons": { "16": "icons/16.png", "32": "icons/32.png", "48": "icons/48.png", "128": "icons/128.png" },
"action": { "default_icon": { "16": "icons/16.png", "32": "icons/32.png" }, ... }
```

The dashboard separately asks for a 128×128 **store icon** — upload the same 128px file.

## Store listing — copy-paste answers

**Category:** Social & Communication

**Single purpose description** (asked in the Privacy tab — this must be one narrow purpose):

> Undertune's single purpose is to let a user mix the audio of one browser tab into their outgoing Google Meet microphone audio, locally, so call participants can hear it without screen sharing.

**Permission justifications:**

- `tabCapture`: "Captures the audio of the single tab the user explicitly selects in the popup, so it can be mixed into their outgoing call audio. Capture starts only on user click and stops on Stop/tab close."
- `tabs`: "Used to list tabs that are currently playing audio (title and favicon) so the user can pick a source, and to locate the user's open Google Meet tab. Tab data is only displayed to the user."
- `storage`: "Persists the user's volume slider positions and auto-duck preference."
- Host permission `meet.google.com`: "The audio mixer content script must run inside the user's Google Meet tab to blend tab audio into the microphone stream. The extension runs on no other site."

**Data usage disclosures:** check **"Does not collect or use user data"** everywhere applicable. Certify: no sale of data, no use unrelated to single purpose, no creditworthiness use.

**Reviewer notes** (there's a free-text box — use it, it prevents misunderstanding of the `getUserMedia` interception):

> This extension modifies what Google Meet receives as the user's microphone by wrapping navigator.mediaDevices.getUserMedia in a content script and returning a locally mixed Web Audio stream (real mic + user-selected tab audio). All processing is local; the extension makes no network requests and collects no data. Tab audio capture only begins after an explicit user click in the popup. To test: install, open a YouTube tab and play audio, join any Google Meet call, click the extension icon, click the YouTube tab in the list — the remote participant hears the audio mixed with the mic. Stop via the Stop button.

## Rejection risks already handled in the code/name

- **Trademark:** the name uses the accepted descriptive pattern "… for Google Meet" (not "Google Meet Audio…", which implies Google made it). Don't use Google's logo or Meet's logo anywhere in listing assets. The README carries a non-affiliation disclaimer.
- **Minimum permissions:** no `<all_urls>`, no `activeTab`, no `scripting` — only what's used.
- **No remote code:** everything ships in the package; nothing is fetched or eval'd (Manifest V3 requirement).
- **Privacy policy:** required because of `tabCapture`; `PRIVACY.md` covers it — it just needs a public URL.

## After submitting

Review typically takes a few days (occasionally 2–3 weeks for extensions with
capture permissions). If rejected, the email states the exact policy section —
respond by fixing and resubmitting; it does not restart your place in queue.
