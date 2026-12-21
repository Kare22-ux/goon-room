import { clamp } from './utils/math.js';

const DWELL_SECONDS = 1.0;
const VOLUME_REPEAT_SECONDS = 0.5;
const HOLD_REPEAT_IDS = new Set(['vol-minus', 'vol-plus']);

const EMPTY_GAZE = Object.freeze({ progress: 0, active: false, ready: false, label: '', hoverId: null });

/**
 * VR-only gaze interaction. The room itself is never interactive: in
 * split-screen VR the centre of the view raycasts against the floating 3D HUD
 * only. Holding on a control for about a second (thin progress ring) presses
 * it; volume −/+ repeat every 0.5 s while held, and the volume slider follows
 * the ray directly. Reports state back through `vrMode.setGaze`.
 */
export class Interaction {
  constructor({ vrMode, bus }) {
    this.vrMode = vrMode;
    this.bus = bus;
    this.gaze = { id: null, timer: 0, consumed: false, repeat: 0 };
    this.wasActive = false;

    this.bus.on('vr:changed', ({ active } = {}) => {
      this._reset();
      if (!active) this.vrMode.setGaze?.(EMPTY_GAZE);
    });
  }

  _reset() {
    this.gaze = { id: null, timer: 0, consumed: false, repeat: 0 };
  }

  update(dt) {
    const vr = this.vrMode;
    if (!vr?.active || vr.usingXR) {
      if (this.wasActive) {
        this.wasActive = false;
        this._reset();
        vr?.setGaze?.(EMPTY_GAZE);
      }
      return;
    }
    this.wasActive = true;

    const step = Math.min(Math.max(dt, 0), 0.05);
    const rayCamera = vr.getRayCamera();
    const hit = rayCamera ? vr.hudHitTest(rayCamera) : null;
    const id = hit?.id ?? null;

    if (id !== this.gaze.id) {
      this.gaze.id = id;
      this.gaze.timer = 0;
      this.gaze.consumed = false;
      this.gaze.repeat = 0;
    }

    let progress = 0;
    let ready = false;

    if (hit) {
      if (hit.kind === 'slider') {
        // The slider tracks the gaze point directly; no hold required.
        vr.hudActivate(hit);
        progress = 0;
        ready = true;
      } else if (this.gaze.consumed) {
        progress = 1;
        ready = true;
        if (HOLD_REPEAT_IDS.has(hit.id)) {
          this.gaze.repeat += step;
          if (this.gaze.repeat >= VOLUME_REPEAT_SECONDS) {
            this.gaze.repeat -= VOLUME_REPEAT_SECONDS;
            vr.hudActivate(hit);
          }
        }
      } else {
        this.gaze.timer += step;
        progress = clamp(this.gaze.timer / DWELL_SECONDS, 0, 1);
        if (progress >= 1) {
          this.gaze.consumed = true;
          this.gaze.repeat = 0;
          ready = true;
          progress = 1;
          vr.hudActivate(hit);
        }
      }
    }

    vr.setGaze({
      progress,
      active: Boolean(hit),
      ready,
      label: hit?.label || '',
      hoverId: id,
    });
  }
}
