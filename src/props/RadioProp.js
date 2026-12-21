import * as THREE from 'three';
import { damp } from '../utils/math.js';
import { createRadioDialTexture, createSpeakerGrilleTexture } from '../utils/textures.js';
import { propBox, propCylinder } from './common.js';

// Sits on the cabinet top, angled toward the desk.
const RADIO_POS = new THREE.Vector3(-1.84, 0.78, -1.86);
const RADIO_YAW = 1.22;

/** Decorative retro tabletop radio: warm dial glow and a quiet ambient loop when on. */
export class RadioProp {
  constructor({ scene, bus, settings, audio }) {
    this.scene = scene;
    this.bus = bus;
    this.settings = settings;
    this.audio = audio;
    this.level = 0;
    this.warm = new THREE.Color(1.0, 0.76, 0.46);
  }

  init() {
    this._build();
    const on = Boolean(this.settings.state.props.radioOn);
    this.level = on ? 1 : 0;
    this._applyLevel();
    this.audio.setRadio(on);
    this.bus.on('settings:changed', ({ path }) => {
      if (path === 'props.radioOn' || path === '*') this.audio.setRadio(Boolean(this.settings.state.props.radioOn));
    });
    return this;
  }

  _build() {
    const root = new THREE.Group();
    root.position.copy(RADIO_POS);
    root.rotation.y = RADIO_YAW;
    root.name = 'prop-radio';

    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x8f5f7a, roughness: 0.5, metalness: 0.16 });
    const faceMat = new THREE.MeshStandardMaterial({ color: 0x1c151d, roughness: 0.42, metalness: 0.35 });
    const brass = new THREE.MeshStandardMaterial({ color: 0xc2a06a, roughness: 0.32, metalness: 0.84 });
    const footMat = new THREE.MeshStandardMaterial({ color: 0x141017, roughness: 0.7, metalness: 0.2 });

    root.add(propBox(0.36, 0.2, 0.13, bodyMat, 0, 0.1, 0));
    root.add(propBox(0.372, 0.014, 0.14, brass, 0, 0.204, 0));
    root.add(propBox(0.324, 0.158, 0.012, faceMat, 0, 0.1, 0.063));

    this.dialMaterial = new THREE.MeshBasicMaterial({
      map: createRadioDialTexture(),
      color: this.warm.clone(),
      toneMapped: false,
    });
    const dial = new THREE.Mesh(new THREE.PlaneGeometry(0.165, 0.066), this.dialMaterial);
    dial.position.set(-0.068, 0.128, 0.071);
    root.add(dial);

    this.grilleMaterial = new THREE.MeshBasicMaterial({
      map: createSpeakerGrilleTexture(),
      color: 0x9b9184,
      toneMapped: false,
    });
    const grille = new THREE.Mesh(new THREE.PlaneGeometry(0.1, 0.1), this.grilleMaterial);
    grille.position.set(0.102, 0.112, 0.071);
    root.add(grille);

    for (const x of [-0.118, -0.036]) {
      const knob = propCylinder(0.018, 0.018, 0.026, 16, brass, x, 0.04, 0.074, Math.PI / 2, 0, 0);
      root.add(knob);
    }

    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.112, 0.007, 8, 28, Math.PI), brass);
    handle.position.set(0, 0.208, -0.004);
    handle.scale.set(1, 0.72, 1);
    root.add(handle);

    const antenna = propCylinder(0.0032, 0.0045, 0.27, 8, brass, 0.19, 0.335, -0.012, 0, 0, -0.42);
    root.add(antenna);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.0075, 10, 8), brass);
    tip.position.set(0.19 + Math.sin(0.42) * 0.135, 0.335 + Math.cos(0.42) * 0.135, -0.012);
    root.add(tip);

    for (const x of [-0.14, 0.14]) {
      root.add(propCylinder(0.02, 0.022, 0.016, 12, footMat, x, 0.008, 0.025));
      root.add(propCylinder(0.02, 0.022, 0.016, 12, footMat, x, 0.008, -0.03));
    }

    this.scene.add(root);
  }

  _applyLevel() {
    this.dialMaterial.color.copy(this.warm).multiplyScalar(0.34 + this.level * 1.12);
    this.grilleMaterial.color.setScalar(0.42 + this.level * 0.46);
  }

  update(dt) {
    const step = Math.min(dt, 0.05);
    const target = this.settings.state.props.radioOn ? 1 : 0;
    if (Math.abs(target - this.level) < 0.0005) return;
    this.level = damp(this.level, target, 5, step);
    this._applyLevel();
  }
}
