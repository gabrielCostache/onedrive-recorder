# OneDrive Recorder

**Loom's job, without the subscription.** Record your screen, get a link to send, and keep every file in storage you already own.

Screen recorders are a strange product: you record locally, they host the file, they hand you back a link — and they charge you per seat, per month, forever, mostly for the hosting. But you already have hosting. OneDrive syncs folders and makes share links all day. This app just connects the two ends that were always yours: it records, finalises a clean WebM straight into your synced folder, and lets OneDrive produce the link you send, with your webcam on top if you want it.

**What it saves you:** a per-seat recorder subscription for every person on the team — and the videos live somewhere you control instead of somewhere you rent. No account inside the app, no API keys, no Microsoft Graph integration. Nothing to authorise, nothing to revoke, no server of ours that can shut down and take your library with it.

![The recording studio](docs/screenshots/v0.2/studio.png)

## How it works

1. Install the official OneDrive client and sign in there — authentication never touches this app.
2. On first run the app finds your personal OneDrive and creates an `OneDrive Recorder` folder in it (Windows). Anywhere else, pick your synced folder. The app verifies it can write and delete a test file, so a wrong path fails immediately instead of after a recording.
3. Choose screen + camera, screen only or camera only, then record. The floating camera can be a circle, a square or frameless, resized by its handle or the mouse wheel, with the background kept, blurred or removed.
4. On stop, the finished WebM is moved into the folder — filename cleaned for Windows/macOS/Linux, with a unique fragment so nothing is ever overwritten.
5. Hit **Copiază link**: the app waits for the upload, then invokes OneDrive's own *Copy Link* and the link is on your clipboard. On macOS and Linux it selects the file instead.

While recording a screen, highlight what matters: cursor halo (`Alt+Shift+1`), spotlight (`2`), framed area (`3`), marker (`4`), clear (`0`).

**[Download](https://github.com/gabrielCostache/onedrive-recorder/releases/latest)**: the Windows `.exe` or the macOS `-mac.zip`, both portable, nothing to install.

### On a Mac

1. Download `OneDrive-Recorder-…-mac.zip` and open it: you get **OneDrive Recorder.app** (Apple Silicon and Intel). Move it to Applications, or anywhere.
2. The first time, macOS blocks it because the app is not notarised by Apple. Open **System Settings → Privacy & Security**, scroll down and click **Open Anyway**, then confirm.
3. Allow **Screen & System Audio Recording**, then quit and reopen the app. Camera and microphone are asked for when you first use them.

With the OneDrive app for Mac signed in to a personal account, the app finds `~/Library/CloudStorage/OneDrive-Personal` and records into an `OneDrive Recorder` folder there. To share, right-click the file in Finder and use OneDrive's **Share**; one-click links are Windows-only for now. After an update macOS may ask for the permissions again.

That one design decision — ride the official client instead of integrating with it — is why this can be free. No account system, no storage bill, no server to keep alive: nothing to charge for, and nothing to shut down later.

![Onboarding — choosing the synced folder](docs/screenshots/v0.2/onboarding.png)

## Running it

Node.js 24 and npm:

```sh
npm ci
npm run check && npm test && npm run test:desktop
npm start
```

Portable Windows build (no installer needed):

```sh
npm run dist -- --win --x64 --publish never
```

macOS and Linux builds work via `npm run dist -- --mac` / `--linux --x64` on their native runners. The macOS build is a universal, ad-hoc signed app; CI checks the signature on the downloaded zip and starts the packaged app. Windows signing and macOS notarisation are not configured.

## Honest limits

- Recording format is WebM. OneDrive's web player plays it; some desktop players may not.
- Upload status and links come from the Windows OneDrive client, whose menu must be in English or Romanian. **A copied link usually lets anyone holding it watch.** Automatic links are off by default.
- Highlights work for screen recordings, not for single-window recordings.
- Background removal runs locally (MediaPipe, Apache-2.0). Busy backgrounds can leave traces; check the preview before recording anything sensitive.
- The exe is unsigned, so Windows SmartScreen warns on first launch.
- Pick the folder the OneDrive client actually syncs — any plain folder records fine but uploads nothing. Linux needs a third-party sync client.
- The macOS build has only been tested on GitHub's macOS machines, not yet on a Mac in daily use. On macOS 15 and later the control bar may show up in recordings.
- No system audio, editing, transcription or auto-update. It records your screen into your own storage; that is the product.

Settings and library live in `%APPDATA%\OneDrive Recorder` and survive moving the executable. If you move the video folder, re-pick it; recordings reconnect by their unique filenames.

---

Built by [Gabriel Costache](https://needfortech.dev/work/onedrive-recorder) — the case study has the full design story. Romanian documentation: [README.ro.md](README.ro.md).
