# Room Simulator

A private, first-person 3D room you can fill with your own images and videos. Nine glowing screens, four poster frames and soft neon lighting are rendered live with Three.js. It runs as an installable PWA on desktop and iPhone, and can also be wrapped as a native iOS app with Capacitor.

Everything in the app is original: the room, textures, placeholder art, icons, sounds (synthesised with the Web Audio API) and UI.

> **Adults only (18+).** On first launch the app asks you to confirm that you are at least 18. It ships with **no adult content** — only neutral, abstract placeholder art. It displays only media you choose from your device, **nothing you load is uploaded or sent anywhere**, and you are responsible for the media you load and for the laws that apply where you are.

---

## Quick start

Requirements: **Node.js 20.19+ or 22.12+** (Node 22 LTS recommended) and npm.

```bash
npm install
npm run dev        # dev server at http://localhost:5173
npm run build      # production build into dist/
npm run preview    # serve the production build at http://localhost:4173
```

Other scripts:

| Script | What it does |
| --- | --- |
| `npm run icons` | Regenerates the original PWA icons in `public/icons/` (and the iOS app icon + launch art when `ios/` exists) |
| `npm run cap:sync` | `cap sync ios` — copies `dist/` into the iOS project and updates its Swift package |
| `npm run cap:add:ios` | `cap add ios` — only needed if `ios/` is deleted |

> **HTTPS matters in production.** Motion sensors (`DeviceOrientation`) and service workers only work in a secure context: `https://…` or `http://localhost`. Use `localhost` for desktop testing and any HTTPS host (GitHub Pages, Netlify, …) for phones.

---

## Using the room

### Look around

| Action | Mouse / keyboard | Touch |
| --- | --- | --- |
| Look around | Drag, or arrow keys | Drag |
| Zoom (field of view) | Mouse wheel, `+` / `-` | Pinch |
| Lean in on a screen or poster | Double-click it | Double-tap it |
| Reset the view | `0`, `Home`, or **Reset view** | **Reset view** button |
| Activate the highlighted target | Click, or `Enter` / `Space` | Tap |
| Media panel | `M` | **Media** button |
| Lights panel | `L` | **Lights** button |
| Help overlay | `?` | **Help** button |
| Fullscreen | `F` | Expand button |
| Enter / exit VR | `V` | **Enter VR** button |
| Close any panel, modal or VR | `Esc` | Close button / backdrop |

A target is highlighted when the pointer is over it or when it sits under the centre dot; the label next to the dot tells you what a tap or `Enter` will do. The camera is fixed at the centre of the room and only rotates, with smooth damping and gentle pitch limits.

### Media

- **Tap or click an empty screen or poster** to open the file picker (`image/*,video/*`).
- **Drag and drop** image or video files straight onto a screen or poster.
- **Media panel → Choose images or videos**: pick up to nine files at once; they fill empty screens first, then replace from the start. In *Three across* mode up to three files fill the three rows.
- **Spread files across all nine screens** repeats the current files to fill the wall.
- **Load from a link**: paste a direct image or video URL (`https://…`) and pick a screen or poster. Your browser fetches the URL directly from that host; some hosts block embedding (CORS) — if a link fails, download the file and choose it from your device instead.
- **Screen framing**
  - *Fill* — cover the screen, cropping if needed.
  - *Whole picture* — fit the whole image/video inside the screen.
  - *Three across* — each row of three screens shows that row's first item, tiled edge to edge. Loading or clearing one screen in a row updates all three.
- Per-screen and per-poster **Clear** buttons, **Put everything back as it was** (clears every screen and poster and restores the placeholder art; lights and VR settings stay), and video **sound on/off**, **volume** and **prop sound** sliders.

Images use `THREE.Texture`, videos use `THREE.VideoTexture` driven by a hidden looping, muted, inline `<video>` element that starts after your first interaction. Replaced textures and videos are disposed properly.

### Lights and effects

Open **Lights** (`L`) to change:

- Ceiling LED strip **colour** and **brightness**
- Neon sign **colour** and **brightness**
- **Screen glow** — point lights in front of the screens follow the average colour of whatever is playing (re-sampled periodically for videos)
- **Haze density** — fog plus soft drifting particles
- **No flicker or flashes** (on by default) — disables all flicker and sudden brightness changes, keeps the vape vapour calm and keeps the view still when you use the vape
- **Low quality** — turns off bloom, lowers the pixel ratio and particle count (for older phones)

Bloom is done with `EffectComposer` + `UnrealBloomPass`, so emissive surfaces glow softly.

### Props

Every prop is a regular interactable: hover/target it and click, tap, press `Enter`/`Space`, or dwell on it in VR.

| Prop | Where | What it does |
| --- | --- | --- |
| **Vape** | Small table on the right | Soft synthesised inhale, the camera eases toward it (skipped in calm mode), then a gentle vapour cloud drifts up and dissolves into the haze. Short cooldown; volume follows the *Prop sound* slider. |
| **Ceiling fan** | Ceiling | Toggle the spin and a soft looped hum. |
| **Desk lamp** | Sideboard on the left | Toggle its warm light and glow. |
| **Window blind** | Left wall | Open or close the slats with a short rattle. |
| **Radio** | Beside the lamp | Play or stop a quiet ambient loop with a relay click. |

The **Help** overlay (`?`) lists every touchable item and all controls.

### VR split-screen

Press `V` or **Enter VR**:

- Side-by-side stereoscopic rendering for Cardboard-style viewers: two eye cameras, adjustable **eye separation** (55–72 mm, default 63 mm) and optional **lens distortion** (barrel distortion, chromatic aberration and vignette, 0–60 %) plus **head smoothing**.
- All 2D UI is hidden except a small gaze menu at the bottom (motion, recenter, exit, three sliders) and gaze reticles at each eye's centre. **Hold your gaze on a highlighted target for about 1.5 seconds** to activate it. When an empty screen is chosen, a small card asks you to tap **Choose file**, because the file picker must be opened from a real tap.
- **Head tracking** uses `DeviceOrientationEvent` (alpha/beta/gamma → camera quaternion, rotation only, with recentering). On iPhone/iPad the motion permission is requested **directly from the Enter VR / Enable motion tap**. If motion is denied or unavailable, the app shows a friendly message and you drag to look instead. On desktop, drag to simulate head movement.
- **Recenter** turns the view back to the default direction; a "Rotate to landscape" hint appears in portrait; a Screen Wake Lock keeps the phone awake while VR is active; fullscreen is requested when available.
- If the browser supports **WebXR**, an **Enter XR** button appears in the top bar and hands rendering to the native headset session.

### Settings and persistence

- Settings (lights, volumes, framing, calm/low quality, VR options, props, layout) are saved to `localStorage` under `roomsim:settings:v1`; the 18+ confirmation is stored under `roomsim:adults-confirmed:v1`.
- Chosen files are stored as blobs in **IndexedDB** (`roomsim-media` → `files`) so the room comes back after a reload; missing or unreachable items are skipped with a notice.
- **Help → Reset everything…** clears every screen and poster, deletes saved files from IndexedDB, resets all settings, forgets the adult confirmation and reloads the app.

### Privacy

- Nothing you load is uploaded, shared or sent anywhere. Files stay in this browser (memory + IndexedDB). Only the **Load from a link** feature touches the network, and then your browser requests that URL directly from the host you typed.
- Cross-origin media links are never cached by the service worker.
- The app ships with neutral, abstract artwork only.

---

## Testing checklist

1. **Room, camera, gate** — `npm run dev`, open the URL. The 18+ gate blocks the room; **Enter the room** stays disabled until the checkbox is ticked; **Exit** tries to close the tab and explains if it cannot. After entering: dim room, nine screens, four posters, neon sign, lamp, radio, fan, vape table, HUD. Drag / arrow keys look around, wheel / `+` `-` zoom, `0` resets, double-click a screen leans in. Reload: the gate stays dismissed.
2. **Media** — click the centre screen → pick 2–3 images and a video (or drag files from the file manager onto a screen). Check the screens light up and the room glow tint follows the media. Press `M`: rows show each screen/poster and its file; try framing *Fill / Whole picture / Three across*; **Spread files across all nine screens**; per-row **Clear**; load a direct URL; try a bad URL (toast explains). Reload: layout and files are restored.
3. **Lights and effects** — press `L`: change LED/neon colours and brightness, screen glow, haze; toggle *Low quality* (bloom disappears, image gets crisper); *No flicker or flashes* is on by default. Reload: settings persist.
4. **Props** — click the radio, lamp, blinds, fan and vape. The vape plays a soft inhale, eases the camera, shows a drifting cloud and cools down; with *No flicker or flashes* on, the camera stays still and the cloud is calmer. Press `?`: the help overlay lists 18 touchables and every control.
5. **VR and gyro** — press `V`: split-screen with barrel distortion; both reticles; gaze at a screen for ~1.5 s to fill the ring and open the pick prompt; adjust eye separation, distortion and smoothing in the VR menu; drag the view, press **Recenter**, press **Exit VR** or `Esc`. On a phone (HTTPS), tap **Enter VR** and allow motion; if you deny, drag-look still works. In portrait, the rotate hint appears.
6. **PWA and offline** — run `npm run build && npm run preview`, open in Chrome/Edge, wait a moment and reload: DevTools → Application → Service workers shows `sw.js` activated and a `roomsim-…` cache. Tick *Offline* in DevTools → Network and reload: the app still starts from the cache. On iPhone: Safari → Share → **Add to Home Screen**, launch from the icon (no browser chrome).
7. **Reset** — *Media → Put everything back as it was*: placeholder art returns and the toast confirms. *Help → Reset everything… → Reset everything*: the app reloads to the 18+ gate and `localStorage` / IndexedDB are empty.

Verified in desktop Chromium (headless Chrome) for steps 1–6; real gyroscope, iPhone Safari, file pickers and WebXR need a physical device/headset.

---

## Deploying the PWA

The production build uses a **relative base** (`./`), so the same `dist/` works at a domain root or in any sub-folder — no configuration needed.

### GitHub Pages

1. Push the repository to GitHub (branch `main`).
2. In the repository: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. The workflow [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) runs on every push to `main` (or manually from the **Actions** tab): `npm ci` → `npm run build` → upload `dist/` → deploy to Pages.
4. Open `https://<user>.github.io/<repo>/` — served over HTTPS, so the service worker and motion sensors work. On the iPhone, install it to the home screen from Safari.

### Netlify (or any static host)

- Build command: `npm run build`
- Publish directory: `dist`
- Node version: 20.19+ or 22.12+ (set via `NODE_VERSION=22` if needed).

`dist/` is fully static; Cloudflare Pages, Vercel, Surge or an nginx/Apache folder all work the same way.

### Installing on iPhone (PWA)

1. Host the app over **HTTPS** (GitHub Pages or Netlify) and open it in **Safari** (not Chrome/In-app browsers).
2. Tap **Share → Add to Home Screen → Add**.
3. Launch it from the home-screen icon. It opens full screen in landscape-friendly standalone mode with safe-area padding for the notch and home indicator.
4. Enter VR (`Enter VR` / `V` is desktop; on phone use the **Enter VR** button), then tap **Enable motion** or **Enter VR** and choose **Allow** when iOS asks for motion access. If motion was declined earlier, enable it under iOS Settings → Apps → Safari → **Motion & Orientation Access** (wording varies by iOS version), or simply drag to look around.

On iPhone, the browser's file picker offers the Photo Library, Take Photo or Video, and Choose File — all stay on the device.

---

## Capacitor iOS app

The `ios/` folder is a Capacitor 9 project (SwiftUI lifecycle + local Swift package `CapApp-SPM`, no CocoaPods needed).

- App name **Room Simulator**, placeholder bundle id **`com.example.roomsim`** (change `appId` in `capacitor.config.json` and run `npx cap sync ios` to use your own).
- `webDir` is `dist`; resources load from `capacitor://localhost`, and all asset URLs are relative so they work there too. The service worker is skipped inside the native shell because everything is bundled.
- iOS customisations already in `ios/App/App/`:
  - **Landscape only** (`Info.plist` → both iPhone and iPad orientation lists).
  - **Hidden status bar and home indicator** (`UIStatusBarHidden`, `UIViewControllerBasedStatusBarAppearance = NO`, `.statusBarHidden(true)`, `.persistentSystemOverlays(.hidden)`); the launch screen and view are edge-to-edge with `viewport-fit=cover` and CSS safe-area insets.
  - **Screen stays awake** — `AppDelegate` sets `isIdleTimerDisabled = true`.
  - **Inline video, no gesture required** — `RoomBridgeViewController` (in `CapacitorView.swift`) pins `allowsInlineMediaPlayback = true` and `mediaTypesRequiringUserActionForPlayback = []` on the `WKWebView`.
  - **Usage descriptions** — `NSMotionUsageDescription`, `NSPhotoLibraryUsageDescription`, `NSCameraUsageDescription`.
  - **Original app icon (1024 px) and dark launch screen** generated by `npm run icons`.
  - A shared Xcode scheme (`App`) is checked in so `xcodebuild -scheme App` works on CI.

Typical workflow on a Mac:

```bash
npm install
npm run build
npx cap sync ios     # copies dist/ into ios/App/App/public and updates the Swift package
npx cap open ios     # opens Xcode; choose a simulator or a signing team to run on a device
```

After changing web code, run `npm run build && npx cap sync ios` again (or `npm run cap:sync` after a build).

### Build an unsigned `.ipa` with GitHub Actions

[`.github/workflows/ios-ipa.yml`](.github/workflows/ios-ipa.yml) runs on `macos-latest` on every push to `main` and on manual dispatch:

1. `npm ci`, `npm run build`, `npx cap sync ios`.
2. `xcodebuild archive` for `generic/platform=iOS` with
   `CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGNING_IDENTITY="" DEVELOPMENT_TEAM=""`.
3. Repackages `App.app` as `Payload/RoomSimulator.app` and zips it into **`RoomSimulator.ipa`**.
4. Uploads it as the workflow artifact **`RoomSimulator-ipa`** (kept 14 days).

To get it: GitHub → **Actions** → *Build unsigned iOS IPA* → **Run workflow** (or open the run from your latest push) → download **RoomSimulator-ipa** at the bottom of the run summary and unzip it to get `RoomSimulator.ipa`.

---

## Install the .ipa on iPhone from Windows

The IPA from the workflow is **unsigned** (Personal Team only, no Apple Developer account required). On Windows, [Sideloadly](https://sideloadly.io/) signs it with your own free Apple ID and installs it over USB.

### One-time setup

1. Download **iTunes** and **iCloud** for Windows from **apple.com** (for example `https://www.apple.com/itunes/download/win64` and the iCloud for Windows page). Install the versions from Apple's website — **not** the Microsoft Store versions. Sideloadly relies on the Apple Mobile Device services that only the website installers set up.
2. Download and install **Sideloadly** from `https://sideloadly.io/` (Windows installer).
3. On the iPhone, make sure a passcode is set (needed for trust prompts) and that you know your Apple ID and password (and can approve a two-factor authentication prompt on another Apple device if asked).

### Install the app

1. Download the **RoomSimulator-ipa** artifact from the successful workflow run and unzip it — you get `RoomSimulator.ipa`.
2. Connect the iPhone to the PC with a USB data cable, unlock it, and tap **Trust This Computer** on the phone (enter the passcode).
3. Open **Sideloadly**. Your iPhone should appear under *Device*. If it does not, unlock the phone, re-plug the cable, and use the refresh button next to the device list (iTunes must be able to see the phone).
4. **Drag `RoomSimulator.ipa` onto the Sideloadly window** (or click the IPA icon and select it).
5. Type your **Apple ID** into the *Apple account* field. Sideloadly asks Apple to sign the app with a free personal certificate; you may need to enter your Apple ID password and approve a 2FA prompt. (Your Apple ID is used only by Sideloadly to talk to Apple's signing service.)
6. Click **Start**. Sideloadly uploads the signed app and installs it on the phone. Keep the phone unlocked and connected until it reports **Done**.
7. **Trust the developer app on the iPhone** (required before the icon will open): **Settings → General → VPN & Device Management → Developer App** → tap your Apple ID → **Trust "Apple Development: …"** → Trust.
8. **Turn on Developer Mode** (iOS 16 and later): **Settings → Privacy & Security → Developer Mode → On** → Restart → after unlocking, confirm **Turn On**. The Developer Mode row appears only after the phone has been connected to Xcode or installed a development-signed app via Sideloadly.
9. Open **Room Simulator** from the home screen. Allow motion access when the VR mode asks for it.

### Free Apple ID limits and renewing

- A free Apple ID signs apps with a **7-day** provisioning profile: after 7 days the app stops opening until you reinstall it with Sideloadly (same steps, the app's data on the device is kept). A free account can sign at most **3 apps** at a time per device.
- **AltStore** (with AltServer on the same PC) can refresh the app automatically over Wi-Fi before the 7 days run out: install AltStore, let AltServer run in the Windows system tray, sign in with the same Apple ID in AltStore → Settings, and add `RoomSimulator.ipa` to AltStore. With *Background Refresh* enabled, the phone re-signs the app when it is on the same Wi-Fi network as the PC.
- With a paid Apple Developer Program account you can sign for a full year (or use TestFlight / Ad Hoc distribution) by adding your team in Xcode instead of sideloading.

---

## Project structure

```text
index.html                  App shell: canvas, HUD, panels, gate, VR overlay
public/
  manifest.webmanifest      PWA manifest (standalone, landscape, #070810)
  icons/                    Original PNG icons (192, 512, maskable, Apple touch, favicon)
  sw.js                     (template) service worker — filled with the precache list at build
src/
  main.js                   Boot + frame loop (camera, VR, props, lighting, interaction, media)
  constants.js              Room, screen grid, posters, neon, window geometry
  EventBus.js               Tiny pub/sub used for all module communication
  Settings.js               Defaults, validation, persistence (localStorage), reset
  MediaDB.js                IndexedDB blob store for chosen files
  MediaManager.js           Files/URLs, textures and videos, framing, restore, colour sampling
  Scene.js                  Renderer, camera, room build, EffectComposer + bloom
  CameraRig.js              Drag/keys/wheel/pinch look, zoom, lean-in and peek animations
  Lighting.js               LED strip, neon sign, fog, haze particles, screen glow lights
  Interaction.js            Raycast targeting, highlights, labels, Enter/Space, VR gaze dwell
  Props.js + props/         Vape, ceiling fan, desk lamp, window blind, radio
  VRMode.js                 SBS stereo, lens distortion, gyro/WebXR, wake lock, gaze reticle
  AudioEngine.js            Web Audio synthesised sounds (inhale, click, relay, blind, hum, radio)
  UI.js                     Gate, HUD, panels, help, toasts, modal, VR mirroring, hotkeys
  styles.css                Design system, responsive + safe-area layout, VR overlay
  utils/                    math, dom and procedural canvas textures
scripts/generate-icons.mjs  Dependency-free PNG generator (PWA icons, iOS icon + splash)
ios/                        Capacitor 9 iOS project (SwiftUI + SPM)
.github/workflows/
  deploy.yml                Build and deploy to GitHub Pages
  ios-ipa.yml               Unsigned archive → RoomSimulator.ipa artifact
capacitor.config.json       Capacitor config (com.example.roomsim, webDir dist, iosScheme capacitor)
```

### How it fits together

- Modules never reach into each other's DOM; they talk through `EventBus` (`settings:changed`, `media:changed`, `media:screenColor`, `interact:register`, `interact:label`, `interact:activate`, `vr:changed`, `ui:toast`, `app:resetEverything`, …).
- `Settings` is the single source of truth for persisted state; UI controls write through `settings.set(path, value)` and re-sync from `settings:changed`.
- Screens are emissive materials; `MediaManager` samples each screen's average colour (periodically for video) and `Lighting` moves the matching glow light. In *No flicker or flashes* mode brightness changes are slow and never sudden.
- `VRMode.render(dt)` takes over the frame in VR: two eye cameras render to linear half-float targets, then a fullscreen shader applies lens distortion, chromatic aberration and vignette into each half of the canvas. WebXR sessions use the renderer's own XR path.
- The service worker is generated at build time by a small Vite plugin that injects the cache name and the list of hashed files from the bundle, so offline works after the very first load and each new build gets a fresh cache.

## Browser support

- **Desktop:** recent Chrome, Edge, Firefox and Safari (WebGL 2, ES modules).
- **iPhone/iPad:** iOS/iPadOS Safari 16+ as a home-screen PWA, or the Capacitor app. Motion tracking requires HTTPS and a user gesture to grant permission.
- If WebGL is unavailable the app shows a readable message instead of a blank screen.
