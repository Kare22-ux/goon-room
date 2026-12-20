import * as THREE from 'three';
import { damp } from '../utils/math.js';
import { hitBox, propBox, propCylinder } from './common.js';

const ROOT_POS = new THREE.Vector3(-2.4, 0, -3.0);
const LAMP_X = -0.27;
const LIGHT_BASE = 5.2;

/**
 * Console cabinet with a warm desk lamp. The lamp casts a real point light and
 * its shade/bulb glow eases between on and off with no flicker.
 */
export class DeskLampProp {
  constructor({ scene, bus, settings, audio }) {
    this.scene = scene;
    this.bus = bus;
    this.settings = settings;
    this.audio = audio;
    this.level = 0;
  }

  init() {
    this._build();
    this.level = this.settings.state.props.lampOn ? 1 : 0;
    this._applyLevel();
    this.bus.emit('interactable:register', {
      id: 'prop-lamp',
      kind: 'prop',
      index: 2,
      title: 'Desk lamp',
      help: 'Tap the desk lamp on the side cabinet to switch it on or off.',
      anchor: this.anchor,
      hitObjects: [this.hit],
      highlightObject: this.hit,
      highlightPad: 0.025,
      getLabel: () =>
        this.settings.state.props.lampOn ? 'Desk lamp · on — tap to switch off' : 'Desk lamp · off — tap to switch on',
      onActivate: () => {
        const next = !this.settings.state.props.lampOn;
        this.settings.set('props.lampOn', next);
        this.audio.playClick(0.42);
      },
    });
    return this;
  }

  _build() {
    const root = new THREE.Group();
    root.position.copy(ROOT_POS);
    root.name = 'prop-desk-lamp';

    const cabinetMat = new THREE.MeshStandardMaterial({ color: 0x231b1c, roughness: 0.56, metalness: 0.14 });
    const topMat = new THREE.MeshStandardMaterial({ color: 0x382924, roughness: 0.42, metalness: 0.2 });
    const brass = new THREE.MeshStandardMaterial({ color: 0xa68552, roughness: 0.32, metalness: 0.84 });
    const frontMat = new THREE.MeshStandardMaterial({ color: 0x2b2022, roughness: 0.48, metalness: 0.18 });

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

    root.add(propCylinder(0.105, 0.115, 0.026, 28, brass, LAMP_X + 0.12, 0.793, 0.05));
    root.add(propCylinder(0.013, 0.013, 0.44, 14, brass, LAMP_X + 0.12, 1.02, 0.05));
    const joint = new THREE.Mesh(new THREE.SphereGeometry(0.025, 14, 10), brass);
    joint.position.set(LAMP_X + 0.12, 1.24, 0.05);
    root.add(joint);

    this.shadeMaterial = new THREE.MeshStandardMaterial({
      color: 0x3d2f26,
      roughness: 0.82,
      metalness: 0.04,
      emissive: 0xffbf70,
      emissiveIntensity: 0.9,
      side: THREE.DoubleSide,
    });
    const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.112, 0.195, 0.25, 30, 1, true), this.shadeMaterial);
    shade.position.set(LAMP_X + 0.12, 1.33, 0.05);
    root.add(shade);

    this.bulbMaterial = new THREE.MeshBasicMaterial({ color: 0xffd9a8, toneMapped: false });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.052, 16, 12), this.bulbMaterial);
    bulb.position.set(LAMP_X + 0.12, 1.3, 0.05);
    root.add(bulb);

    this.light = new THREE.PointLight(0xffc486, 0, 6.8, 2);
    this.light.position.set(LAMP_X + 0.12, 1.23, 0.08);
    root.add(this.light);

    this.hit = hitBox(0.54, 0.78, 0.56, LAMP_X + 0.12, 1.185, 0.04);
    root.add(this.hit);

    this.anchor = new THREE.Object3D();
    this.anchor.position.set(LAMP_X + 0.12, 1.68, 0.05);
    root.add(this.anchor);

    this.scene.add(root);
  }

  _applyLevel() {
    this.light.intensity = LIGHT_BASE * this.level;
    this.shadeMaterial.emissiveIntensity = 0.05 + this.level * 0.78;
    const b = 0.16 + this.level * 0.86;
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
