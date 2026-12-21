import * as THREE from 'three';
import { ROOM } from '../constants.js';
import { damp } from '../utils/math.js';
import { propBox, propCylinder } from './common.js';

// Centred over the room so looking up (or zooming out) reveals it.
const FAN_POS = new THREE.Vector3(0, ROOM.height, -0.35);
const MAX_SPEED = 2.6;
const BLADE_COUNT = 4;
const BLADE_LEN = 0.72;

/** Decorative four-blade ceiling fan that keeps turning with a soft looped hum. */
export class CeilingFanProp {
  constructor({ scene, bus, settings, audio }) {
    this.scene = scene;
    this.bus = bus;
    this.settings = settings;
    this.audio = audio;
    this.speed = 0;
    this.angle = 0;
  }

  init() {
    this._build();
    const on = Boolean(this.settings.state.props.fanOn);
    this.speed = on ? MAX_SPEED : 0;
    this.audio.setFan(on);
    this.bus.on('settings:changed', ({ path }) => {
      if (path === 'props.fanOn' || path === '*') this.audio.setFan(Boolean(this.settings.state.props.fanOn));
    });
    return this;
  }

  _build() {
    const root = new THREE.Group();
    root.position.copy(FAN_POS);
    root.name = 'prop-fan';

    const metal = new THREE.MeshStandardMaterial({ color: 0x1d1a22, roughness: 0.36, metalness: 0.78 });
    const darkMetal = new THREE.MeshStandardMaterial({ color: 0x121017, roughness: 0.5, metalness: 0.6 });
    const brass = new THREE.MeshStandardMaterial({ color: 0xa98a58, roughness: 0.32, metalness: 0.84 });
    const bladeMat = new THREE.MeshStandardMaterial({ color: 0x4a3430, roughness: 0.52, metalness: 0.28 });

    root.add(propCylinder(0.1, 0.1, 0.06, 24, metal, 0, -0.03, 0));
    root.add(propCylinder(0.02, 0.02, 0.3, 14, metal, 0, -0.2, 0));
    root.add(propCylinder(0.15, 0.13, 0.12, 28, metal, 0, -0.39, 0));
    root.add(propCylinder(0.13, 0.1, 0.03, 28, brass, 0, -0.46, 0));

    // Small opal light dome, left dim so it never competes with the LED strip.
    const domeMat = new THREE.MeshStandardMaterial({
      color: 0xe8d8dc,
      emissive: 0xffc9a0,
      emissiveIntensity: 0.22,
      roughness: 0.42,
      metalness: 0.0,
    });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.085, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), domeMat);
    dome.rotation.x = Math.PI;
    dome.position.y = -0.475;
    root.add(dome);

    this.blades = new THREE.Group();
    this.blades.position.y = -0.39;
    for (let i = 0; i < BLADE_COUNT; i++) {
      const pivot = new THREE.Group();
      pivot.rotation.y = (i / BLADE_COUNT) * Math.PI * 2 + 0.35;
      const arm = propBox(0.14, 0.02, 0.045, darkMetal, 0.12, 0, 0);
      const blade = propBox(BLADE_LEN, 0.016, 0.14, bladeMat, 0.12 + BLADE_LEN / 2, -0.005, 0);
      blade.rotation.x = 0.16;
      pivot.add(arm, blade);
      this.blades.add(pivot);
    }
    root.add(this.blades);
    this.scene.add(root);
  }

  update(dt) {
    const step = Math.min(dt, 0.05);
    const on = Boolean(this.settings.state.props.fanOn);
    const target = on ? MAX_SPEED : 0;
    this.speed = damp(this.speed, target, on ? 1.4 : 1.0, step);
    if (!on && this.speed < 0.003) this.speed = 0;
    this.angle = (this.angle + this.speed * step) % (Math.PI * 2);
    this.blades.rotation.y = this.angle;
  }
}
