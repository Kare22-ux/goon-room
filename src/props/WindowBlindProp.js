import * as THREE from 'three';
import { WINDOW_BLIND } from '../constants.js';
import { damp } from '../utils/math.js';
import { createWindowTexture } from '../utils/textures.js';
import { propBox } from './common.js';

const SLAT_COUNT = 18;
const OPEN_SPACING = 0.028;

/** Night window with a Venetian blind whose slats gather smoothly at the top when open. */
export class WindowBlindProp {
  constructor({ scene, bus, settings }) {
    this.scene = scene;
    this.bus = bus;
    this.settings = settings;
    this.slats = [];
    this.positions = [];
  }

  init() {
    this._build();
    this._snap();
    return this;
  }

  _build() {
    const { width: W, height: H, position, rotationY } = WINDOW_BLIND;
    const root = new THREE.Group();
    root.position.set(position.x, position.y, position.z);
    root.rotation.y = rotationY;
    root.name = 'prop-blinds';

    const frameMat = new THREE.MeshStandardMaterial({ color: 0x3a2c38, roughness: 0.68, metalness: 0.1 });
    const railMat = new THREE.MeshStandardMaterial({ color: 0x221922, roughness: 0.5, metalness: 0.4 });
    const cordMat = new THREE.MeshStandardMaterial({ color: 0x1a141b, roughness: 0.8, metalness: 0.05 });

    const sky = new THREE.Mesh(
      new THREE.PlaneGeometry(W, H),
      new THREE.MeshBasicMaterial({ map: createWindowTexture(), color: 0xa6b2dc, toneMapped: true }),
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

    const slatMat = new THREE.MeshStandardMaterial({ color: 0xd8cdd4, roughness: 0.92, metalness: 0.02 });
    const slatWidth = W - 0.035;
    this.closedSpacing = (H - 0.03) / SLAT_COUNT;
    const slatHeight = Math.min(0.1, this.closedSpacing * 0.94);
    this.topY = H / 2 - 0.02;
    this.slatWidth = slatWidth;

    const slatGeo = new THREE.BoxGeometry(slatWidth, slatHeight, 0.012);
    for (let i = 0; i < SLAT_COUNT; i++) {
      const slat = new THREE.Mesh(slatGeo, slatMat);
      slat.position.z = 0.1;
      root.add(slat);
      this.slats.push(slat);
      this.positions.push(0);
    }
    this.bottomRail = propBox(slatWidth, 0.036, 0.024, railMat, 0, 0, 0.102);
    root.add(this.bottomRail);
    this.bottomPos = 0;

    root.add(propBox(0.032, H, 0.032, railMat, -(W / 2 + 0.006), 0, 0.115));
    root.add(propBox(0.032, H, 0.032, railMat, W / 2 - 0.006, 0, 0.115));

    const cord = propBox(0.014, 0.86, 0.014, cordMat, W / 2 + 0.16, 0.47, 0.13);
    root.add(cord);
    const beadMat = new THREE.MeshStandardMaterial({ color: 0xb1935f, roughness: 0.34, metalness: 0.82 });
    const bead = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.03, 0.075, 14), beadMat);
    bead.position.set(W / 2 + 0.16, 0.0, 0.13);
    root.add(bead);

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
