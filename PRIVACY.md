# Undertune — Privacy Policy

**Effective date: July 6, 2026**

Undertune is a Chrome extension that mixes audio from a browser tab into the
microphone stream of a Google Meet call. This policy describes what data the
extension handles and what it does with it.

## The short version

Undertune collects **nothing**. It has no server, no analytics, no accounts,
and makes **zero network requests** of its own. All audio processing happens
locally, inside your browser, on your machine.

## Audio

- Your microphone audio and captured tab audio are mixed together **entirely
  on your device** using the Web Audio API, inside the Google Meet tab.
- Undertune never records, stores, or transmits audio anywhere. The mixed
  stream goes only where your microphone stream was already going: into the
  Google Meet call you joined.
- Audio capture of a tab happens only when you explicitly click a tab in the
  Undertune popup, and stops when you click Stop, close the source tab, or
  close the Meet tab.

## Data storage

- Your slider positions (music volume, mic volume) and the auto-duck setting
  are saved using Chrome's `storage.sync` so they persist between sessions.
  This data stays inside your Chrome profile and is never sent to us — we
  have no server to send it to.
- The title of the tab you are currently sharing is kept in temporary session
  storage (cleared when Chrome closes) purely to display it in the popup.

## Permissions, and why each one exists

| Permission | Why |
|---|---|
| `tabCapture` | To capture the audio of the one tab you pick, when you pick it. |
| `tabs` | To list the tabs currently playing audio (title + icon) in the popup, and to find your open Meet tab. Tab information is displayed to you and used for nothing else. |
| `storage` | To remember your volume sliders and settings. |
| Host access to `meet.google.com` | To run the audio mixer inside your Meet tab. Undertune runs on no other website. |

## What we do NOT do

- No collection of personal information, browsing history, or call content
- No analytics or telemetry of any kind
- No cookies, no fingerprinting
- No selling, sharing, or transferring of any data to anyone — there is no
  data to sell

## Changes

If this policy ever changes, the updated version will be published at this
same location with a new effective date.

## Contact

Questions: contact Chaitanya Pareek via
[LinkedIn](https://www.linkedin.com/in/chaitanyap03/).
