import * as THREE from 'three';
import { WINDOW_BLIND } from '../constants.js';
import { damp } from '../utils/math.js';
import { createWindowTexture } from '../utils/textures.js';
import { hitBox, propBox } from './common.js';

const SLAT_COUNT = 18;
const OPEN_SPACING = 0.031;

/** Night window with a Venetian blind whose slats gather smoothly at the top when opened. */
export class WindowBlindProp {
  constructor({ scene, bus, settings, audio }) {
    this.scene = scene;
    this.bus = bus;
    this.settings = settings;
    this.audio = audio;
    this.slats = [];
    this.positions = [];
  }

  init() {
    this._build();
    this._snap();
    this.bus.emit('interactable:register', {
      id: 'prop-blinds',
      kind: 'prop',
      index: 3,
      title: 'Window blind',
      help: 'Tap the window blind on the left wall to open or close it.',
      anchor: this.anchor,
      hitObjects: [this.hit],
      highlightObject: this.hit,
      highlightPad: 0.03,
      getLabel: () =>
        this.settings.state.props.blindsOpen ? 'Window blind · open — tap to close' : 'Window blind · closed — tap to open',
      onActivate: () => {
        const opening = !this.settings.state.props.blindsOpen;
        this.settings.set('props.blindsOpen', opening);
        this.audio.playBlind(opening);
      },
    });
    return this;
  }

  _build() {
    const { width: W, height: H, position, rotationY } = WINDOW_BLIND;
    const root = new THREE.Group();
    root.position.set(position.x, position.y, position.z);
    root.rotation.y = rotationY;
    root.name = 'prop-blinds';

    const frameMat = new THREE.MeshStandardMaterial({ color: 0x2b2833, roughness: 0.68, metalness: 0.12 });
    const railMat = new THREE.MeshStandardMaterial({ color: 0x1b1a22, roughness: 0.5, metalness: 0.45 });
    const cordMat = new THREE.MeshStandardMaterial({ color: 0x15141a, roughness: 0.8, metalness: 0.05 });

    const sky = new THREE.Mesh(
      new THREE.PlaneGeometry(W, H),
      new THREE.MeshBasicMaterial({ map: createWindowTexture(), color: 0xc9d7ff, toneMapped: true }),
    );
    sky.position.z = 0.016;
    root.add(sky);

    root.add(propBox(0.1, H + 0.22, 0.12, frameMat, -(W / 2 + 0.05), 0, 0.055));
    root.add(propBox(0.1, H + 0.22, 0.12, frameMat, W / 2 + 0.05, 0, 0.055));
    root.add(propBox(W + 0.2, 0.1, 0.12, frameMat, 0, H / 2 + 0.05, 0.055));
    root.add(propBox(W + 0.26, 0.07, 0.2, frameMat, 0, -(H / 2 + 0.055), 0.09));
    // Slim muntins behind the blind.
    root.add(propBox(0.03, H, 0.03, frameMat, 0, 0, 0.036));
    root.add(propBox(W, 0.03, 0.03, frameMat, 0, 0.12, 0.036));

    root.add(propBox(W + 0.14, 0.1, 0.12, railMat, 0, H / 2 + 0.02, 0.11));

    const slatMat = new THREE.MeshStandardMaterial({ color: 0xb9b1a4, roughness: 0.92, metalness: 0.02 });
    const slatWidth = W - 0.035;
    const slatHeight = 0.1;
    this.closedSpacing = (H - 0.03) / SLAT_COUNT;
    this.topY = H / 2 - 0.02;
    this.slatWidth = slatWidth;

    for (let i = 0; i < SLAT_COUNT; i++) {
      const slat = propBox(slatWidth, slatHeight, 0.014, slatMat, 0, 0, 0.1);
      root.add(slat);
      this.slats.push(slat);
      this.positions.push(0);
    }
    this.bottomRail = propBox(slatWidth, 0.036, 0.024, railMat, 0, 0, 0.102);
    root.add(this.bottomRail);
    this.bottomPos = 0;

    root.add(propBox(0.032, H, 0.032, railMat, -(W / 2 + 0.006), 0, 0.115));
    root.add(propBox(0.032, H, 0.032, railMat, W / 2 - 0.006, 0, 0.115));

    const cord = propBox(0.014, 0.92, 0.014, cordMat, W / 2 + 0.16, 0.5, 0.13);
    root.add(cord);
    const beadMat = new THREE.MeshStandardMaterial({ color: 0xb1935f, roughness: 0.34, metalness: 0.82 });
    const bead = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.03, 0.075, 14), beadMat);
    bead.position.set(W / 2 + 0.16, 0.0, 0.13);
    root.add(bead);

    this.hit = hitBox(W + 0.28, H + 0.24, 0.26, 0, 0, 0.1);
    root.add(this.hit);

    this.anchor = new THREE.Object3D();
    this.anchor.position.set(0, H / 2 + 0.36, 0.12);
    root.add(this.anchor);

    this.scene.add(root);
  }

  _targetFor(index, open) {
    const spacing = open ? OPEN_SPACING : this.closedSpacing;
    return this.topY - spacing * (index + 0.5);
  }

  _snap() {
    const open = Boolean(this.settings.state.props.blindsOpen);
    for (let i = 0; i < SLAT_COUNT; i++) {
      this.positions[i] = this._targetFor(i, open);
      this.slats[i].position.y = this.positions[i];
    }
    this.bottomPos = this.topY - (open ? OPEN_SPACING : this.closedSpacing) * (SLAT_COUNT + 0.28);
    this.bottomRail.position.y = this.bottomPos;
  }

  update(dt) {
    const step = Math.min(dt, 0.05);
    const open = Boolean(this.settings.state.props.blindsOpen);
    const closing = !open;
    let moving = false;
    for (let i = 0; i < SLAT_COUNT; i++) {
      const target = this._targetFor(i, open);
      const next = damp(this.positions[i], target, closing ? 5.2 : 4.4, step);
      if (Math.abs(next - target) > 0.0004) moving = true;
      this.positions[i] = Math.abs(next - target) < 0.0004 ? target : next;
      this.slats[i].position.y = this.positions[i];
    }
    const bottomTarget = this.topY - (open ? OPEN_SPACING : this.closedSpacing) * (SLAT_COUNT + 0.28);
    const nextBottom = damp(this.bottomPos, bottomTarget, closing ? 5.2 : 4.4, step);
    if (Math.abs(nextBottom - bottomTarget) > 0.0004) moving = true;
    this.bottomPos = Math.abs(nextBottom - bottomTarget) < 0.0004 ? bottomTarget : nextBottom;
    this.bottomRail.position.y = this.bottomPos;
    return moving;
  }
}
