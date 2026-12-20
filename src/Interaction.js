import * as THREE from 'three';
import { clamp } from './utils/math.js';
import { isFormControl } from './utils/dom.js';

const TAP_ACTIVATION_DELAY = 350; // slightly longer than CameraRig's double-tap window
const GAZE_SECONDS = 1.5;
const KIND_COLORS = { screen: 0x3fb8ff, poster: 0xffa94d, prop: 0xff6fc4 };

/**
 * Generic interaction system shared by screens, posters and props.
 * - Normal mode: mouse hover targets, touch/click raycasts at the tap point,
 *   Enter/Space uses the hovered target or the view centre.
 * - Double-tap / double-click on a leanable target calls CameraRig.leanIn().
 * - VR mode: dwell-gaze raycasts from the centre of the active view camera.
 * Emits `interact:label` every frame and `interact:registry` on changes.
 */
export class Interaction {
  constructor({ scene, cameraRig, vrMode, bus }) {
    this.scene = scene;
    this.cameraRig = cameraRig;
    this.vrMode = vrMode;
    this.bus = bus;

    this.interactables = new Map();
    this.hitList = [];
    this.current = null;
    this.pointerNdc = new THREE.Vector2();
    this.pointerOn = false;
    this.pointerType = 'mouse';
    this.centerNdc = new THREE.Vector2(0, 0);
    this.raycaster = new THREE.Raycaster();
    this.raycaster.far = 40;

    this.pendingTimer = null;
    this.gaze = { id: null, timer: 0, consumed: null, progress: 0 };

    this._anchorWorld = new THREE.Vector3();
    this._box = new THREE.Box3();
    this._labelState = { text: null, x: 0, y: 0, kind: null };

    this.highlightBox = new THREE.Box3();
    this.highlight = new THREE.Box3Helper(this.highlightBox, 0x7de8ff);
    this.highlight.material.depthTest = false;
    this.highlight.material.transparent = true;
    this.highlight.material.opacity = 0.8;
    this.highlight.material.toneMapped = false;
    this.highlight.renderOrder = 30;
    this.highlight.visible = false;
    this.highlight.frustumCulled = false;
    scene.add(this.highlight);

    this._bind();
  }

  _bind() {
    this.bus.on('interactable:register', (descriptor) => this.register(descriptor));
    this.bus.on('interactable:unregister', ({ id }) => this.unregister(id));

    this.bus.on('pointer:move', ({ x, y, pointerType }) => {
      if (this.vrMode.active) return;
      const rect = this.cameraRig.domElement.getBoundingClientRect();
      this.pointerNdc.set(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1);
      this.pointerOn = true;
      this.pointerType = pointerType || 'mouse';
    });

    this.bus.on('pointer:leave', () => {
      this.pointerOn = false;
    });

    this.bus.on('view:tap', ({ x, y }) => {
      if (this.vrMode.active) return;
      this._scheduleTap(x, y);
    });

    this.bus.on('view:doubletap', ({ x, y }) => {
      if (this.vrMode.active) return;
      this._cancelPendingTap();
      const target = this.raycastClient(x, y);
      if (target?.lean && this.cameraRig.enabled) {
        this.cameraRig.leanIn(target.lean.point, target.lean);
        this.bus.emit('interact:lean', { target });
      }
    });

    this.bus.on('vr:changed', ({ active }) => {
      this._cancelPendingTap();
      this.pointerOn = false;
      this._setCurrent(null);
      this.gaze = { id: null, timer: 0, consumed: null, progress: 0 };
      if (!active) this.vrMode.setGaze?.({ progress: 0, active: false, ready: false, label: '' });
    });

    window.addEventListener('keydown', (event) => this._onKeyDown(event));
  }

  register(descriptor) {
    if (!descriptor?.id) return;
    const entry = { ...descriptor, hitObjects: descriptor.hitObjects || [] };
    for (const object of entry.hitObjects) object.userData.interactableId = entry.id;
    this.interactables.set(entry.id, entry);
    this._rebuildHits();
    this.bus.emit('interact:registry', { count: this.interactables.size });
  }

  unregister({ id }) {
    const entry = this.interactables.get(id);
    if (!entry) return;
    for (const object of entry.hitObjects) delete object.userData.interactableId;
    this.interactables.delete(id);
    if (this.current?.id === id) this._setCurrent(null);
    this._rebuildHits();
    this.bus.emit('interact:registry', { count: this.interactables.size });
  }

  _rebuildHits() {
    this.hitList = [];
    for (const entry of this.interactables.values()) {
      for (const object of entry.hitObjects) this.hitList.push(object);
    }
  }

  getEntries() {
    const order = { screen: 0, poster: 1, prop: 2 };
    return [...this.interactables.values()].sort((a, b) => {
      const kindDiff = (order[a.kind] ?? 9) - (order[b.kind] ?? 9);
      if (kindDiff !== 0) return kindDiff;
      return (a.index ?? 0) - (b.index ?? 0);
    });
  }

  getActiveCamera() {
    return this.vrMode.active ? this.vrMode.getRayCamera() : this.cameraRig.camera;
  }

  raycastClient(clientX, clientY) {
    const rect = this.cameraRig.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    return this._raycast(ndc, this.getActiveCamera());
  }

  _raycast(ndc, camera) {
    if (!this.hitList.length || !camera) return null;
    this.raycaster.setFromCamera(ndc, camera);
    const hits = this.raycaster.intersectObjects(this.hitList, false);
    for (const hit of hits) {
      const id = hit.object.userData.interactableId;
      const entry = this.interactables.get(id);
      if (entry) return entry;
    }
    return null;
  }

  _labelFor(entry) {
    if (!entry) return '';
    if (typeof entry.getLabel === 'function') return entry.getLabel();
    if (typeof entry.label === 'function') return entry.label();
    return entry.label || entry.title || '';
  }

  _scheduleTap(x, y) {
    this._cancelPendingTap();
    this.pendingTimer = setTimeout(() => {
      this.pendingTimer = null;
      if (this.vrMode.active) return;
      const target = this.raycastClient(x, y);
      if (target) this.activate(target, 'tap');
    }, TAP_ACTIVATION_DELAY);
  }

  _cancelPendingTap() {
    if (this.pendingTimer) {
      clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }
  }

  activate(target, source) {
    if (!target) return;
    this.bus.emit('interact:activate', { target, source });
    try {
      target.onActivate?.({ source, target, bus: this.bus });
    } catch (error) {
      console.error('[Interaction] activation failed:', error);
      this.bus.emit('ui:toast', { message: 'That action could not be completed.', type: 'error' });
    }
  }

  _onKeyDown(event) {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    if (this.vrMode.active || this.cameraRig._inputBlocked()) return;
    if (isFormControl(event.target)) return;
    const camera = this.cameraRig.camera;
    const pointerTarget = this.pointerOn && this.pointerType === 'mouse' ? this.current : null;
    const target = pointerTarget || this._raycast(this.centerNdc, camera);
    event.preventDefault();
    this._cancelPendingTap();
    if (target) this.activate(target, 'keyboard');
  }

  _setCurrent(next) {
    if (this.current === next) return;
    this.current = next;
    if (!next) {
      this.highlight.visible = false;
      return;
    }
    let box = null;
    if (typeof next.getHighlightBox === 'function') {
      const value = next.getHighlightBox();
      if (value instanceof THREE.Box3) box = value.clone();
    }
    if (!box) {
      box = new THREE.Box3();
      if (next.highlightObject) box.setFromObject(next.highlightObject);
      else if (next.hitObjects?.[0]) box.setFromObject(next.hitObjects[0]);
    }
    if (box.isEmpty()) {
      const center = this._anchorWorldFor(next, new THREE.Vector3());
      box.setFromCenterAndSize(center, new THREE.Vector3(0.35, 0.35, 0.35));
    }
    this.highlightBox.copy(box).expandByScalar(next.highlightPad ?? 0.035);
    this.highlight.material.color.setHex(KIND_COLORS[next.kind] ?? 0xffffff);
    this.highlight.visible = true;
  }

  _anchorWorldFor(entry, out) {
    if (typeof entry.getAnchor === 'function') {
      const value = entry.getAnchor();
      if (value) out.copy(value);
      return out;
    }
    if (entry.anchor) entry.anchor.getWorldPosition(out);
    return out;
  }

  _emitLabel(entry, camera) {
    if (!entry || !camera) {
      if (this._labelState.text !== null) {
        this._labelState = { text: null, x: 0, y: 0, kind: null };
        this.bus.emit('interact:label', this._labelState);
      }
      return;
    }
    const world = this._anchorWorldFor(entry, this._anchorWorld);
    world.project(camera);
    const x = (world.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-world.y * 0.5 + 0.5) * window.innerHeight;
    const text = this._labelFor(entry);
    this._labelState = {
      text: world.z < 1 ? text : null,
      x,
      y,
      kind: entry.kind,
    };
    this.bus.emit('interact:label', this._labelState);
  }

  _updateGaze(dt) {
    const camera = this.vrMode.getRayCamera();
    const target = this._raycast(this.centerNdc, camera);
    const targetId = target?.id ?? null;

    if (targetId !== this.gaze.id) {
      this.gaze.id = targetId;
      this.gaze.timer = 0;
      if (this.gaze.consumed && this.gaze.consumed !== targetId) this.gaze.consumed = null;
    }

    let progress = 0;
    let ready = false;
    if (target) {
      if (this.gaze.consumed === target.id) {
        progress = 1;
        ready = true;
      } else {
        this.gaze.timer += dt;
        progress = clamp(this.gaze.timer / GAZE_SECONDS, 0, 1);
        if (progress >= 1) {
          this.gaze.consumed = target.id;
          ready = true;
          progress = 1;
          this.activate(target, 'gaze');
        }
      }
    }
    this.gaze.progress = progress;
    this._setCurrent(target);
    this.vrMode.setGaze({ progress, active: Boolean(target), ready, label: target ? this._labelFor(target) : '' });
    if (this._labelState.text !== null) {
      this._labelState = { text: null, x: 0, y: 0, kind: null };
      this.bus.emit('interact:label', this._labelState);
    }
  }

  update(dt) {
    if (this.vrMode.active) {
      this._updateGaze(dt);
      return;
    }
    const camera = this.cameraRig.camera;
    const next =
      this.pointerOn && this.pointerType === 'mouse'
        ? this._raycast(this.pointerNdc, camera)
        : this._raycast(this.centerNdc, camera);
    this._setCurrent(next);
    this._emitLabel(next, camera);
  }
}
