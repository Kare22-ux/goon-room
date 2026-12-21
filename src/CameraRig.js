import * as THREE from 'three';
import { CAMERA_BASE, CAMERA_BASE_FOV, CAMERA_DEFAULT_PITCH } from './constants.js';
import { clamp, lerp, degToRad, mulberry32 } from './utils/math.js';
import { isTextInput } from './utils/dom.js';

const MIN_FOV = 18;
const MAX_FOV = 90;
const BASE_FOV = CAMERA_BASE_FOV;
const MAX_PITCH = degToRad(70);
const DRAG_MOVE_LIMIT = 6;

// Natural movement constants.
const BREATH_PERIOD = 5.6; // seconds per full breath
const BREATH_INHALE = 0.42; // inhale share of the cycle (exhale is slightly longer)
const BREATH_Y = 0.0055; // camera vertical travel half-range (m)
const BREATH_PITCH = 0.0042; // total pitch change across the cycle (rad, ~0.24 deg)
const BODY_LIFT_SCALE = 1.25; // foreground body follows the breath a touch more visibly
const SETTLE_MIN = 8; // seconds between head re-settles
const SETTLE_MAX = 20;
const SETTLE_DURATION = 1.7;

/**
 * Fixed-position seated look-around rig.
 * Owns drag/touch look (full 360 yaw, ±70° pitch), arrows, wheel/pinch/icon zoom
 * with cursor-anchored steps, and the subtle breathing / sway head motion.
 */
export class CameraRig {
  constructor({ camera, domElement, bus, settings }) {
    this.camera = camera;
    this.domElement = domElement;
    this.bus = bus;
    this.settings = settings;
    this.enabled = true;
    this.vrActive = false;

    this.basePosition = new THREE.Vector3(CAMERA_BASE.x, CAMERA_BASE.y, CAMERA_BASE.z);
    this.position = this.basePosition.clone();

    this.yaw = 0;
    this.pitch = CAMERA_DEFAULT_PITCH;
    this.targetYaw = 0;
    this.targetPitch = CAMERA_DEFAULT_PITCH;
    this.fov = BASE_FOV;
    this.targetFov = BASE_FOV;
    this.baseFov = BASE_FOV;

    this.pinch = null;
    this.drag = null;
    this.pointers = new Map();

    // Breathing / sway state.
    this.breathTime = 0;
    this.motionMix = 0;
    this.deep = 0;
    this.bodyLift = 0;
    this.reducedMotion = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    this._settleCount = 0;
    this._settleRng = mulberry32(7741);
    this._nextSettle = SETTLE_MIN + this._settleRng() * (SETTLE_MAX - SETTLE_MIN);
    this._settleStart = -1;
    this._settleDir = 0;
    this._swayX = 0;

    if (window.matchMedia) {
      const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
      const onChange = (e) => {
        this.reducedMotion = e.matches;
      };
      if (mq.addEventListener) mq.addEventListener('change', onChange);
      else if (mq.addListener) mq.addListener(onChange);
    }

    bus.on('settings:changed', ({ path }) => {
      if (path === 'accessibility.naturalMovement' || path === 'accessibility.calmMode' || path === '*') {
        this.motionMix = Math.min(this.motionMix, this._motionAllowed() ? 1 : 0);
      }
    });
    bus.on('vr:changed', ({ active }) => {
      this.vrActive = Boolean(active);
    });

    this._bind();
    this.update(0.016);
  }

  _motionAllowed() {
    const a = this.settings.state.accessibility;
    return Boolean(a.naturalMovement) && !a.calmMode && !this.reducedMotion && !this.vrActive;
  }

  getViewAngles() {
    return { yaw: this.yaw, pitch: this.pitch, targetYaw: this.targetYaw, targetPitch: this.targetPitch };
  }

  /** Foreground body lift (m) synced to the current breath. */
  getBodyLift() {
    return this.bodyLift;
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    if (!this.enabled) {
      this.pointers.clear();
      this.drag = null;
      this.pinch = null;
    }
  }

  _inputBlocked() {
    const cl = document.body.classList;
    return cl.contains('gate-open') || cl.contains('panel-open') || cl.contains('modal-open') || cl.contains('vr-mode');
  }

  _ndcFromClient(clientX, clientY) {
    const rect = this.domElement.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
      y: -(((clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1),
    };
  }

  /**
   * Multiply the zoom by `factor` (<1 zooms in, >1 zooms out). When a screen-space
   * anchor is given the view shifts so the point under the cursor stays put.
   */
  zoomBy(factor, anchor = null) {
    if (!this.enabled) return;
    const prev = this.targetFov;
    const next = clamp(prev * factor, MIN_FOV, MAX_FOV);
    if (Math.abs(next - prev) < 0.001) return;
    if (anchor) {
      const aspect = this.camera.aspect || 1;
      const tanV = Math.tan(degToRad(prev / 2));
      const tanH = tanV * aspect;
      const k = 1 - next / prev;
      this.targetYaw -= anchor.x * tanH * k;
      this.targetPitch = clamp(this.targetPitch + anchor.y * tanV * k, -MAX_PITCH, MAX_PITCH);
    }
    this.targetFov = next;
  }

  /** Icon / keyboard zoom step. direction > 0 zooms in. */
  zoomStep(direction) {
    this.zoomBy(direction > 0 ? 0.82 : 1.0 / 0.82, null);
  }

  /** Briefly deepen the breathing rhythm (used after a vape pull). */
  deepBreath() {
    this.deep = Math.min(1.5, this.deep + 0.95);
  }

  _bind() {
    const el = this.domElement;

    el.addEventListener('pointerdown', (event) => {
      if (!this.enabled) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      if (this._inputBlocked()) return;
      event.preventDefault();
      try {
        el.setPointerCapture(event.pointerId);
      } catch {
        /* capture may be unavailable on some embedded webviews */
      }
      this.pointers.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY,
        pointerType: event.pointerType,
      });
      if (this.pointers.size === 1) {
        this.drag = {
          id: event.pointerId,
          lastX: event.clientX,
          lastY: event.clientY,
          startX: event.clientX,
          startY: event.clientY,
          moved: false,
          multi: false,
        };
      } else if (this.pointers.size === 2) {
        if (this.drag) this.drag.multi = true;
        const [a, b] = [...this.pointers.values()];
        this.pinch = {
          startDist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
          startFov: this.targetFov,
        };
      }
    });

    el.addEventListener('pointermove', (event) => {
      if (!this.enabled) return;
      const p = this.pointers.get(event.pointerId);
      if (p) {
        p.x = event.clientX;
        p.y = event.clientY;
      }

      if (this.pinch && this.pointers.size >= 2) {
        const [a, b] = [...this.pointers.values()];
        const dist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
        const next = clamp(this.pinch.startFov * (this.pinch.startDist / dist), MIN_FOV, MAX_FOV);
        const factor = next / this.targetFov;
        if (Math.abs(factor - 1) > 0.0005) {
          const mid = this._ndcFromClient((a.x + b.x) / 2, (a.y + b.y) / 2);
          this.zoomBy(factor, mid);
        }
        event.preventDefault();
        return;
      }

      if (!p || !this.drag || event.pointerId !== this.drag.id) return;
      const dx = event.clientX - this.drag.lastX;
      const dy = event.clientY - this.drag.lastY;
      this.drag.lastX = event.clientX;
      this.drag.lastY = event.clientY;
      if (!this.drag.moved) {
        const travelled = Math.hypot(event.clientX - this.drag.startX, event.clientY - this.drag.startY);
        if (travelled > DRAG_MOVE_LIMIT) this.drag.moved = true;
      }
      if (!this.drag.moved) return;
      const speed = 0.0042 * clamp(this.targetFov / BASE_FOV, 0.55, 1.25);
      this.targetYaw += dx * speed;
      this.targetPitch = clamp(this.targetPitch + dy * speed, -MAX_PITCH, MAX_PITCH);
    });

    const finishPointer = (event) => {
      const p = this.pointers.get(event.pointerId);
      if (!p) return;
      this.pointers.delete(event.pointerId);
      if (this.pointers.size < 2) this.pinch = null;
      if (this.pointers.size === 0) {
        this.drag = null;
        this.pinch = null;
      } else if (this.drag && this.drag.id === event.pointerId) {
        const [id, rest] = [...this.pointers.entries()][0];
        this.drag = {
          id,
          lastX: rest.x,
          lastY: rest.y,
          startX: rest.x,
          startY: rest.y,
          moved: true,
          multi: true,
        };
      }
      try {
        el.releasePointerCapture(event.pointerId);
      } catch {
        /* ignore */
      }
    };

    el.addEventListener('pointerup', finishPointer);
    el.addEventListener('pointercancel', finishPointer);

    el.addEventListener(
      'wheel',
      (event) => {
        if (!this.enabled || this._inputBlocked()) return;
        event.preventDefault();
        const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? window.innerHeight : 1;
        const dy = clamp(event.deltaY * unit, -260, 260);
        const anchor = this._ndcFromClient(event.clientX, event.clientY);
        this.zoomBy(Math.exp(dy * 0.00105), anchor);
      },
      { passive: false },
    );

    // Two-finger trackpad pinch (Safari) arrives as gesture events.
    el.addEventListener('gesturestart', (event) => event.preventDefault());
    el.addEventListener(
      'gesturechange',
      (event) => {
        if (!this.enabled || this._inputBlocked()) return;
        event.preventDefault();
        const factor = clamp(1 / (event.scale || 1), 0.85, 1.15);
        this.zoomBy(1 / factor, null);
      },
      { passive: false },
    );

    window.addEventListener('keydown', (event) => this._onKeyDown(event));
  }

  _onKeyDown(event) {
    if (!this.enabled || event.ctrlKey || event.metaKey || event.altKey) return;
    if (isTextInput(event.target) || this._inputBlocked()) return;
    const key = event.key;
    let handled = true;
    const lookStep = 0.085;
    const pitchStep = 0.07;

    if (key === 'ArrowLeft') {
      this.targetYaw += lookStep;
    } else if (key === 'ArrowRight') {
      this.targetYaw -= lookStep;
    } else if (key === 'ArrowUp') {
      this.targetPitch = clamp(this.targetPitch + pitchStep, -MAX_PITCH, MAX_PITCH);
    } else if (key === 'ArrowDown') {
      this.targetPitch = clamp(this.targetPitch - pitchStep, -MAX_PITCH, MAX_PITCH);
    } else if (key === '+' || key === '=') {
      this.zoomStep(1);
    } else if (key === '-' || key === '_') {
      this.zoomStep(-1);
    } else if (key === '0' || key === 'Home') {
      this.resetView();
    } else {
      handled = false;
    }
    if (handled) event.preventDefault();
  }

  resetView() {
    this.targetYaw = 0;
    this.targetPitch = CAMERA_DEFAULT_PITCH;
    this.targetFov = this.baseFov;
  }

  _breathCurve(phase) {
    // Asymmetric smooth curve: rises over the inhale share, eases down over the longer exhale.
    if (phase < BREATH_INHALE) {
      const s = phase / BREATH_INHALE;
      return 0.5 - 0.5 * Math.cos(Math.PI * s);
    }
    const s = (phase - BREATH_INHALE) / (1 - BREATH_INHALE);
    return 0.5 + 0.5 * Math.cos(Math.PI * s);
  }

  _updateMotion(dt, t) {
    const allowed = this._motionAllowed();
    this.motionMix = lerp(this.motionMix, allowed ? 1 : 0, 1 - Math.exp(-dt * 2.5));
    this.deep *= Math.exp(-dt / 3.4);
    const mix = this.motionMix;
    if (mix < 0.0005) {
      this.bodyLift = 0;
      this._swayX = 0;
      this._motionY = 0;
      this._motionPitch = 0;
      this._motionYaw = 0;
      return;
    }

    this.breathTime += dt * (1 + this.deep * 0.35);
    const phase = (this.breathTime % BREATH_PERIOD) / BREATH_PERIOD;
    const b = this._breathCurve(phase);
    const boost = 1 + this.deep;

    // Low-frequency irregular sway (three incommensurate sines).
    const swayYaw = 0.0017 * Math.sin(t * 0.31 + 1.3) + 0.0011 * Math.sin(t * 0.57 + 0.4) + 0.0006 * Math.sin(t * 0.93 + 2.1);
    const swayPitch = 0.0009 * Math.sin(t * 0.41 + 0.9) + 0.0005 * Math.sin(t * 0.71 + 2.6);
    const swayY = 0.0006 * Math.sin(t * 0.23 + 0.7) + 0.00035 * Math.sin(t * 0.49 + 2.2);
    const swayX = 0.0008 * Math.sin(t * 0.19 + 1.6) + 0.00045 * Math.sin(t * 0.43 + 0.2);

    // Occasional gentle head re-settle.
    let settleYaw = 0;
    let settlePitch = 0;
    if (this._settleStart < 0 && t >= this._nextSettle) {
      this._settleStart = t;
      this._settleDir = this._settleRng() > 0.5 ? 1 : -1;
      this._settleCount++;
    }
    if (this._settleStart >= 0) {
      const w = (t - this._settleStart) / SETTLE_DURATION;
      if (w >= 1) {
        this._settleStart = -1;
        this._nextSettle = t + SETTLE_MIN + this._settleRng() * (SETTLE_MAX - SETTLE_MIN);
      } else {
        const env = Math.sin(Math.PI * w);
        settleYaw = this._settleDir * 0.0052 * env * Math.sin(w * Math.PI * 1.5);
        settlePitch = -this._settleDir * 0.0022 * env * Math.sin(w * Math.PI * 1.2);
      }
    }

    const breathY = (b - 0.45) * BREATH_Y * boost;
    const breathPitch = (b - 0.45) * BREATH_PITCH * boost;

    this._motionY = (breathY + swayY) * mix;
    this._swayX = swayX * mix;
    this._motionPitch = (breathPitch + swayPitch + settlePitch) * mix;
    this._motionYaw = (swayYaw + settleYaw) * mix;
    this.bodyLift = (b - 0.45) * BREATH_Y * BODY_LIFT_SCALE * boost * mix;
  }

  update(dt, elapsed = 0) {
    if (!this.enabled) return;
    const step = Math.min(dt, 0.05);
    const k = 1 - Math.exp(-step * 12);
    this.yaw = lerp(this.yaw, this.targetYaw, k);
    this.pitch = lerp(this.pitch, this.targetPitch, k);
    this.fov = lerp(this.fov, this.targetFov, k);

    const t = elapsed || performance.now() / 1000;
    this._updateMotion(step, t);

    const aspect = this.camera.aspect || 1;
    const boost = aspect < 1.35 ? Math.min(1.35 / aspect, 1.75) : 1;
    const effectiveFov = clamp(this.fov * boost, 16, 112);

    this.camera.position.set(
      this.basePosition.x + this._swayX,
      this.basePosition.y + this._motionY,
      this.basePosition.z,
    );
    this.camera.rotation.set(this.pitch + this._motionPitch, this.yaw + this._motionYaw, 0, 'YXZ');
    if (Math.abs(this.camera.fov - effectiveFov) > 0.001) {
      this.camera.fov = effectiveFov;
      this.camera.updateProjectionMatrix();
    }
    this.camera.updateMatrixWorld(true);
  }
}
