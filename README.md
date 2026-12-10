# Doorway 🚪

**Make an entrance on video calls.** Instead of suddenly appearing in a meeting, your video tile shows a closed door with your name on the wall. When you're ready, a countdown plays on the door, then it swings open and the view pushes through the doorway into your live camera.

Works in **Google Meet** (tested), plus **Zoom (web client), Microsoft Teams (web) and Whereby** (supported, less tested; reports welcome) in Chrome, Edge, Brave and other Chromium browsers.

**Only you install it.** Everyone else in the call just sees the entrance in your video tile.

| Behind the door | Countdown | Door opens | Stepping in |
|---|---|---|---|
| ![Behind the door](docs/1-behind-the-door.jpg) | ![Countdown](docs/2-countdown.jpg) | ![Door opens](docs/3-door-opens.jpg) | ![Stepping in](docs/4-stepping-in.jpg) |
| Your name on the wall, light under the door. The call can't hear you yet | 5…4…3 on the door | It swings open onto your live camera | Then it's your normal camera, with your usual blur/background |

## How it works

Doorway draws the door onto your video at the very last step, after the meeting app has applied your blur/background, right before it is sent to the call:

```
your webcam ──► Meet / Teams (your blur, background, lighting) ──► Doorway (door · countdown · opening) ──► everyone in the call
```

So the door is never blurred, and your normal appearance settings keep working. Your own tile shows the door too, so you see what others see. On sites where Doorway can't hook the outgoing video, it falls back to drawing the door on the camera itself.

- **Behind the door:** the call sees a rendered door scene, not your camera.
- **Make my entrance** (`Alt+Shift+E`, the extension popup, or the floating panel): countdown → door opens → camera pushes in.
- **In the call:** camera frames pass through **completely untouched**, so there's no quality cost.
- **Step out** (`Alt+Shift+D`): the door closes again, as a "be right back".

Everything runs locally in your browser. Doorway has no servers, no analytics, and no network requests. Your video never leaves your machine except through the meeting app itself, as usual.

## Install (developer mode, for now)

1. Download this repo (`git clone` or **Code → Download ZIP** and unzip it).
2. Open `chrome://extensions` (or `edge://extensions`).
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and pick the `doorway` folder.
5. Pin the 🚪 icon, click it, and **type your name**.

Then join a meeting. You'll see a small dark panel in the bottom-left corner. It's only visible to you.

> Tip: open **Preview studio** from the popup to rehearse your entrance with your own camera before a real call.

## Settings

| Setting | Options |
|---|---|
| Name on the wall | Anything (e.g. "Sam") |
| Line under your name | Default "is at the door" |
| Countdown | None, 3, 5, 10 seconds |
| Door | Oak, Walnut, White, Navy, Red, Sage |
| Wall | Warm, Slate, Dark |
| Mute me until the door opens | On by default. Behind the door the call can't hear you; your voice comes through as the door opens. Meet's own mute button keeps working as usual |
| Show my normal camera before I join | On by default. The pre-join screen shows your real camera so you can check yourself, and the door goes up when you join |
| Entrance sounds | Off by default. Knock, countdown ticks, door creak, chime, mixed into your mic so others hear them |
| Private control panel | Show/hide the floating panel |

Keyboard shortcuts can be changed at `chrome://extensions/shortcuts`.

## Good to know

- **Set the camera up before joining.** Doorway wraps the camera when the meeting site first opens it. Turning Doorway on or off takes effect the next time the camera starts (toggle your camera off and on, or rejoin).
- **Your self-view is mirrored.** Meet and Zoom mirror *your own* preview, so the name on the wall looks backwards **to you only**. Everyone else sees it the right way round.
- **Use the meeting's own blur, backgrounds and lighting as normal.** Doorway draws the door onto the video *after* the meeting app has applied your effects, right before it's sent. So the door is always sharp, and when it opens people see you exactly as you set yourself up in Meet/Teams/Whereby.
- **Your mic behind the door.** Doorway sends the call a copy of your mic and keeps that copy silent until the door opens, mirroring the meeting's mute button, so it can never unmute you. Entrance sounds (if on) are still heard during the countdown.
- **When does the door go up?** Doorway notices when your camera starts being sent to the call (the moment you join) and closes the door then. On a site where that isn't detected, press `Alt+Shift+D` to put the door up yourself.
- **Sounds need your mic in the call.** If the browser hasn't allowed audio yet, Doorway leaves your mic completely alone rather than risk muting you.
- **Zoom desktop app isn't supported**, only Zoom in the browser. A virtual-camera version is on the roadmap.

## Project layout

```
manifest.json        Chrome MV3 manifest
src/scene.js         Door/room renderer + entrance state machine (pure canvas, no dependencies)
src/sfx.js           Synthesized sound effects (Web Audio, no audio files)
src/appearance.js    Optional own background blur (MediaPipe; used by the preview studio, not loaded on meeting sites)
src/inject.js        Runs in the meeting page: wraps getUserMedia, video/audio pipelines, private panel
src/bridge.js        Relays settings and commands between the extension and the page
src/background.js    Keyboard shortcuts
popup/               Toolbar popup (settings + enter/step-out buttons)
vendor/              MediaPipe Tasks Vision + selfie segmenter model (Apache-2.0); rebuild with `npm install && npm run build:vendor`
preview/             Preview studio. Also renders single frames for tests: preview.html?still=entering:900
```

The video pipeline uses Chrome's `MediaStreamTrackProcessor`/`MediaStreamTrackGenerator` (insertable streams), so output frames are driven by your camera with no timers, and it keeps working when the meeting tab is in the background. It falls back to `canvas.captureStream()` where those aren't available. The synthetic track reports the real camera's label, deviceId and settings so meeting apps behave normally.

## Contributing

PRs welcome! Good first contributions:

- **New entrances:** elevator doors, curtains, a "now arriving" train-station board. Add a draw function in `src/scene.js` and a setting.
- **More sites:** add the URL to both `matches` lists in `manifest.json` and test.
- **Desktop virtual camera** so it works with the Zoom/Teams desktop apps.
- Translations for the wall text and panel.

To test without a call, open `preview/preview.html` (it falls back to a stand-in figure if there's no camera).

## License

MIT. See [LICENSE](LICENSE). Bundled MediaPipe code and the selfie segmentation model are by Google, under Apache-2.0 (see `vendor/MEDIAPIPE_LICENSE`).
