import * as THREE from 'three';
import { CAMERA_BASE, SCREENS } from './constants.js';
import { clamp, degToRad, lerp } from './utils/math.js';

// ------------------------------------------------------------------ tuning
const EYE_FOV = 72;
const MIN_EYE_FOV = 40;
const MAX_EYE_FOV = 104;
const ZOOM_IN_FACTOR = 0.84;
const TARGET_CAP_NORMAL = 1440;
const TARGET_CAP_LOW = 1024;

// 3D HUD anchored about 1.1 m ahead and ~25° below the horizon, slowly following yaw.
// The follow is deliberately slow so aiming by head turn stays stable while dwelling.
const HUD_DISTANCE = 1.1;
const HUD_DROP_ANGLE = degToRad(25);
const HUD_DROP_FOV_FACTOR = 0.68;
const HUD_FOLLOW_RATE = 0.4;
const HUD_BAR_W = 0.92;
const BAR_CW = 1000;
const BAR_CH = 160;
const HUD_BAR_H = HUD_BAR_W * (BAR_CH / BAR_CW);
const HUD_MENU_W = 0.94;
const HUD_MENU_H = HUD_MENU_W * (720 / 1120);
const HUD_MENU_GAP = 0.03;

// HUD canvas layouts (pixels). MENU sits on the horizontal midpoint so the
// resting gaze (straight ahead at the bar) lands on it; zoom− / zoom+ / vape
// are reached with a slight head turn.
const BAR_BUTTONS = [
  { id: 'zoom-out', x: 14, y: 6, w: 180, h: 148, label: 'Zoom out' },
  { id: 'zoom-in', x: 206, y: 6, w: 180, h: 148, label: 'Zoom in' },
  { id: 'menu', x: 407, y: 6, w: 186, h: 148, label: 'Menu' },
  { id: 'vape', x: 605, y: 6, w: 186, h: 148, label: 'Vape' },
];

const MENU_CW = 1120;
const MENU_CH = 720;
const ROW_X = 24;
const ROW_Y0 = 78;
const ROW_H = 48;
const ROW_W = 836;
const COL_X = 876;
const COL_W = 220;
const MENU_COL_BUTTONS = [
  { id: 'sound-toggle', x: COL_X, y: 78, w: COL_W, h: 44, label: 'Sound' },
  { id: 'vol-minus', x: COL_X, y: 162, w: 44, h: 60, label: 'Volume down' },
  { id: 'vol-slider', kind: 'slider', x: 942, y: 162, w: 92, h: 60, label: 'Volume' },
  { id: 'vol-plus', x: 1056, y: 162, w: 40, h: 60, label: 'Volume up' },
  { id: 'recenter', x: COL_X, y: 272, w: COL_W, h: 42, label: 'Recenter' },
  { id: 'motion', x: COL_X, y: 322, w: COL_W, h: 42, label: 'Motion' },
  { id: 'vr-exit', x: COL_X, y: 372, w: COL_W, h: 50, label: 'Exit VR' },
];

// Head gestures, measured relative to the Recenter-forward direction.
const GESTURE_MENU_ANGLE = degToRad(110); // turn right this far...
const GESTURE_MENU_HOLD = 0.5; // ...and hold to open the VR menu
const GESTURE_MENU_CLOSE = degToRad(60); // turn back within this of front to close it
const GESTURE_VAPE_ANGLE = degToRad(100); // turn left this far...
const GESTURE_VAPE_HOLD = 0.5; // ...and hold for one vape pull
const GESTURE_VAPE_RESET = degToRad(72); // come back inside this before another pull can charge
const GESTURE_TOLERANCE = degToRad(6); // "about" this many degrees counts as reached
const GESTURE_REARM = degToRad(30); // turned back this close to front re-arms menu opening
const GESTURE_RECENTER_LOCKOUT = 1.0; // nothing fires for 1 s after Recenter / entering VR

const VOLUME_STEP = 0.05;

const ZEE = new THREE.Vector3(0, 0, 1);
const UP = new THREE.Vector3(0, 1, 0);
const FORWARD = new THREE.Vector3(0, 0, -1);
const CENTRE_NDC = new THREE.Vector2(0, 0);
const Q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5));
const EMPTY_GAZE = Object.freeze({ progress: 0, active: false, ready: false, label: '', hoverId: null });

const BLIT_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// Flat pass-through split screen: no lens distortion, only tone mapping + colour space.
const BLIT_FRAGMENT = /* glsl */ `
  uniform sampler2D tDiffuse;
  varying vec2 vUv;
  void main() {
    gl_FragColor = vec4(texture2D(tDiffuse, vUv).rgb, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const GAZE_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// Head dot at the eye centre plus a thin dwell ring that fills clockwise from the top.
const GAZE_FRAGMENT = /* glsl */ `
  uniform float uProgress;
  uniform float uActive;
  varying vec2 vUv;
  const float TAU = 6.2831853;
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    float aa = 0.032;
    float dotA = 1.0 - smoothstep(0.13 - aa, 0.13 + aa, r);
    float ring = smoothstep(0.70 - aa, 0.70 + aa, r) * (1.0 - smoothstep(0.82 - aa, 0.82 + aa, r));
    float ang = atan(p.x, p.y);
    if (ang < 0.0) ang += TAU;
    float arc = step(ang, uProgress * TAU) * step(0.0001, uProgress);
    float trackA = ring * 0.26 * uActive;
    float arcA = ring * arc * uActive;
    float a = max(dotA * 0.92, max(trackA, arcA));
    if (a < 0.012) discard;
    vec3 col = mix(vec3(1.0, 0.94, 0.98), vec3(1.0, 0.52, 0.84), step(0.5, arcA));
    gl_FragColor = vec4(col, a);
  }
`;

function rr(ctx, x, y, w, h, r) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function fitText(ctx, text, maxWidth) {
  const str = String(text ?? '');
  if (ctx.measureText(str).width <= maxWidth) return str;
  let lo = 0;
  let hi = str.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(`${str.slice(0, mid)}…`).width <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return `${str.slice(0, Math.max(0, lo))}…`;
}

const FONT = '"Segoe UI", system-ui, -apple-system, Roboto, sans-serif';

/**
 * VR support with two paths:
 *  - Cardboard split-screen ("SBS"): two eye cameras render linear HDR into
 *    half-size targets that are blitted 1:1 into each half of the canvas (flat,
 *    no lens distortion). A canvas-texture 3D HUD floats ahead of the viewer
 *    and is the only interactive surface, driven by gaze + dwell.
 *  - WebXR: when the browser supports an immersive-vr session, rendering is
 *    delegated to Three's WebXRManager with the camera parented to a room anchor.
 *
 * Head tracking uses DeviceOrientation (with recentering + smoothing) and falls
 * back to pointer drag when sensors are denied or unavailable.
 */
export class VRMode {
  constructor({
    scene,
    renderer,
    camera,
    cameraRig,
    bus,
    settings,
    media = null,
    audio = null,
    isAppleMobile = false,
  }) {
    this.scene = scene;
    this.renderer = renderer;
    this.camera = camera;
    this.cameraRig = cameraRig;
    this.bus = bus;
    this.settings = settings;
    this.media = media;
    this.audio = audio;
    this.pickAllowed = !isAppleMobile;

    this.active = false;
    this.xr = { session: null };
    this.xrSupported = false;
    this.xrAnchor = null;
    this.zoomFov = EYE_FOV;

    // SBS eye + ray cameras.
    this.eyeCameras = [
      new THREE.PerspectiveCamera(EYE_FOV, 1, 0.03, 60),
      new THREE.PerspectiveCamera(EYE_FOV, 1, 0.03, 60),
    ];
    this.rayCamera = new THREE.PerspectiveCamera(EYE_FOV, 1, 0.03, 60);
    this.targets = [null, null];
    this._targetSize = { w: 0, h: 0 };
    this._bufferSize = new THREE.Vector2();
    this._cssSize = new THREE.Vector2();
    this._clearColor = new THREE.Color();

    // Head tracking.
    this.headQuaternion = new THREE.Quaternion();
    this._euler = new THREE.Euler(0, 0, 0, 'YXZ');
    this._rawQuat = new THREE.Quaternion();
    this._qTmp = new THREE.Quaternion();
    this._vTmp = new THREE.Vector3();
    this._right = new THREE.Vector3();
    this._smoothedRaw = null;
    this.recenterOffset = new THREE.Quaternion();
    this.gyroSession = false;
    this._orientation = null;
    this.desktopYaw = 0;
    this.desktopPitch = 0;
    this._lookPointer = null;
    this._entering = false;
    this._enteringXR = false;
    this._requestedFullscreen = false;
    this.wakeLock = null;
    this._hintTimer = null;
    this._messageTimer = null;
    this._pendingMessage = null;
    this._elapsed = 0;

    // HUD + gaze state.
    this.hudYaw = 0;
    this.menuOpen = false;
    this.hoverId = null;
    this.mediaState = null;
    this.vapeCooldown = 0;
    this.gaze = { ...EMPTY_GAZE };
    this.gesture = this._freshGesture();
    this._hudDirty = true;
    this._lastGlow = -1;
    this._raycaster = new THREE.Raycaster();
    this._raycaster.far = 4;

    this._dom = {};
    this.hudBarHits = [];
    this.hudMenuHits = [];
    this._activeHits = [];

    if (typeof window.DeviceOrientationEvent === 'undefined') this.motionPermission = 'unsupported';
    else if (typeof window.DeviceOrientationEvent.requestPermission === 'function') this.motionPermission = 'prompt';
    else this.motionPermission = 'granted';

    this._initBlit();
    this._initGaze();
    this._initHud();
    this.renderer.xr.enabled = true;
  }

  _freshGesture() {
    return {
      yaw: 0,
      lastRawYaw: null,
      menuHold: 0,
      vapeHold: 0,
      menuArmed: true,
      menuFromGesture: false,
      vapeArmed: true,
      lockout: GESTURE_RECENTER_LOCKOUT,
      flash: 0,
      glow: 0,
    };
  }

  _resetGestureTracking() {
    this.gesture = this._freshGesture();
  }

  // ----------------------------------------------------------------- shaders

  _initBlit() {
    this.blitMaterial = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null } },
      vertexShader: BLIT_VERTEX,
      fragmentShader: BLIT_FRAGMENT,
      depthTest: false,
      depthWrite: false,
      toneMapped: true,
    });
    this.blitScene = new THREE.Scene();
    this.blitCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.blitMaterial);
    quad.frustumCulled = false;
    this.blitScene.add(quad);
  }

  _initGaze() {
    this.gazeMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uProgress: { value: 0 },
        uActive: { value: 0 },
      },
      vertexShader: GAZE_VERTEX,
      fragmentShader: GAZE_FRAGMENT,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    });
    this.gazeMeshes = [];
    const geo = new THREE.PlaneGeometry(0.092, 0.092);
    for (const cam of this.eyeCameras) {
      const mesh = new THREE.Mesh(geo, this.gazeMaterial);
      mesh.position.set(0, 0, -1.2);
      mesh.renderOrder = 60;
      mesh.frustumCulled = false;
      mesh.visible = false;
      cam.add(mesh);
      this.scene.add(cam);
      this.gazeMeshes.push(mesh);
    }
  }

  // --------------------------------------------------------------------- HUD

  _canvasTexture(canvas) {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    return tex;
  }

  _makeHitPlane(mat, planeW, planeH, rect, canvasW, canvasH) {
    const geo = new THREE.PlaneGeometry((rect.w / canvasW) * planeW, (rect.h / canvasH) * planeH);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(
      ((rect.x + rect.w / 2) / canvasW - 0.5) * planeW,
      (0.5 - (rect.y + rect.h / 2) / canvasH) * planeH,
      0.004,
    );
    mesh.renderOrder = 49;
    mesh.frustumCulled = false;
    mesh.userData.hud = { id: rect.id, kind: rect.kind || 'button', index: rect.index ?? -1 };
    return mesh;
  }

  _initHud() {
    const root = new THREE.Group();
    root.name = 'vr-hud';
    root.visible = false;
    this.hudRoot = root;
    this.scene.add(root);

    const hitMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthTest: false,
      depthWrite: false,
      colorWrite: false,
      toneMapped: false,
      fog: false,
    });

    // Bottom icon bar.
    this.barCanvas = document.createElement('canvas');
    this.barCanvas.width = BAR_CW;
    this.barCanvas.height = BAR_CH;
    this.barCtx = this.barCanvas.getContext('2d');
    this.barTexture = this._canvasTexture(this.barCanvas);
    this.barMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(HUD_BAR_W, HUD_BAR_H),
      new THREE.MeshBasicMaterial({
        map: this.barTexture,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
        fog: false,
      }),
    );
    this.barMesh.renderOrder = 51;
    this.barMesh.frustumCulled = false;
    root.add(this.barMesh);

    this.hudBarHits = BAR_BUTTONS.map((rect) => this._makeHitPlane(hitMat, HUD_BAR_W, HUD_BAR_H, rect, BAR_CW, BAR_CH));
    for (const mesh of this.hudBarHits) root.add(mesh);

    // Expandable menu panel that sits above the bar.
    this.menuGroup = new THREE.Group();
    this.menuGroup.position.set(0, HUD_BAR_H / 2 + HUD_MENU_GAP + HUD_MENU_H / 2, 0);
    this.menuGroup.visible = false;
    root.add(this.menuGroup);

    this.menuCanvas = document.createElement('canvas');
    this.menuCanvas.width = MENU_CW;
    this.menuCanvas.height = MENU_CH;
    this.menuCtx = this.menuCanvas.getContext('2d');
    this.menuTexture = this._canvasTexture(this.menuCanvas);
    this.menuMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(HUD_MENU_W, HUD_MENU_H),
      new THREE.MeshBasicMaterial({
        map: this.menuTexture,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
        fog: false,
      }),
    );
    this.menuMesh.renderOrder = 51;
    this.menuMesh.frustumCulled = false;
    this.menuGroup.add(this.menuMesh);

    const menuRects = [];
    for (let i = 0; i < SCREENS.length; i++) {
      const y = ROW_Y0 + i * ROW_H + 7;
      menuRects.push({ id: `m-power-${i}`, index: i, x: 512, y, w: 104, h: 34, label: `Screen ${i + 1} power` });
      menuRects.push({ id: `m-clear-${i}`, index: i, x: 624, y, w: 96, h: 34, label: `Clear screen ${i + 1}` });
      if (this.pickAllowed) {
        menuRects.push({ id: `m-choose-${i}`, index: i, x: 728, y, w: 122, h: 34, label: `Choose file for screen ${i + 1}` });
      }
    }
    menuRects.push(...MENU_COL_BUTTONS);
    this.hudMenuHits = menuRects.map((rect) => this._makeHitPlane(hitMat, HUD_MENU_W, HUD_MENU_H, rect, MENU_CW, MENU_CH));
    for (const mesh of this.hudMenuHits) this.menuGroup.add(mesh);

    this._activeHits = this.hudBarHits;
    this._drawHud();
  }

  _drawHud() {
    this._hudDirty = false;
    this._drawHudBar();
    if (this.menuOpen) this._drawHudMenu();
  }

  _drawHudBar() {
    const ctx = this.barCtx;
    if (!ctx) return;
    ctx.clearRect(0, 0, BAR_CW, BAR_CH);
    const hover = this.hoverId;
    for (const r of BAR_BUTTONS) {
      const hot = hover === r.id;
      const cooling = r.id === 'vape' && this.vapeCooldown > 0;
      const cx = r.x + r.w / 2;
      const cy = r.y + r.h / 2;

      rr(ctx, r.x + 3, r.y + 3, r.w - 6, r.h - 6, 34);
      ctx.fillStyle = hot ? 'rgba(255, 122, 198, 0.4)' : 'rgba(22, 14, 26, 0.78)';
      ctx.fill();
      ctx.lineWidth = hot ? 4 : 2;
      ctx.strokeStyle = hot ? '#ffd0ef' : 'rgba(255, 170, 220, 0.36)';
      ctx.stroke();

      ctx.save();
      ctx.translate(cx, cy - 14);
      ctx.strokeStyle = cooling ? 'rgba(255, 220, 238, 0.4)' : '#ffe9f6';
      ctx.fillStyle = ctx.strokeStyle;
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (r.id === 'menu') {
        for (let k = -1; k <= 1; k++) {
          ctx.beginPath();
          ctx.moveTo(-22, k * 13);
          ctx.lineTo(22, k * 13);
          ctx.stroke();
        }
      } else if (r.id === 'zoom-in' || r.id === 'zoom-out') {
        ctx.beginPath();
        ctx.arc(-5, -5, 18, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(9, 9);
        ctx.lineTo(25, 25);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-16, -5);
        ctx.lineTo(6, -5);
        ctx.stroke();
        if (r.id === 'zoom-in') {
          ctx.beginPath();
          ctx.moveTo(-5, -16);
          ctx.lineTo(-5, 6);
          ctx.stroke();
        }
      } else if (r.id === 'vape') {
        rr(ctx, -9, -8, 18, 34, 7);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, -8);
        ctx.lineTo(0, -18);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, -18);
        ctx.quadraticCurveTo(15, -24, 10, -38);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, 13, 4.8, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      ctx.font = `700 23px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = cooling ? 'rgba(255, 230, 244, 0.42)' : '#ffe9f6';
      const label =
        r.id === 'menu' ? 'MENU' : r.id === 'zoom-in' ? 'ZOOM +' : r.id === 'zoom-out' ? 'ZOOM −' : cooling ? 'VAPE…' : 'VAPE';
      ctx.fillText(label, cx, r.y + r.h - 30);
    }

    // Status readout on the right (not interactive).
    const vol = clamp(Number(this.settings.state.media.volume) || 0, 0, 1);
    rr(ctx, 803, 20, 183, 120, 18);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255, 170, 220, 0.22)';
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 22px ${FONT}`;
    ctx.fillStyle = '#ffb2dd';
    ctx.fillText(`VOL ${Math.round(vol * 100)}%`, 894, 48);
    ctx.font = `600 16px ${FONT}`;
    ctx.fillStyle = this.vapeCooldown > 0 ? 'rgba(255, 190, 150, 0.85)' : 'rgba(190, 240, 215, 0.85)';
    ctx.fillText(this.vapeCooldown > 0 ? 'VAPE COOLING' : 'VAPE READY', 894, 82);
    ctx.font = `600 12px ${FONT}`;
    ctx.fillStyle = 'rgba(230, 196, 218, 0.55)';
    ctx.fillText('LOOK · HOLD TO PRESS', 894, 112);
    this.barTexture.needsUpdate = true;
  }

  _drawHudBtn(ctx, hot, x, y, w, h, text, on = false, disabled = false) {
    rr(ctx, x, y, w, h, Math.min(14, h / 2));
    if (on) ctx.fillStyle = disabled ? 'rgba(255, 122, 198, 0.26)' : hot ? 'rgba(255, 158, 218, 0.95)' : 'rgba(255, 110, 190, 0.82)';
    else ctx.fillStyle = hot ? 'rgba(255, 122, 198, 0.34)' : 'rgba(255, 255, 255, 0.07)';
    ctx.fill();
    ctx.lineWidth = hot ? 3.5 : 2;
    ctx.strokeStyle = disabled
      ? 'rgba(255, 190, 230, 0.12)'
      : hot
        ? '#ffe2f4'
        : on
          ? 'rgba(255, 215, 238, 0.7)'
          : 'rgba(255, 190, 230, 0.28)';
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${Math.min(20, Math.round(h * 0.5))}px ${FONT}`;
    ctx.fillStyle = disabled ? 'rgba(220, 190, 210, 0.38)' : on ? '#2a0f1e' : '#fbe9f4';
    ctx.fillText(text, x + w / 2, y + h / 2 + 1);
  }

  _drawHudMenu() {
    const ctx = this.menuCtx;
    if (!ctx) return;
    ctx.clearRect(0, 0, MENU_CW, MENU_CH);
    const hover = this.hoverId;
    const s = this.settings.state;
    const mediaScreens = this.mediaState?.screens || [];

    rr(ctx, 2, 2, MENU_CW - 4, MENU_CH - 4, 36);
    ctx.fillStyle = 'rgba(20, 13, 25, 0.9)';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(255, 170, 220, 0.4)';
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `700 30px ${FONT}`;
    ctx.fillStyle = '#ffe9f6';
    ctx.fillText('MENU', 32, 40);
    ctx.font = `500 18px ${FONT}`;
    ctx.fillStyle = 'rgba(230, 196, 218, 0.72)';
    ctx.fillText('Look at a control and hold for about 1 second to press it', 132, 42);

    // Monitor slots.
    for (let i = 0; i < SCREENS.length; i++) {
      const y = ROW_Y0 + i * ROW_H;
      const item = mediaScreens[i];
      const has = Boolean(item && item.id);
      const power = item ? item.power !== false : true;
      const rowHover = hover === `m-power-${i}` || hover === `m-clear-${i}` || hover === `m-choose-${i}`;

      rr(ctx, ROW_X, y + 2, ROW_W, ROW_H - 4, 14);
      ctx.fillStyle = rowHover ? 'rgba(255, 122, 198, 0.15)' : 'rgba(255, 255, 255, 0.035)';
      ctx.fill();

      rr(ctx, ROW_X + 10, y + 9, 42, 30, 10);
      ctx.fillStyle = 'rgba(255, 122, 198, 0.22)';
      ctx.fill();
      ctx.font = `700 20px ${FONT}`;
      ctx.fillStyle = '#ffc4e6';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(i + 1), ROW_X + 31, y + 25);

      ctx.textAlign = 'left';
      ctx.font = `600 12px ${FONT}`;
      ctx.fillStyle = 'rgba(255, 159, 214, 0.85)';
      ctx.fillText(SCREENS[i].name.toUpperCase(), 88, y + 15);
      ctx.font = has ? `600 20px ${FONT}` : `italic 500 19px ${FONT}`;
      ctx.fillStyle = has ? '#fbe9f4' : 'rgba(200, 170, 190, 0.6)';
      ctx.fillText(fitText(ctx, has ? item.name : 'Empty — placeholder', 408), 88, y + 33);

      this._drawHudBtn(ctx, hover === `m-power-${i}`, 512, y + 7, 104, 34, power ? 'ON' : 'OFF', power);
      this._drawHudBtn(ctx, hover === `m-clear-${i}`, 624, y + 7, 96, 34, 'CLEAR', false, !has);
      if (this.pickAllowed) this._drawHudBtn(ctx, hover === `m-choose-${i}`, 728, y + 7, 122, 34, 'CHOOSE', false);
    }

    // Gesture + privacy hints under the slots.
    rr(ctx, ROW_X, 536, ROW_W, 152, 18);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.03)';
    ctx.fill();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `700 16px ${FONT}`;
    ctx.fillStyle = 'rgba(255, 170, 220, 0.9)';
    ctx.fillText('HEAD GESTURES', ROW_X + 18, 562);
    ctx.font = `500 18px ${FONT}`;
    ctx.fillStyle = 'rgba(235, 208, 226, 0.85)';
    ctx.fillText('Turn about 110° right and hold 0.5 s to open this menu; turn back to close.', ROW_X + 18, 596);
    ctx.fillText('Turn about 100° left and hold 0.5 s to take one vape pull.', ROW_X + 18, 626);
    ctx.font = `500 16px ${FONT}`;
    ctx.fillStyle = 'rgba(235, 208, 226, 0.55)';
    ctx.fillText(
      this.pickAllowed
        ? 'Files stay on this device. CHOOSE opens the system file dialog.'
        : 'File picking happens outside VR on this device; power and clear work here.',
      ROW_X + 18,
      660,
    );

    // Right column: sound, volume, recenter, motion, VR off.
    const vol = clamp(Number(s.media.volume) || 0, 0, 1);
    const soundOn = Boolean(s.media.soundOn && !s.media.muted);
    this._drawHudBtn(ctx, hover === 'sound-toggle', COL_X, 78, COL_W, 44, soundOn ? 'SOUND ON' : 'SOUND OFF', soundOn);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `600 16px ${FONT}`;
    ctx.fillStyle = 'rgba(230, 196, 218, 0.7)';
    ctx.fillText('MASTER VOLUME', COL_X + 2, 148);

    this._drawHudBtn(ctx, hover === 'vol-minus', COL_X, 162, 44, 60, '−', false);
    this._drawHudBtn(ctx, hover === 'vol-plus', 1056, 162, 40, 60, '+', false);
    rr(ctx, 928, 162, 120, 60, 14);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.045)';
    ctx.fill();
    rr(ctx, 942, 188, 92, 8, 4);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.fill();
    if (vol > 0.001) {
      rr(ctx, 942, 188, Math.max(8, 92 * vol), 8, 4);
      ctx.fillStyle = '#ff8fd0';
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(942 + 92 * vol, 192, 11, 0, Math.PI * 2);
    ctx.fillStyle = hover === 'vol-slider' ? '#ffffff' : '#ffe9f6';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#f06cb2';
    ctx.stroke();

    ctx.font = `700 22px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffb2dd';
    ctx.fillText(`${Math.round(vol * 100)}%`, 996, 246);

    this._drawHudBtn(ctx, hover === 'recenter', COL_X, 272, COL_W, 42, 'RECENTER', false);
    const motionLabel =
      this.motionPermission === 'unsupported'
        ? 'NO MOTION SENSOR'
        : this.motionPermission === 'granted'
          ? 'MOTION ON'
          : this.motionPermission === 'denied'
            ? 'RETRY MOTION'
            : 'ENABLE MOTION';
    const motionDisabled = this.motionPermission === 'unsupported' || this.motionPermission === 'granted';
    this._drawHudBtn(ctx, hover === 'motion', COL_X, 322, COL_W, 42, motionLabel, this.motionPermission === 'granted', motionDisabled);
    this._drawHudBtn(ctx, hover === 'vr-exit', COL_X, 372, COL_W, 50, 'VR OFF', true, false);

    ctx.textAlign = 'left';
    ctx.font = `600 17px ${FONT}`;
    ctx.fillStyle = this.vapeCooldown > 0 ? 'rgba(255, 190, 150, 0.85)' : 'rgba(190, 240, 215, 0.85)';
    ctx.fillText(this.vapeCooldown > 0 ? 'Vape cooling down…' : 'Vape ready', COL_X + 2, 456);
    ctx.font = `500 15px ${FONT}`;
    ctx.fillStyle = 'rgba(200, 170, 190, 0.62)';
    ctx.fillText(`IPD ${Math.round(s.vr.ipd)} mm`, COL_X + 2, 486);
    ctx.fillText(`Head smoothing ${Math.round(clamp(s.vr.smoothing, 0, 1) * 100)}%`, COL_X + 2, 510);

    this.menuTexture.needsUpdate = true;
  }

  _hudLabelFor(data) {
    for (const r of BAR_BUTTONS) if (r.id === data.id) return r.label;
    for (const r of MENU_COL_BUTTONS) if (r.id === data.id) return r.label;
    const m = /^m-(power|clear|choose)-(\d+)$/.exec(data.id);
    if (m) return `${m[1]} · ${SCREENS[Number(m[2])]?.name || ''}`.trim();
    return '';
  }

  // -------------------------------------------------------- HUD hit-testing

  hudHitTest(camera) {
    if (!this.active || this.xr.session || !camera || !this.hudRoot.visible) return null;
    const list = this._activeHits;
    if (!list.length) return null;
    this._raycaster.setFromCamera(CENTRE_NDC, camera);
    const hits = this._raycaster.intersectObjects(list, false);
    if (!hits.length) return null;
    const first = hits[0];
    const data = first.object.userData.hud;
    if (!data) return null;
    return {
      id: data.id,
      kind: data.kind,
      index: data.index,
      uv: first.uv ? clamp(first.uv.x, 0, 1) : 0,
      label: this._hudLabelFor(data),
    };
  }

  _setMenuOpen(open, { fromGesture = false } = {}) {
    if (this.menuOpen === open) return;
    this.menuOpen = open;
    this.menuGroup.visible = open;
    this._activeHits = open ? this.hudBarHits.concat(this.hudMenuHits) : this.hudBarHits;
    if (open) {
      this.gesture.menuFromGesture = fromGesture;
      this.gesture.menuArmed = !fromGesture;
    } else {
      this.gesture.menuFromGesture = false;
      this.gesture.menuArmed = this.gesture.yaw > -GESTURE_REARM;
    }
    this.gesture.menuHold = 0;
    this.hoverId = null;
    this._hudDirty = true;
  }

  // ---------------------------------------------------------- HUD activation

  hudActivate(hit) {
    if (!hit || !this.active || this.xr.session) return;
    const id = hit.id;
    if (id !== 'vol-slider') this.audio?.playClick?.(0.3);

    switch (id) {
      case 'menu':
        this._setMenuOpen(!this.menuOpen, { fromGesture: false });
        break;
      case 'zoom-in':
        this.zoomStep(1);
        break;
      case 'zoom-out':
        this.zoomStep(-1);
        break;
      case 'vape':
        if (this.vapeCooldown <= 0) this.bus.emit('vape:pull');
        break;
      case 'sound-toggle':
        this.settings.set('media.soundOn', !this.settings.state.media.soundOn);
        break;
      case 'vol-minus':
        this.adjustVolume(-VOLUME_STEP);
        break;
      case 'vol-plus':
        this.adjustVolume(VOLUME_STEP);
        break;
      case 'vol-slider':
        this.hudSetVolume(hit.uv);
        break;
      case 'recenter':
        this.recenter();
        break;
      case 'motion':
        this.requestMotionPermission();
        break;
      case 'vr-exit':
        this.exitSBS();
        return;
      default:
        break;
    }

    if (id.startsWith('m-') && this.media) {
      const [, action, idxRaw] = id.split('-');
      const idx = Number(idxRaw);
      if (!Number.isInteger(idx)) return;
      if (action === 'power') this.media.toggleScreenPower(idx);
      else if (action === 'clear') this.media.clearScreen(idx);
      else if (action === 'choose' && this.pickAllowed) {
        this._notify('Pick a file in the dialog, then look down again.', 3600);
        this.media.openPicker({ kind: 'screen', index: idx });
      }
    }
    this._hudDirty = true;
  }

  zoomStep(direction) {
    const factor = direction > 0 ? ZOOM_IN_FACTOR : 1 / ZOOM_IN_FACTOR;
    this.zoomFov = clamp(this.zoomFov * factor, MIN_EYE_FOV, MAX_EYE_FOV);
  }

  adjustVolume(step) {
    const current = Number(this.settings.state.media.volume) || 0;
    const next = clamp(Math.round((current + step) * 100) / 100, 0, 1);
    if (Math.abs(next - current) > 0.0005) this.settings.set('media.volume', next);
  }

  hudSetVolume(value) {
    const next = Math.round(clamp(Number(value) || 0, 0, 1) * 100) / 100;
    const current = Number(this.settings.state.media.volume) || 0;
    if (Math.abs(next - current) > 0.004) this.settings.set('media.volume', next);
  }

  // ------------------------------------------------------------------ setup

  init() {
    const byId = (id) => document.getElementById(id);
    this._dom = {
      overlay: byId('vr-overlay'),
      gestureGlow: byId('vr-gesture-glow'),
      message: byId('vr-message'),
    };
    this._lastGlow = -1;

    this._bindGlobalListeners();
    this._syncDom();
    this._checkXRSupport();
    return this;
  }

  _bindGlobalListeners() {
    window.addEventListener('deviceorientation', (event) => this._onDeviceOrientation(event));
    const canvas = this.renderer.domElement;
    canvas.addEventListener('pointerdown', (event) => this._onLookDown(event));
    canvas.addEventListener('pointermove', (event) => this._onLookMove(event));
    canvas.addEventListener('pointerup', (event) => this._onLookUp(event));
    canvas.addEventListener('pointercancel', (event) => this._onLookUp(event));

    document.addEventListener('fullscreenchange', () => {
      if (!this._requestedFullscreen) return;
      if (document.fullscreenElement) return;
      this._requestedFullscreen = false;
      if (this.active && !this.xr.session) this.exitSBS({ skipFullscreen: true });
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        if (this.active && !this.xr.session) this._requestWakeLock();
      } else {
        this._releaseWakeLock();
      }
    });

    this.bus.on('settings:changed', ({ path }) => {
      if (!path || path === '*' || path.startsWith('screens.') || path.startsWith('media.') || path.startsWith('vr.')) {
        this._hudDirty = true;
      }
    });

    this.bus.on('media:changed', (payload) => {
      this.mediaState = payload;
      this._hudDirty = true;
    });

    this.bus.on('vape:triggered', ({ cooldown } = {}) => {
      this.vapeCooldown = Math.max(this.vapeCooldown, Number(cooldown) || 3);
      this._hudDirty = true;
    });

    this.bus.on('vr:changed', () => this._syncDom());
  }

  async _checkXRSupport() {
    try {
      if (navigator.xr && typeof navigator.xr.isSessionSupported === 'function') {
        this.xrSupported = Boolean(await navigator.xr.isSessionSupported('immersive-vr'));
      }
    } catch {
      this.xrSupported = false;
    }
    this.bus.emit('vr:xrSupport', { supported: this.xrSupported });
  }

  // ----------------------------------------------------------------- motion

  requestMotionPermission() {
    if (this.motionPermission === 'unsupported') {
      this._notify('Motion sensors are not available on this device. Drag to look around instead.');
      return Promise.resolve(false);
    }
    if (this.motionPermission === 'granted') {
      if (this.active) this._notify('Motion tracking is on — move your phone to look around.');
      this._syncDom();
      return Promise.resolve(true);
    }
    if (typeof window.DeviceOrientationEvent.requestPermission !== 'function') {
      this.motionPermission = 'granted';
      this._hudDirty = true;
      this._syncDom();
      return Promise.resolve(true);
    }
    // Must be called directly from a user tap on iOS.
    let request;
    try {
      request = window.DeviceOrientationEvent.requestPermission();
    } catch (error) {
      console.warn('[VRMode] motion permission request failed', error);
      this.motionPermission = 'denied';
      this._hudDirty = true;
      this._syncDom();
      this._notify('Motion needs a direct tap on “Enable motion”. You can drag to look around instead.', 5600);
      return Promise.resolve(false);
    }
    return Promise.resolve(request)
      .then((result) => {
        if (result === 'granted') {
          this.motionPermission = 'granted';
          this._hudDirty = true;
          this._syncDom();
          this._notify('Motion tracking is on — move your phone to look around.');
          return true;
        }
        this.motionPermission = 'denied';
        this._hudDirty = true;
        this._syncDom();
        this._notify('Motion access was not granted. You can still drag to look around.', 5200);
        return false;
      })
      .catch((error) => {
        console.warn('[VRMode] motion permission request failed', error);
        this.motionPermission = 'denied';
        this._hudDirty = true;
        this._syncDom();
        this._notify('Motion needs a direct tap on “Enable motion”. You can drag to look around instead.', 5600);
        return false;
      });
  }

  _onDeviceOrientation(event) {
    if (!this.active || this.xr.session) return;
    if (event.alpha == null && event.beta == null && event.gamma == null) return;
    const angle =
      typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.angle === 'number'
        ? screen.orientation.angle
        : window.orientation || 0;
    this._orientation = {
      alpha: degToRad(event.alpha || 0),
      beta: degToRad(event.beta || 0),
      gamma: degToRad(event.gamma || 0),
      orient: degToRad(angle),
    };
    if (!this.gyroSession) {
      this.gyroSession = true;
      this._clearLookPointer();
      this._hideMessage();
    }
  }

  _rawFromOrientation(o, out) {
    out.setFromEuler(this._euler.set(o.beta, o.alpha, -o.gamma, 'YXZ'));
    out.multiply(Q1);
    out.multiply(this._qTmp.setFromAxisAngle(ZEE, -o.orient));
    return out;
  }

  _setRecenterFrom(rawQuat) {
    this._vTmp.copy(FORWARD).applyQuaternion(rawQuat);
    const len = Math.hypot(this._vTmp.x, this._vTmp.z);
    if (len < 1e-4) {
      this.recenterOffset.identity();
    } else {
      const phi = Math.atan2(this._vTmp.x / len, -this._vTmp.z / len);
      this.recenterOffset.setFromAxisAngle(UP, phi);
    }
    this._resetGestureTracking();
  }

  recenter() {
    if (!this.active || this.xr.session) return;
    if (this.gyroSession && this._smoothedRaw) {
      this._setRecenterFrom(this._smoothedRaw);
      this.headQuaternion.copy(this.recenterOffset).multiply(this._smoothedRaw);
      this._notify('View recentered.', 1600);
    } else {
      this.desktopYaw = 0;
      this.desktopPitch = 0;
      this.headQuaternion.identity();
      this._resetGestureTracking();
      this._notify('View recentered.', 1600);
    }
    this.hudYaw = 0;
  }

  // ------------------------------------------------------- enter/exit SBS

  async toggleSBS() {
    if (this.xr.session) return;
    if (this.active) this.exitSBS();
    else await this.enterSBS({ source: 'ui' });
  }

  async enterSBS() {
    if (this.active || this.xr.session || this._entering) return;
    this._entering = true;
    try {
      if (
        typeof window.DeviceOrientationEvent !== 'undefined' &&
        typeof window.DeviceOrientationEvent.requestPermission === 'function' &&
        this.motionPermission !== 'granted'
      ) {
        // Called synchronously inside the Enter VR tap so iOS accepts the request.
        await this.requestMotionPermission();
      }
      if (this.active || this.xr.session) return;
      this._activateSBS();
    } finally {
      this._entering = false;
    }
  }

  _activateSBS() {
    this.active = true;
    this.gyroSession = false;
    this._orientation = null;
    this._smoothedRaw = null;
    this.recenterOffset.identity();
    this.headQuaternion.identity();
    this.desktopYaw = 0;
    this.desktopPitch = 0;
    this._clearLookPointer();
    this.zoomFov = EYE_FOV;
    this.hudYaw = 0;
    this.vapeCooldown = 0;
    this.hoverId = null;
    this.gaze = { ...EMPTY_GAZE };
    this._resetGestureTracking();
    this._setMenuOpen(false);
    this.menuGroup.visible = false;
    this.hudRoot.visible = true;
    for (const mesh of this.gazeMeshes) mesh.visible = true;
    this._syncGazeUniforms(EMPTY_GAZE);

    document.body.classList.add('vr-mode');
    document.body.classList.remove('xr-mode');
    this.cameraRig.setEnabled(false);
    this._syncDom();
    this._ensureTargets();
    this._hudDirty = true;

    this.bus.emit('vr:changed', { active: true, mode: 'sbs' });
    this._requestWakeLock();
    this._tryFullscreen();

    if (this._pendingMessage) {
      const pending = this._pendingMessage;
      this._pendingMessage = null;
      this._setVrMessage(pending.message, pending.duration);
    } else if (!window.isSecureContext) {
      this._setVrMessage('Motion sensors need HTTPS. Drag to look around instead.', 5200);
    } else {
      this._setVrMessage('Look at the HUD and hold to press. Turn right ~110° to open the menu.', 5200);
    }
    clearTimeout(this._hintTimer);
    this._hintTimer = setTimeout(() => {
      this._hintTimer = null;
      if (!this.active || this.gyroSession) return;
      if (this._pendingMessage) return;
      if (this.motionPermission === 'denied') return;
      this._setVrMessage('Drag to look around. Open the VR menu and pick “Enable motion” for head tracking.', 4800);
    }, 900);
  }

  exitSBS({ skipFullscreen = false } = {}) {
    if (!this.active || this.xr.session) return;
    this.active = false;
    clearTimeout(this._hintTimer);
    this._hintTimer = null;
    this._clearLookPointer();
    this.gyroSession = false;
    this._orientation = null;
    this._smoothedRaw = null;
    this.headQuaternion.identity();
    this.desktopYaw = 0;
    this.desktopPitch = 0;
    this._releaseWakeLock();
    try {
      screen.orientation?.unlock?.();
    } catch {
      /* orientation lock not supported here */
    }
    const wasFullscreen = this._requestedFullscreen;
    this._requestedFullscreen = false;
    if (!skipFullscreen && wasFullscreen && document.fullscreenElement) {
      try {
        document.exitFullscreen?.().catch?.(() => {});
      } catch {
        /* ignore */
      }
    }
    this._setMenuOpen(false);
    this.menuGroup.visible = false;
    this.hudRoot.visible = false;
    for (const mesh of this.gazeMeshes) mesh.visible = false;
    this.hoverId = null;
    this.gaze = { ...EMPTY_GAZE };
    this._syncGazeUniforms(EMPTY_GAZE);
    this.vapeCooldown = 0;
    this._setGestureGlow(0);

    document.body.classList.remove('vr-mode', 'xr-mode');
    this.cameraRig.setEnabled(true);
    this.cameraRig.update(0.016);
    this._resetRendererState();
    this._resetClearColor();
    this._hideMessage();
    this.bus.emit('vr:changed', { active: false, mode: 'none' });
  }

  _resetRendererState() {
    const renderer = this.renderer;
    renderer.setRenderTarget(null);
    renderer.setScissorTest(false);
    const size = renderer.getSize(this._cssSize);
    renderer.setViewport(0, 0, Math.max(1, size.x), Math.max(1, size.y));
  }

  _resetClearColor() {
    this.renderer.setClearColor(0x0d0910, 1);
  }

  async _tryFullscreen() {
    try {
      if (!document.fullscreenElement && !document.documentElement.requestFullscreen) return;
    } catch {
      return;
    }
    try {
      if (!document.fullscreenElement) {
        try {
          await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
        } catch {
          await document.documentElement.requestFullscreen();
        }
        if (!this.active) {
          if (document.fullscreenElement) document.exitFullscreen?.().catch?.(() => {});
          return;
        }
        this._requestedFullscreen = Boolean(document.fullscreenElement);
      }
    } catch {
      this._requestedFullscreen = false;
    }
    try {
      const p = screen.orientation?.lock?.('landscape');
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {
      /* orientation lock needs fullscreen and is optional */
    }
  }

  // --------------------------------------------------------------- wake lock

  async _requestWakeLock() {
    if (!this.active || this.wakeLock || !('wakeLock' in navigator)) return;
    try {
      const sentinel = await navigator.wakeLock.request('screen');
      if (!this.active) {
        sentinel.release?.().catch?.(() => {});
        return;
      }
      this.wakeLock = sentinel;
      sentinel.addEventListener?.('release', () => {
        if (this.wakeLock === sentinel) this.wakeLock = null;
      });
    } catch {
      this.wakeLock = null;
    }
  }

  _releaseWakeLock() {
    const sentinel = this.wakeLock;
    this.wakeLock = null;
    try {
      sentinel?.release?.().catch?.(() => {});
    } catch {
      /* ignore */
    }
  }

  // ------------------------------------------------------------- input look

  _onLookDown(event) {
    if (!this.active || this.xr.session || this.gyroSession) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    this._lookPointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
    try {
      this.renderer.domElement.setPointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
    event.preventDefault();
  }

  _onLookMove(event) {
    const p = this._lookPointer;
    if (!p || p.id !== event.pointerId) return;
    const dx = event.clientX - p.x;
    const dy = event.clientY - p.y;
    p.x = event.clientX;
    p.y = event.clientY;
    if (!this.active || this.xr.session || this.gyroSession) return;
    this.desktopYaw -= dx * 0.0036;
    this.desktopPitch = clamp(this.desktopPitch - dy * 0.0036, -1.1, 1.1);
    if (event.cancelable) event.preventDefault();
  }

  _onLookUp(event) {
    if (this._lookPointer && this._lookPointer.id === event.pointerId) this._clearLookPointer();
  }

  _clearLookPointer() {
    if (!this._lookPointer) return;
    const id = this._lookPointer.id;
    this._lookPointer = null;
    try {
      this.renderer.domElement.releasePointerCapture(id);
    } catch {
      /* ignore */
    }
  }

  // -------------------------------------------------------------- WebXR

  async enterXR() {
    if (this.xr.session || this._enteringXR) return;
    if (!navigator.xr) {
      this.bus.emit('ui:toast', { message: 'WebXR is not available in this browser.', type: 'info' });
      return;
    }
    this._enteringXR = true;
    try {
      if (this.active) this.exitSBS();
      let session = null;
      try {
        session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor'] });
      } catch {
        session = await navigator.xr.requestSession('immersive-vr');
      }
      const features = session.enabledFeatures;
      const hasFloor = features ? Array.from(features).includes('local-floor') : true;
      this.renderer.xr.setReferenceSpaceType(hasFloor ? 'local-floor' : 'local');

      const anchor = new THREE.Group();
      anchor.name = 'xr-anchor';
      anchor.position.set(CAMERA_BASE.x, hasFloor ? 0 : CAMERA_BASE.y, CAMERA_BASE.z);
      this.scene.add(anchor);
      anchor.add(this.camera);
      this.camera.position.set(0, 0, 0);
      this.camera.quaternion.identity();
      this.xrAnchor = anchor;
      this.xr.session = session;
      this.active = true;
      this.cameraRig.setEnabled(false);
      this._setMenuOpen(false);
      this.menuGroup.visible = false;
      this.hudRoot.visible = false;
      for (const mesh of this.gazeMeshes) mesh.visible = false;
      this.gaze = { ...EMPTY_GAZE };
      this._syncGazeUniforms(EMPTY_GAZE);
      document.body.classList.add('vr-mode', 'xr-mode');
      this._syncDom();

      session.addEventListener('end', () => this._onXRSessionEnd(session));
      this.bus.emit('vr:changed', { active: true, mode: 'xr' });

      try {
        await this.renderer.xr.setSession(session);
      } catch (error) {
        console.warn('[VRMode] WebXR session failed to start', error);
        this._onXRSessionEnd(session);
        try {
          await session.end();
        } catch {
          /* already ended */
        }
        this.bus.emit('ui:toast', { message: 'Could not start the WebXR session.', type: 'error' });
      }
    } catch (error) {
      console.warn('[VRMode] WebXR unavailable', error);
      this.bus.emit('ui:toast', {
        message: 'WebXR could not start. Use “Enter VR” for Cardboard split-screen instead.',
        type: 'info',
        duration: 5000,
      });
    } finally {
      this._enteringXR = false;
    }
  }

  _onXRSessionEnd(session) {
    if (this.xr.session !== session) return;
    this.xr.session = null;
    this.active = false;
    document.body.classList.remove('vr-mode', 'xr-mode');
    if (this.xrAnchor) {
      this.xrAnchor.remove(this.camera);
      this.scene.remove(this.xrAnchor);
      this.xrAnchor = null;
    }
    if (this.camera.parent !== this.scene) this.scene.add(this.camera);
    this.camera.position.set(CAMERA_BASE.x, CAMERA_BASE.y, CAMERA_BASE.z);
    this.camera.rotation.set(0, 0, 0);
    this.camera.fov = 62;
    this.camera.updateProjectionMatrix();
    this.cameraRig.setEnabled(true);
    this.cameraRig.update(0.016);
    this.gaze = { ...EMPTY_GAZE };
    this.bus.emit('vr:changed', { active: false, mode: 'none' });
  }

  // ------------------------------------------------------------ frame loop

  get usingXR() {
    return Boolean(this.xr.session);
  }

  getRayCamera() {
    if (this.xr.session) return this.camera;
    if (this.active) return this.rayCamera;
    return this.cameraRig.camera;
  }

  getViewCamera() {
    if (this.xr.session) return this.camera;
    if (this.active) return this.eyeCameras[0];
    return this.cameraRig.camera;
  }

  _ensureTargets() {
    const renderer = this.renderer;
    renderer.getDrawingBufferSize(this._bufferSize);
    const bw = Math.max(2, Math.floor(this._bufferSize.x));
    const bh = Math.max(2, Math.floor(this._bufferSize.y));
    const halfW = Math.max(1, Math.floor(bw / 2));
    const low = Boolean(this.settings.state.accessibility.lowQuality);
    const cap = low ? TARGET_CAP_LOW : TARGET_CAP_NORMAL;
    const scale = Math.min(1, cap / halfW, cap / bh);
    const w = Math.max(1, Math.round(halfW * scale));
    const h = Math.max(1, Math.round(bh * scale));
    const aspect = halfW / bh;
    for (const cam of this.eyeCameras) {
      if (Math.abs(cam.aspect - aspect) > 1e-4) {
        cam.aspect = aspect;
        cam.updateProjectionMatrix();
      }
    }
    if (Math.abs(this.rayCamera.aspect - aspect) > 1e-4) {
      this.rayCamera.aspect = aspect;
      this.rayCamera.updateProjectionMatrix();
    }
    if (this.targets[0] && this._targetSize.w === w && this._targetSize.h === h) return;
    this._targetSize = { w, h };
    for (let i = 0; i < 2; i++) {
      this.targets[i]?.dispose();
      const rt = new THREE.WebGLRenderTarget(w, h, {
        type: THREE.HalfFloatType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: true,
        stencilBuffer: false,
      });
      rt.texture.generateMipmaps = false;
      this.targets[i] = rt;
    }
  }

  _applyEyeFov() {
    const fov = this.zoomFov;
    for (const cam of this.eyeCameras) {
      if (Math.abs(cam.fov - fov) > 0.01) {
        cam.fov = fov;
        cam.updateProjectionMatrix();
      }
    }
    if (Math.abs(this.rayCamera.fov - fov) > 0.01) {
      this.rayCamera.fov = fov;
      this.rayCamera.updateProjectionMatrix();
    }
  }

  _applyHeadToCameras() {
    const base = this.cameraRig.basePosition;
    const ipd = clamp(this.settings.state.vr.ipd, 55, 72) / 1000;
    const half = ipd / 2;
    this._right.set(1, 0, 0).applyQuaternion(this.headQuaternion);
    for (let i = 0; i < 2; i++) {
      const sign = i === 0 ? -1 : 1;
      const cam = this.eyeCameras[i];
      cam.position.set(
        base.x + this._right.x * half * sign,
        base.y + this._right.y * half * sign,
        base.z + this._right.z * half * sign,
      );
      cam.quaternion.copy(this.headQuaternion);
      cam.updateMatrixWorld(true);
    }
    this.rayCamera.position.copy(base);
    this.rayCamera.quaternion.copy(this.headQuaternion);
    this.rayCamera.updateMatrixWorld(true);
  }

  _yawOfQuat(q) {
    this._vTmp.copy(FORWARD).applyQuaternion(q);
    return Math.atan2(-this._vTmp.x, -this._vTmp.z);
  }

  _setGestureGlow(value) {
    const glowEl = this._dom.gestureGlow;
    if (!glowEl) return;
    const v = Math.round(clamp(value, 0, 1) * 100) / 100;
    if (v === this._lastGlow) return;
    this._lastGlow = v;
    glowEl.style.opacity = String(v);
  }

  // yaw grows to the left, shrinks to the right (camera yaw convention).
  _updateGestures(dt) {
    const g = this.gesture;
    g.lockout = Math.max(0, g.lockout - dt);
    g.flash = Math.max(0, g.flash - dt * 2.6);
    if (this.vapeCooldown > 0) {
      const before = this.vapeCooldown;
      this.vapeCooldown = Math.max(0, this.vapeCooldown - dt);
      if (before > 0 && this.vapeCooldown === 0) this._hudDirty = true;
    }

    // Accumulate yaw relative to the recentered forward, unwrapping across ±180°.
    const rawYaw = this.gyroSession && this._smoothedRaw ? this._yawOfQuat(this._smoothedRaw) : this.desktopYaw;
    if (g.lastRawYaw === null) g.lastRawYaw = rawYaw;
    let delta = rawYaw - g.lastRawYaw;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    g.lastRawYaw = rawYaw;
    g.yaw += delta;

    const yaw = g.yaw;
    const locked = g.lockout > 0;
    const rightTrigger = -(GESTURE_MENU_ANGLE - GESTURE_TOLERANCE);
    const leftTrigger = GESTURE_VAPE_ANGLE - GESTURE_TOLERANCE;
    let charge = 0;

    // Turn about 110° right and hold: open the VR menu.
    if (!this.menuOpen) {
      if (yaw <= rightTrigger && !locked && g.menuArmed) {
        g.menuHold += dt;
        charge = Math.max(charge, clamp(g.menuHold / GESTURE_MENU_HOLD, 0, 1));
        if (g.menuHold >= GESTURE_MENU_HOLD) {
          this._setMenuOpen(true, { fromGesture: true });
          g.menuHold = 0;
          g.flash = 1;
          this.audio?.playClick?.(0.35);
        }
      } else {
        g.menuHold = Math.max(0, g.menuHold - dt * 4);
      }
    } else {
      g.menuHold = 0;
      // Turning back to within ~60° of front closes a gesture-opened menu.
      if (g.menuFromGesture && yaw > -GESTURE_MENU_CLOSE) {
        this._setMenuOpen(false);
        g.flash = 1;
        this.audio?.playClick?.(0.35);
      }
    }
    if (!g.menuArmed && yaw > -GESTURE_REARM) g.menuArmed = true;

    // Turn about 100° left and hold: one vape pull.
    const vapeBlocked = this.menuOpen || this.vapeCooldown > 0 || locked;
    if (yaw >= leftTrigger && !vapeBlocked && g.vapeArmed) {
      g.vapeHold += dt;
      charge = Math.max(charge, clamp(g.vapeHold / GESTURE_VAPE_HOLD, 0, 1));
      if (g.vapeHold >= GESTURE_VAPE_HOLD) {
        g.vapeHold = 0;
        g.vapeArmed = false;
        this.bus.emit('vape:pull');
        g.flash = 1;
        this.audio?.playClick?.(0.35);
      }
    } else {
      g.vapeHold = Math.max(0, g.vapeHold - dt * 4);
    }
    if (!g.vapeArmed && yaw < GESTURE_VAPE_RESET) g.vapeArmed = true;

    g.glow = Math.max(charge, g.flash);
    this._setGestureGlow(g.glow);
  }

  _updateHud(dt) {
    const hud = this.hudRoot;
    if (!hud) return;
    hud.visible = true;

    const base = this.cameraRig.basePosition;
    const targetYaw = this._yawOfQuat(this.headQuaternion);
    let delta = targetYaw - this.hudYaw;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    this.hudYaw += delta * (1 - Math.exp(-dt * HUD_FOLLOW_RATE));

    const fx = -Math.sin(this.hudYaw);
    const fz = -Math.cos(this.hudYaw);
    const vHalf = degToRad(this.zoomFov) * 0.5;
    const dropAngle = Math.min(HUD_DROP_ANGLE, vHalf * HUD_DROP_FOV_FACTOR);
    const c = Math.cos(dropAngle);
    const s = Math.sin(dropAngle);
    hud.position.set(
      base.x + fx * HUD_DISTANCE * c,
      base.y - HUD_DISTANCE * s,
      base.z + fz * HUD_DISTANCE * c,
    );
    hud.rotation.set(0, this.hudYaw, 0);

    // Keep the HUD inside the narrower of portrait / zoomed views.
    const aspect = this.eyeCameras[0].aspect || 1;
    const availHalf = Math.tan(vHalf) * aspect * HUD_DISTANCE * 0.82;
    const fit = Math.min(1, availHalf / (HUD_MENU_W * 0.5));
    hud.scale.setScalar(fit);
    hud.updateMatrixWorld(true);
  }

  update(dt, elapsed) {
    this._elapsed = elapsed;
    if (this.xr.session) return;
    if (!this.active) {
      if (this.hudRoot?.visible) this.hudRoot.visible = false;
      return;
    }
    const step = clamp(dt, 0, 0.05);
    this._ensureTargets();

    if (this.gyroSession && this._orientation) {
      this._rawFromOrientation(this._orientation, this._rawQuat);
      if (!this._smoothedRaw) {
        this._smoothedRaw = this._rawQuat.clone();
        this._setRecenterFrom(this._smoothedRaw);
      }
      const smoothing = clamp(this.settings.state.vr.smoothing, 0, 1);
      const rate = lerp(45, 5.4, smoothing);
      const k = 1 - Math.exp(-step * rate);
      this._smoothedRaw.slerp(this._rawQuat, k);
      this.headQuaternion.copy(this.recenterOffset).multiply(this._smoothedRaw);
    } else {
      this.headQuaternion.setFromEuler(this._euler.set(this.desktopPitch, this.desktopYaw, 0, 'YXZ'));
    }

    this._applyHeadToCameras();
    this._applyEyeFov();
    this._updateGestures(step);
    this._updateHud(step);
    if (this._hudDirty) this._drawHud();
  }

  render(dt) {
    if (this.xr.session) {
      this.renderer.setRenderTarget(null);
      this.renderer.render(this.scene, this.camera);
      return true;
    }
    if (!this.active) return false;
    this._renderSBS();
    return true;
  }

  _renderSBS() {
    const renderer = this.renderer;
    this._ensureTargets();
    this._applyHeadToCameras();
    this._applyEyeFov();

    for (let i = 0; i < 2; i++) {
      const rt = this.targets[i];
      renderer.setRenderTarget(rt);
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, rt.width, rt.height);
      renderer.render(this.scene, this.eyeCameras[i]);
    }

    renderer.setRenderTarget(null);
    const size = renderer.getSize(this._cssSize);
    const cssW = Math.max(2, Math.floor(size.x || window.innerWidth));
    const cssH = Math.max(2, Math.floor(size.y || window.innerHeight));

    renderer.getClearColor(this._clearColor);
    const savedAlpha = renderer.getClearAlpha();
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, cssW, cssH);
    renderer.setClearColor(0x000000, 1);
    renderer.clear(true, true, true);
    renderer.setClearColor(this._clearColor, savedAlpha);

    const half = Math.floor(cssW / 2);
    const widths = [half, cssW - half];
    for (let i = 0; i < 2; i++) {
      const x = i === 0 ? 0 : half;
      renderer.setViewport(x, 0, widths[i], cssH);
      renderer.setScissor(x, 0, widths[i], cssH);
      renderer.setScissorTest(true);
      this.blitMaterial.uniforms.tDiffuse.value = this.targets[i].texture;
      renderer.render(this.blitScene, this.blitCamera);
    }
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, cssW, cssH);
  }

  // ------------------------------------------------------------ gaze / DOM

  _syncGazeUniforms(payload) {
    const next = payload || EMPTY_GAZE;
    const u = this.gazeMaterial.uniforms;
    u.uProgress.value = clamp(Number(next.progress) || 0, 0, 1);
    u.uActive.value = next.active ? 1 : 0;
  }

  setGaze(payload) {
    const next = payload || EMPTY_GAZE;
    this.gaze = { ...EMPTY_GAZE, ...next };
    this._syncGazeUniforms(this.gaze);
    const hoverId = next.hoverId ?? null;
    if (hoverId !== this.hoverId) {
      this.hoverId = hoverId;
      this._hudDirty = true;
    }
  }

  _notify(message, duration = 4200) {
    this.bus.emit('ui:toast', { message, type: 'info', duration });
    if (this.active) this._setVrMessage(message, duration);
    else this._pendingMessage = { message, duration };
  }

  _setVrMessage(message, duration = 4200) {
    const el = this._dom.message;
    clearTimeout(this._messageTimer);
    if (!el) return;
    el.textContent = message;
    el.classList.add('is-visible');
    this._pendingMessage = null;
    this._messageTimer = setTimeout(() => {
      el.classList.remove('is-visible');
    }, duration);
  }

  _hideMessage() {
    clearTimeout(this._messageTimer);
    this._dom.message?.classList.remove('is-visible');
  }

  _syncDom() {
    if (!this._dom) return;
    this._dom.overlay?.setAttribute('aria-hidden', String(!this.active));
    this._hudDirty = true;
  }

  dispose() {
    clearTimeout(this._hintTimer);
    clearTimeout(this._messageTimer);
    this._releaseWakeLock();
    for (const rt of this.targets) rt?.dispose();
    this.targets = [null, null];
    this.blitMaterial?.dispose();
    this.gazeMaterial?.dispose();
  }
}
