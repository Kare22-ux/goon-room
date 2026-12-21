import * as THREE from 'three';
import { CABINET } from '../constants.js';
import { damp } from '../utils/math.js';
import { propBox, propCylinder } from './common.js';

// Cabinet sits against the left wall near the front corner, front facing the room.
const ROOT_X = CABINET.x + 0.02;
const ROOT_Z = CABINET.z;
const LAMP_X = -0.16;
const LAMP_Z = 0.04;
const LIGHT_BASE = 3.4;

/**
 * Console cabinet with a warm lamp, tucked into the front-left corner. Pure
 * decoration: the lamp casts a real point light and its glow eases with the
 * props.lampOn setting without flicker.
 */
export class DeskLampProp {
  constructor({ scene, bus, settings }) {
    this.scene = scene;
    this.bus = bus;
    this.settings = settings;
    this.level = 0;
    this.root = null;
  }

  init() {
    this._build();
    this.level = this.settings.state.props.lampOn ? 1 : 0;
    this._applyLevel();
    return this;
  }

  _build() {
    const root = new THREE.Group();
    root.position.set(ROOT_X, 0, ROOT_Z);
    root.rotation.y = CABINET.rotationY;
    root.name = 'prop-desk-lamp';
    this.root = root;

    const cabinetMat = new THREE.MeshStandardMaterial({ color: 0xd8c4cc, roughness: 0.52, metalness: 0.06 });
    const topMat = new THREE.MeshStandardMaterial({ color: 0xe9d7de, roughness: 0.38, metalness: 0.08 });
    const brass = new THREE.MeshStandardMaterial({ color: 0xc2a06a, roughness: 0.32, metalness: 0.84 });
    const frontMat = new THREE.MeshStandardMaterial({ color: 0xcdb7c1, roughness: 0.48, metalness: 0.06 });

    root.add(propBox(0.96, 0.7, 0.46, cabinetMat, 0, 0.36, 0));
    root.add(propBox(1.02, 0.05, 0.5, topMat, 0, 0.755, 0));
    root.add(propBox(0.92, 0.05, 0.44, cabinetMat, 0, 0.025, 0));
    const drawers = [
      [0.42, 0.275, -0.23, 0.52],
      [0.42, 0.275, 0.23, 0.52],
      [0.88, 0.255, 0, 0.215],
    ];
    drawers.forEach(([w, h, x, y]) => {
      root.add(propBox(w, h, 0.028, frontMat, x, y, 0.236));
    });
    for (const x of [-0.39, -0.07, 0.07, 0.39]) {
      const knob = new THREE.Mesh(new THREE.SphereGeometry(0.016, 14, 10), brass);
      knob.position.set(x, 0.52, 0.262);
      if (Math.abs(x) < 0.2) knob.position.y = 0.215;
      root.add(knob);
    }

    root.add(propCylinder(0.105, 0.115, 0.026, 28, brass, LAMP_X, 0.793, LAMP_Z));
    root.add(propCylinder(0.013, 0.013, 0.44, 14, brass, LAMP_X, 1.02, LAMP_Z));
    const joint = new THREE.Mesh(new THREE.SphereGeometry(0.025, 14, 10), brass);
    joint.position.set(LAMP_X, 1.24, LAMP_Z);
    root.add(joint);

    this.shadeMaterial = new THREE.MeshStandardMaterial({
      color: 0x4a3438,
      roughness: 0.82,
      metalness: 0.04,
      emissive: 0xffbf80,
      emissiveIntensity: 0.9,
      side: THREE.DoubleSide,
    });
    const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.112, 0.195, 0.25, 30, 1, true), this.shadeMaterial);
    shade.position.set(LAMP_X, 1.33, LAMP_Z);
    root.add(shade);

    this.bulbMaterial = new THREE.MeshBasicMaterial({ color: 0xffd9a8, toneMapped: false, fog: false });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.052, 16, 12), this.bulbMaterial);
    bulb.position.set(LAMP_X, 1.3, LAMP_Z);
    root.add(bulb);

    this.light = new THREE.PointLight(0xffc486, 0, 4.6, 2);
    this.light.position.set(LAMP_X, 1.23, LAMP_Z + 0.03);
    root.add(this.light);

    this.scene.add(root);
  }

  _applyLevel() {
    this.light.intensity = LIGHT_BASE * this.level;
    this.shadeMaterial.emissiveIntensity = 0.05 + this.level * 0.78;
    const b = 0.1 + this.level * 0.86;
    this.bulbMaterial.color.setRGB(1.0 * b, 0.84 * b, 0.64 * b);
  }

  update(dt) {
    const step = Math.min(dt, 0.05);
    const target = this.settings.state.props.lampOn ? 1 : 0;
    if (Math.abs(target - this.level) < 0.0005) return;
    this.level = damp(this.level, target, 6, step);
    this._applyLevel();
  }
}
