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

The room itself is view-only — nothing in the 3D scene is clickable. Look around a full 360° and tilt about ±70°:

| Action | Mouse / keyboard | Touch |
| --- | --- | --- |
| Look around | Drag, or arrow keys | Drag |
| Zoom (field of view 18–90°) | Mouse wheel (zooms toward the cursor), `+` / `-` | Pinch, or the HUD zoom icons |
| Reset the view | `0` or `Home` | — |
| Main menu (media, volume, VR) | `M`, or the ⋮ icon | **⋮** icon |
| Options (lights, haze, props, comfort) | `L`, or the sliders icon | **Options** icon |
| Vape | The vape icon | **Vape** icon |
| Zoom in / out | `+` / `-`, or the HUD icons | HUD icons |
| Help | `?` | **?** inside the main menu |
| Fullscreen | `F` | Button in the main menu |
| Enter / exit VR | `V` | Switch in the main menu |
| Close any panel, modal or VR | `Esc` | Close button / backdrop |

While watching, only a small semi-transparent icon stack on the right is visible (vape, zoom in, zoom out, options, main menu — from top to bottom). The icons fade out after about 3 seconds of inactivity and come back on any pointer, touch, key or wheel activity. Panels slide in from the right and close with `Esc`, their close button or a click on the backdrop.

The camera breathes gently (a slow 5–6 s cycle with a longer exhale, tiny height and pitch changes and occasional re-settling) and the foreground body rises and falls in sync. **Options → Natural movement** turns this off, and it also pauses in VR and when your system asks for reduced motion.

### Media — the main menu

Open the **Main menu** (`M` or ⋮). It is the only place where monitors, posters and sound are configured:

- **Monitors (1–9)** — one row per screen, in the room's layout: 1 Far-left (portrait), 2 Upper-left, 3 Lower-left, 4 Centre, 5 Upper-right, 6 Lower-right, 7 Far-right (portrait), 8 Wall left, 9 Wall right.
  - Thumbnail, name and **Choose…** / **Clear** (or drag image/video files straight onto a row).
  - **On / Off** power (off screens pause their video and show dark glass with a dim standby LED), **Mute**, a per-screen **volume** slider, and framing **Fill / Whole**.
- **Poster slots (P1–P4)** — one row per poster with thumbnail, **Choose…** / **Clear**, or drop a file on the row.
- **Load files…** picks several files at once; they fill empty monitors first, then replace from the start.
- **Spread across monitors** repeats the current files to fill all nine screens; **Mirror rows** makes each monitor show the file loaded on its row's first slot (Far-left feeds the whole left cluster, Upper-left the lower-left screen, Centre both right-hand screens and Far-right the far-right one; the two wall screens mirror each other).
- **Load from a link** — paste a direct image or video URL (`https://…`) and choose which monitor or poster it loads onto. Your browser fetches the URL directly from that host; some hosts block embedding (CORS) — if a link fails, download the file and choose it from your device instead.
- **Play video sound**, **Master volume**, **Mute all video sound** and the **Vape & prop volume** slider. Videos start muted until you switch *Play video sound* on. Each screen's own volume is multiplied by the master volume.
- **Enter VR** switch (same as `V`), **Eye separation (IPD)** 55–72 mm and **Head smoothing**, an **Enter XR** button when the browser supports WebXR, **Fullscreen**, **Help**, **Restore placeholder art** (clears every monitor and poster but keeps your lighting and VR settings) and **Reset everything…**.

Per-screen power, mute, volume and framing are saved with the rest of the settings and restored on the next visit.

Images use `THREE.Texture`, videos use `THREE.VideoTexture` driven by a hidden looping, muted, inline `<video>` element that starts after your first interaction. Replaced textures and videos are disposed properly.

### Options — lights, haze, props and comfort

Open **Options** (`L` or the sliders icon):

- **Pink LED strips** — colour and brightness. Two strips follow these settings: the line along the wall/ceiling edge and the strip under the desk's front edge (emissive meshes plus cheap fill lights).
- **Neon sign** — colour and brightness.
- **Screen glow** — point lights in front of the monitors follow the average colour of whatever is playing (re-sampled periodically for videos) and tint the haze.
- **Haze amount** 0–100 % (default 35 %) and **Haze colour**. Haze is built from soft additive sprites in three height layers (thickest near the ceiling LED line), each at 3–12 % opacity, drifting slowly with time-based noise and fading smoothly in and out. It tints toward the nearest light colour (LED strip, neon, fairy lights, strongest screen).
- **Room props** — Ceiling fan, Corner lamp, Window blind open and Radio switches.
- **Natural movement** (on by default) — subtle camera breathing (5–6 s cycle, a few millimetres of height, a fraction of a degree of pitch, longer exhale, occasional re-settling) with the foreground body moving in sync.
- **No flicker or flashes** (calm mode, off by default) — keeps LEDs, neon, screen glow, haze drift and the vape completely steady with no pulsing, grain or flicker, and slows the camera.
- **Low quality** — turns off bloom and desk reflections, lowers the pixel ratio, light count and haze sprite count (for older phones).

Bloom (`UnrealBloomPass`, then `OutputPass`) is tuned soft, followed by a light vignette and very subtle film grain (off in calm mode). On desktop the glossy desk top is a low-resolution `Reflector` under a translucent clearcoat layer, and it falls back to baked environment reflections in *Low quality* and on iPhone.

### Vape and other props

Nothing in the room is clickable; props are switched from the HUD icons or the Options panel:

| Prop | Where | What it does |
| --- | --- | --- |
| **Vape** | On the desk, next to the keyboard | The **vape icon** (or the VR head gesture below) is the only trigger. Its tip glows warm while inhaling with a soft synthesised inhale (volume follows the *Vape & prop volume* slider), the camera's breathing deepens, and a pink-white low-opacity cloud drifts forward/up from below the view, expands, thins and blends into the haze over about 8 seconds. Cooldown about 3 seconds. |
| **Ceiling fan** | Ceiling | Toggle the spin and a soft looped hum (Options). |
| **Corner lamp** | On the cabinet, left side | Toggle its warm light and glow (Options). |
| **Window blind** | Window wall | Open or close the slats with a short rattle (Options). |
| **Radio** | On the cabinet, left side | Play or stop a quiet ambient loop with a relay click (Options). |

The vape smoking cloud is slower and fainter in calm mode and works in VR as well.

### VR split-screen

Press `V` or flip the **Enter VR** switch in the main menu:

- **Flat side-by-side stereoscopic view** for Cardboard-style viewers: two eye cameras, adjustable **Eye separation (IPD)** (55–72 mm, default 63 mm) and **Head smoothing** in the main menu. There is **no lens distortion** — each eye gets a 1:1 pass-through of its rendered half of the screen.
- Entering VR hides all 2D UI. The only interface is a small **3D HUD** drawn on canvas-textured planes about **1.1 m ahead** and roughly **25° below the horizon**, slowly following your yaw: a bottom bar with **zoom −, zoom +, Menu and Vape** (plus a volume/vape status readout), and an expandable **VR menu** with every monitor slot (name, **On/Off**, **Clear**, and **Choose…** where file picking is allowed), a **Sound** toggle, **Master volume** (− / + in 5 % steps or the slider bar), **Recenter**, the motion permission button and **VR OFF**.
- A **head dot** sits at the centre of each eye. Gaze at a HUD control: a thin ring fills while you hold for about **1 second** to press it. The volume − / + buttons repeat every 0.5 s while you keep holding, and the slider follows your gaze directly. Only the HUD is ever interactive — you are not pointing at the room.
- **Head gestures**, measured from the Recenter-forward direction:
  - Turn about **110° right and hold 0.5 s** to open the VR menu; turning back to within about **60°** of the front closes it.
  - Turn about **100° left and hold 0.5 s** to take **one vape pull** (same cooldown). It does not fire while the menu is open, during the vape cooldown, or for 1 s after Recenter.
  - While charging, a thin pink glow pulses around the screen edge, and a short tick sounds when it fires.
- **Head tracking** uses `DeviceOrientationEvent` (alpha/beta/gamma → camera quaternion, yaw recentering, smoothed with the 180° wrap handled), plus **drag to look** as a fallback on desktop, or when motion is denied or unavailable. On iPhone/iPad the motion permission is requested **directly from the Enter VR tap** — or later from the in-VR motion button if the first attempt was missed.
- **Recenter** resets the view forward; a "rotate to landscape" hint appears in portrait; a Screen Wake Lock keeps the phone awake; fullscreen and landscape lock are requested when available.
- On iPhone VR, in-VR file picking is disabled: the menu lists each monitor's name with **Clear** and **On/Off** only — load files from the main menu outside VR. On desktop VR, **Choose…** opens the normal file dialog and you lower your gaze back to the HUD afterwards.
- If the browser supports **WebXR**, **Enter XR** appears in the main menu and hands rendering to the native headset session.

### Settings and persistence

- Settings (lights, haze colour, screen glow, volumes, per-screen power / mute / volume / framing, natural movement, calm mode, low quality, IPD, head smoothing, props, layout) are saved to `localStorage` under `roomsim:settings:v1`; the 18+ confirmation is stored under `roomsim:adults-confirmed:v1`.
- Chosen files are stored as blobs in **IndexedDB** (`roomsim-media` → `files`) so the room comes back after a reload; missing or unreachable items are skipped with a notice.
- **Reset everything…** (in the main menu and Help) clears every monitor and poster, deletes saved files from IndexedDB, resets all settings, forgets the adult confirmation and reloads the app.

### Privacy

- Nothing you load is uploaded, shared or sent anywhere. Files stay in this browser (memory + IndexedDB). Only the **Load from a link** feature touches the network, and then your browser requests that URL directly from the host you typed.
- Cross-origin media links are never cached by the service worker.
- The app ships with neutral, abstract artwork only.

---

## Testing checklist

1. **Room, camera, gate** — `npm run dev`, open the URL. The 18+ gate blocks the room; **Enter the room** stays disabled until the checkbox is ticked; **Exit** tries to close the tab and explains if it cannot. After entering: dim pink room, seven desk monitors (two portrait at the ends, stacked pairs, one centre) plus two wall screens, posters, neon sign, fairy lights, shelf and plant, blinds, rug, glossy pink-white desk with keyboard, mouse, drink, USB stick, speaker, notebook and pen, a corner lamp and radio on the cabinet, ceiling fan, and the foreground sweatpants legs with pink socks on the desk edge. Drag / arrow keys look a full 360° and ±70°, wheel / `+` `-` / pinch zoom toward the cursor, `0` resets, gentle breathing is visible. Nothing in the room reacts to clicks or taps. Reload: the gate stays dismissed.
2. **HUD and panels** — only the right-side icon stack (vape, zoom in, zoom out, options, main menu) is visible; it fades after ~3 s and returns on any input. Click the icons or press `M`, `L`, `?`, `F`, `V`, `Esc`; panels slide in from the right and close on `Esc`, the close button or the backdrop.
3. **Main menu and media** — press `M`: nine monitor rows and four poster rows show thumbnails, names, **Choose…** / **Clear**; drop files onto a row; toggle **On/Off** (video pauses, standby LED), **Mute**, per-screen volume and **Fill / Whole**; try **Load files…** with several files, **Spread across monitors**, **Mirror rows**, **Load from a link** (bad URL shows a toast); check the room glow follows the media. Reload: rows, files, power, volume, mute and framing are restored.
4. **Options** — press `L`: change LED and neon colours/brightness, screen glow, haze amount and haze colour; toggle the fan, corner lamp, window blind and radio; toggle **Natural movement** (breathing stops), **No flicker or flashes** (steady lights, no grain) and **Low quality** (bloom and desk mirror gone, fewer lights/sprites). Reload: settings persist.
5. **Vape** — click the vape icon: the button dims/cools down for ~3 s, the tip glows warm, there is a soft inhale, breathing deepens and a pink-white cloud drifts forward/up and dissolves into the haze. Clicking again during the cooldown does nothing. In calm mode the cloud is calmer.
6. **VR and gestures** — press `V` or the **Enter VR** switch: flat split-screen (no distortion), only the 3D HUD floating below the centre of view, head dot at each eye. Look down at the HUD and hold on **MENU** ~1 s (thin ring fills) — the VR menu opens; try **On/Off**, **Clear**, **Choose…** (desktop), sound toggle, volume − / + (repeat while held) and the volume slider, **Recenter**, motion button and **VR OFF**. Turn right ~110° and hold 0.5 s to open the menu by gesture, turn back to close it; turn left ~100° and hold 0.5 s for one vape pull (blocked while the menu is open, during cooldown, and for 1 s after Recenter) with a screen-edge glow while charging and a tick when it fires. Drag to look works as fallback; `Esc` leaves VR. On a phone (HTTPS), tapping **Enter VR** asks for motion permission; denying it still allows drag-look.
7. **PWA and offline** — run `npm run build && npm run preview`, open in Chrome/Edge, wait a moment and reload: DevTools → Application → Service workers shows `sw.js` activated and a `roomsim-v2-…` cache. Tick *Offline* in DevTools → Network and reload: the app still starts from the cache. On iPhone: Safari → Share → **Add to Home Screen**, launch from the icon (no browser chrome).
8. **Reset** — *Main menu → Restore placeholder art*: placeholder art returns and the toast confirms. *Reset everything… → Reset everything*: the app reloads to the 18+ gate and `localStorage` / IndexedDB are empty.

Verified in desktop Chromium (headless Chrome, software WebGL) for steps 1–8: gate flow, HUD/panels, row controls and persistence, vape cooldown, VR split-screen, gaze dwell on the HUD, gesture open/close and vape gesture; real gyroscope, iPhone Safari, native file pickers and WebXR need a physical device/headset.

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
index.html                  App shell: canvas, gate, icon stack, slide-in panels, VR overlay/HUD, modal
public/
  manifest.webmanifest      PWA manifest (standalone, landscape, #070810)
  icons/                    Original PNG icons (192, 512, maskable, Apple touch, favicon)
src/
  main.js                   Boot + frame loop (camera, VR, props, lighting, interaction, media)
  constants.js              Room, desk layout (monitors 1–9, posters, props on desk), door, window, shelf, cabinet
  EventBus.js               Tiny pub/sub used for all module communication
  Settings.js               Defaults, validation, migration, persistence (localStorage), per-screen state, reset
  MediaDB.js                IndexedDB blob store for chosen files
  MediaManager.js           Files/URLs, nine screen slots (placeholder art, power, mute, volume, framing), restore, colour sampling
  Scene.js                  Renderer, camera, room build (walls, floor, rug, posters, neon, fairy lights, shelf, cabinet, chair), EffectComposer + bloom
  DeskScene.js              Glossy desk with Reflector + overlay, keyboard, mouse, drink, USB stick, speaker, foreground legs/socks/notebook/armrest
  MonitorFactory.js         Reusable monitor builder: thin bezel, housing, stand or wall bracket, LED, glass, picture, light spill
  CameraRig.js              Drag/keys/wheel/pinch look (full 360° yaw, ±70° pitch), cursor-centred zoom, breathing, vape easing
  Lighting.js               Pink LED strips, neon glow, fog, layered smoke haze, screen glow lights, PMREM environment
  Interaction.js            VR-only gaze: HUD hit-testing, 1 s dwell, 0.5 s volume repeat, slider follow
  Props.js + props/         Vape (on the desk), ceiling fan, corner lamp (on cabinet), window blind, radio
  VRMode.js                 Flat SBS stereo (no distortion), 3D HUD, gaze reticle, head gestures, gyro/WebXR, wake lock
  AudioEngine.js            Web Audio synthesised sounds (inhale, click, relay, blind, hum, radio)
  UI.js                     Gate, icon stack, main menu + options + help panels, toasts, modal, VR mirroring, hotkeys
  styles.css                Design system, responsive + safe-area layout, VR overlay/glow
  pwa/service-worker.js     (template) service worker — filled with the precache list at build
  utils/                    math, dom and procedural canvas textures
scripts/generate-icons.mjs  Dependency-free PNG generator (PWA icons, iOS icon + splash)
ios/                        Capacitor 9 iOS project (SwiftUI + SPM)
.github/workflows/
  deploy.yml                Build and deploy to GitHub Pages
  ios-ipa.yml               Unsigned archive → RoomSimulator.ipa artifact
capacitor.config.json       Capacitor config (com.example.roomsim, webDir dist, iosScheme capacitor)
```

### How it fits together

- Modules talk through `EventBus` (`settings:changed`, `media:changed`, `media:screenColor`, `scene:resize`, `vape:pull`, `vape:triggered`, `vr:changed`, `vr:xrSupport`, `ui:toast`, `app:resetEverything`, …) rather than reaching into each other's DOM.
- `Settings` is the single source of truth for persisted state; UI controls write through `settings.set(path, value)` and re-sync from `settings:changed`.
- `Scene` builds the room and the nine monitor slots with `MonitorFactory` (each slot is a power group plus an on/off glass pair with its own picture material); `MediaManager` assigns canvas/video textures per slot, keeps placeholder art when a slot is empty or powered off, and samples each screen's average colour. In *No flicker or flashes* mode brightness changes are slow and never sudden.
- `DeskScene` and `Props` are static: the room has no clickable objects; the only room-level triggers are the icon stack, hotkeys, and (in VR) head gestures. The foreground body group follows the camera's breathing lift.
- `VRMode.render(dt)` takes over the frame in VR: two eye cameras render to linear half-float targets, then a pass-through shader tone-maps and writes each half of the canvas flat (no distortion). The 3D HUD is a pair of canvas-texture planes that slowly follow the head's yaw; `Interaction` raycasts the view centre against their invisible hit planes and feeds `VRMode.setGaze`, which draws the head dot and progress ring in each eye. WebXR sessions use the renderer's own XR path.
- The service worker is generated at build time by a small Vite plugin that injects the cache name (`roomsim-v2-<hash>`) and the list of hashed files from the bundle, so offline works after the very first load and each new build gets a fresh cache.

## Browser support

- **Desktop:** recent Chrome, Edge, Firefox and Safari (WebGL 2, ES modules).
- **iPhone/iPad:** iOS/iPadOS Safari 16+ as a home-screen PWA, or the Capacitor app. Motion tracking requires HTTPS and a user gesture to grant permission.
- If WebGL is unavailable the app shows a readable message instead of a blank screen.
