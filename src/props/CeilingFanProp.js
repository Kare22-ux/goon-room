import * as THREE from 'three';
import { ROOM } from '../constants.js';
import { damp } from '../utils/math.js';
import { hitBox, propBox, propCylinder, worldBox } from './common.js';

const FAN_POS = new THREE.Vector3(0, ROOM.height, -2.8);
const MAX_SPEED = 3.5;
const BLADE_COUNT = 4;

/** Four-blade ceiling fan that toggles spin and a soft looped hum. */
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
    this.bus.emit('interactable:register', {
      id: 'prop-fan',
      kind: 'prop',
      index: 1,
      title: 'Ceiling fan',
      help: 'Tap the ceiling fan to switch it on or off. Look up to find it.',
      anchor: this.anchor,
      hitObjects: [this.hit],
      getHighlightBox: () => worldBox(this.center, this.boxSize),
      highlightPad: 0.04,
      getLabel: () =>
        this.settings.state.props.fanOn ? 'Ceiling fan · on — tap to switch off' : 'Ceiling fan · off — tap to switch on',
      onActivate: () => {
        const next = !this.settings.state.props.fanOn;
        this.settings.set('props.fanOn', next);
        this.audio.playClick(0.4);
      },
    });

    this.bus.on('settings:changed', ({ path }) => {
      if (path === 'props.fanOn' || path === '*') this.audio.setFan(Boolean(this.settings.state.props.fanOn));
    });
    return this;
  }

  _build() {
    const root = new THREE.Group();
    root.position.copy(FAN_POS);
    root.name = 'prop-fan';

    const metal = new THREE.MeshStandardMaterial({ color: 0x191a22, roughness: 0.36, metalness: 0.78 });
    const darkMetal = new THREE.MeshStandardMaterial({ color: 0x0f1015, roughness: 0.5, metalness: 0.6 });
    const brass = new THREE.MeshStandardMaterial({ color: 0xa98a58, roughness: 0.32, metalness: 0.84 });
    const bladeMat = new THREE.MeshStandardMaterial({ color: 0x3d2c24, roughness: 0.52, metalness: 0.28 });

    root.add(propCylinder(0.11, 0.11, 0.07, 24, metal, 0, -0.035, 0));
    root.add(propCylinder(0.024, 0.024, 0.34, 14, metal, 0, -0.24, 0));
    root.add(propCylinder(0.18, 0.155, 0.15, 28, metal, 0, -0.47, 0));
    root.add(propCylinder(0.155, 0.12, 0.035, 28, brass, 0, -0.56, 0));
    root.add(propCylinder(0.105, 0.105, 0.12, 20, darkMetal, 0, -0.39, 0));

    const domeMat = new THREE.MeshStandardMaterial({
      color: 0xf0e6d4,
      emissive: 0xffd6a0,
      emissiveIntensity: 0.55,
      roughness: 0.42,
      metalness: 0.0,
    });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.115, 22, 12, 0, Math.PI * 2, 0, Math.PI / 2), domeMat);
    dome.rotation.x = Math.PI;
    dome.position.y = -0.585;
    root.add(dome);

    this.blades = new THREE.Group();
    this.blades.position.y = -0.48;
    for (let i = 0; i < BLADE_COUNT; i++) {
      const pivot = new THREE.Group();
      pivot.rotation.y = (i / BLADE_COUNT) * Math.PI * 2 + 0.35;
      const arm = propBox(0.18, 0.022, 0.05, darkMetal, 0.17, 0, 0);
      const blade = propBox(1.08, 0.018, 0.165, bladeMat, 0.72, -0.006, 0, 0, 0, 0.05);
      blade.rotation.x = 0.15;
      pivot.add(arm, blade);
      this.blades.add(pivot);
    }
    root.add(this.blades);

    this.hit = hitBox(2.55, 0.62, 2.55, 0, -0.44, 0);
    root.add(this.hit);

    this.anchor = new THREE.Object3D();
    this.anchor.position.set(0, -0.78, 0);
    root.add(this.anchor);
    this.scene.add(root);

    this.center = new THREE.Vector3(FAN_POS.x, FAN_POS.y - 0.44, FAN_POS.z);
    this.boxSize = new THREE.Vector3(2.52, 0.56, 2.52);
  }

  update(dt) {
    const step = Math.min(dt, 0.05);
    const on = Boolean(this.settings.state.props.fanOn);
    const target = on ? MAX_SPEED : 0;
    this.speed = damp(this.speed, target, on ? 1.5 : 1.1, step);
    if (!on && this.speed < 0.003) this.speed = 0;
    this.angle = (this.angle + this.speed * step) % (Math.PI * 2);
    this.blades.rotation.y = this.angle;
  }
}
