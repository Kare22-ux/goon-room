import * as THREE from 'three';
import { CAMERA_BASE } from './constants.js';
import { anglesToPoint, clamp, lerp } from './utils/math.js';
import { isTextInput } from './utils/dom.js';

const MIN_FOV = 26;
const MAX_FOV = 82;
const BASE_FOV = 60;
const MAX_PITCH = 1.15;
const TAP_MOVE_LIMIT = 8;
const DOUBLE_TAP_MS = 320;

/**
 * Fixed-position look-around rig.
 * Owns drag/touch/arrow-key look, wheel/pinch/± FOV zoom, double-tap lean-in,
 * temporary "peek" moves for props, and emits `view:tap` / `view:doubletap`
 * so Interaction can distinguish taps from drags.
 */
export class CameraRig {
  constructor({ camera, domElement, bus, settings }) {
    this.camera = camera;
    this.domElement = domElement;
    this.bus = bus;
    this.settings = settings;
    this.enabled = true;

    this.basePosition = new THREE.Vector3(CAMERA_BASE.x, CAMERA_BASE.y, CAMERA_BASE.z);
    this.position = this.basePosition.clone();
    this.targetPosition = this.basePosition.clone();

    this.yaw = 0;
    this.pitch = 0;
    this.targetYaw = 0;
    this.targetPitch = 0;
    this.fov = BASE_FOV;
    this.targetFov = BASE_FOV;
    this.baseFov = BASE_FOV;

    this.leanMode = 'none'; // 'none' | 'lock' | 'peek'
    this.leanSaved = null;
    this.leanTimer = null;
    this.pinch = null;
    this.drag = null;
    this.pointers = new Map();
    this.lastTap = null;
    this._manualLookReleased = false;

    this._bind();
    this.update(0.016);
  }

  get isLeaning() {
    return this.leanMode !== 'none';
  }

  getViewAngles() {
    return { yaw: this.yaw, pitch: this.pitch, targetYaw: this.targetYaw, targetPitch: this.targetPitch };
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

  _bind() {
    const el = this.domElement;

    el.addEventListener('pointerdown', (event) => {
      if (!this.enabled) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      event.preventDefault();
      try {
        el.setPointerCapture(event.pointerId);
      } catch {
        /* capture may be unavailable on some embedded webviews */
      }
      const now = performance.now();
      this.pointers.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY,
        startX: event.clientX,
        startY: event.clientY,
        startTime: now,
        pointerType: event.pointerType,
      });
      if (this.pointers.size === 1) {
        this.drag = {
          id: event.pointerId,
          lastX: event.clientX,
          lastY: event.clientY,
          startX: event.clientX,
          startY: event.clientY,
          startTime: now,
          pointerType: event.pointerType,
          moved: false,
          multi: false,
        };
        this._manualLookReleased = false;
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
      this.bus.emit('pointer:move', { x: event.clientX, y: event.clientY, pointerType: event.pointerType });

      if (this.pinch && this.pointers.size >= 2) {
        const [a, b] = [...this.pointers.values()];
        const dist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
        const next = clamp(this.pinch.startFov * (this.pinch.startDist / dist), MIN_FOV, MAX_FOV);
        if (Math.abs(next - this.targetFov) > 0.01) this._releaseLeanForManualInput();
        this.targetFov = next;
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
        if (travelled > TAP_MOVE_LIMIT) this.drag.moved = true;
      }
      if (!this.drag.moved) return;
      this._releaseLeanForManualInput();
      const speed = 0.0042 * clamp(this.targetFov / BASE_FOV, 0.6, 1.2);
      this.targetYaw += dx * speed;
      this.targetPitch = clamp(this.targetPitch + dy * speed, -MAX_PITCH, MAX_PITCH);
    });

    const finishPointer = (event, cancelled) => {
      const p = this.pointers.get(event.pointerId);
      if (!p) return;
      const now = performance.now();
      this.pointers.delete(event.pointerId);

      let tapCandidate = null;
      if (this.drag && this.drag.id === event.pointerId) {
        if (!cancelled && !this.drag.moved && !this.drag.multi && now - this.drag.startTime < 480) {
          tapCandidate = { x: event.clientX, y: event.clientY, pointerType: this.drag.pointerType };
        }
      }

      if (this.pointers.size < 2) this.pinch = null;

      if (this.pointers.size === 0) {
        this.drag = null;
        this.pinch = null;
        if (tapCandidate) this._emitTap(tapCandidate);
      } else if (this.drag && this.drag.id === event.pointerId) {
        // Another finger is still down; keep tracking it as a drag, never a tap.
        const [id, rest] = [...this.pointers.entries()][0];
        this.drag = {
          id,
          lastX: rest.x,
          lastY: rest.y,
          startX: rest.startX,
          startY: rest.startY,
          startTime: rest.startTime,
          pointerType: rest.pointerType,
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

    el.addEventListener('pointerup', (event) => finishPointer(event, false));
    el.addEventListener('pointercancel', (event) => finishPointer(event, true));
    el.addEventListener('pointerleave', () => {
      if (this.enabled && !this.pointers.size) this.bus.emit('pointer:leave');
    });

    el.addEventListener(
      'wheel',
      (event) => {
        if (!this.enabled || this._inputBlocked()) return;
        event.preventDefault();
        const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? window.innerHeight : 1;
        const dy = clamp(event.deltaY * unit, -220, 220);
        this._releaseLeanForManualInput();
        this.targetFov = clamp(this.targetFov * Math.exp(dy * 0.00095), MIN_FOV, MAX_FOV);
      },
      { passive: false },
    );

    window.addEventListener('keydown', (event) => this._onKeyDown(event));
  }

  _emitTap({ x, y, pointerType }) {
    const now = performance.now();
    const isDouble =
      this.lastTap &&
      now - this.lastTap.time < DOUBLE_TAP_MS &&
      Math.hypot(x - this.lastTap.x, y - this.lastTap.y) < 30;

    this.bus.emit('view:tap', { x, y, pointerType });
    if (isDouble) {
      this.lastTap = null;
      this.bus.emit('view:doubletap', { x, y, pointerType });
    } else {
      this.lastTap = { x, y, time: now, pointerType };
    }
  }

  _onKeyDown(event) {
    if (!this.enabled || event.ctrlKey || event.metaKey || event.altKey) return;
    if (isTextInput(event.target) || this._inputBlocked()) return;
    const key = event.key;
    let handled = true;
    const lookStep = 0.085;
    const pitchStep = 0.07;

    if (key === 'ArrowLeft') {
      this._releaseLeanForManualInput();
      this.targetYaw += lookStep;
    } else if (key === 'ArrowRight') {
      this._releaseLeanForManualInput();
      this.targetYaw -= lookStep;
    } else if (key === 'ArrowUp') {
      this._releaseLeanForManualInput();
      this.targetPitch = clamp(this.targetPitch + pitchStep, -MAX_PITCH, MAX_PITCH);
    } else if (key === 'ArrowDown') {
      this._releaseLeanForManualInput();
      this.targetPitch = clamp(this.targetPitch - pitchStep, -MAX_PITCH, MAX_PITCH);
    } else if (key === '+' || key === '=') {
      this._releaseLeanForManualInput();
      this.targetFov = clamp(this.targetFov * 0.9, MIN_FOV, MAX_FOV);
    } else if (key === '-' || key === '_') {
      this._releaseLeanForManualInput();
      this.targetFov = clamp(this.targetFov * 1.1, MIN_FOV, MAX_FOV);
    } else if (key === '0' || key === 'Home') {
      this.resetView();
    } else {
      handled = false;
    }
    if (handled) event.preventDefault();
  }

  /** Ease toward a screen/poster and stay leaned in until reset or manual look-around. */
  leanIn(point, { fov = 36, distance = 0.52 } = {}) {
    if (!this.enabled) return;
    const angles = anglesToPoint(this.basePosition, point);
    const dir = point.clone().sub(this.basePosition).normalize();
    this._clearLeanTimer();
    this.leanSaved = null;
    this.leanMode = 'lock';
    this.targetYaw = angles.yaw;
    this.targetPitch = clamp(angles.pitch, -MAX_PITCH, MAX_PITCH);
    this.targetFov = clamp(fov, MIN_FOV, MAX_FOV);
    this.targetPosition.copy(this.basePosition).addScaledVector(dir, distance);
  }

  /** Briefly ease toward a prop, then glide back to the previous view. */
  peekAt(point, { fovScale = 0.94, distance = 0.12, hold = 2.4 } = {}) {
    if (!this.enabled) return;
    if (!this.leanSaved) {
      this.leanSaved = { yaw: this.targetYaw, pitch: this.targetPitch, fov: this.targetFov };
    }
    const angles = anglesToPoint(this.basePosition, point);
    const dir = point.clone().sub(this.basePosition).normalize();
    this._clearLeanTimer();
    this.leanMode = 'peek';
    this.targetYaw = angles.yaw;
    this.targetPitch = clamp(angles.pitch, -MAX_PITCH, MAX_PITCH);
    this.targetFov = clamp(this.baseFov * fovScale, MIN_FOV, MAX_FOV);
    this.targetPosition.copy(this.basePosition).addScaledVector(dir, distance);
    this.leanTimer = setTimeout(() => this._restorePeek(), hold * 1000);
  }

  _restorePeek() {
    if (this.leanMode !== 'peek') return;
    const saved = this.leanSaved;
    this.leanMode = 'none';
    this.leanSaved = null;
    this.leanTimer = null;
    this.targetPosition.copy(this.basePosition);
    if (saved) {
      this.targetYaw = saved.yaw;
      this.targetPitch = saved.pitch;
      this.targetFov = saved.fov;
    }
  }

  _clearLeanTimer() {
    if (this.leanTimer) {
      clearTimeout(this.leanTimer);
      this.leanTimer = null;
    }
  }

  /** A manual camera gesture ends any lean/peek motion but keeps the current direction. */
  _releaseLeanForManualInput() {
    if (this.leanMode === 'none' || this._manualLookReleased) return;
    this._manualLookReleased = true;
    this._clearLeanTimer();
    this.leanMode = 'none';
    this.leanSaved = null;
    this.targetPosition.copy(this.basePosition);
  }

  resetView() {
    this._clearLeanTimer();
    this.leanMode = 'none';
    this.leanSaved = null;
    this._manualLookReleased = true;
    this.targetYaw = 0;
    this.targetPitch = 0;
    this.targetFov = this.baseFov;
    this.targetPosition.copy(this.basePosition);
  }

  update(dt) {
    if (!this.enabled) return;
    const step = Math.min(dt, 0.05);
    const k = 1 - Math.exp(-step * 12);
    this.yaw = lerp(this.yaw, this.targetYaw, k);
    this.pitch = lerp(this.pitch, this.targetPitch, k);
    this.fov = lerp(this.fov, this.targetFov, k);
    this.position.lerp(this.targetPosition, 1 - Math.exp(-step * 6));

    const aspect = this.camera.aspect || 1;
    const boost = aspect < 1.35 ? Math.min(1.35 / aspect, 1.75) : 1;
    const effectiveFov = clamp(this.fov * boost, 24, 104);

    this.camera.position.copy(this.position);
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    if (Math.abs(this.camera.fov - effectiveFov) > 0.001) {
      this.camera.fov = effectiveFov;
      this.camera.updateProjectionMatrix();
    }
    this.camera.updateMatrixWorld(true);
  }
}
