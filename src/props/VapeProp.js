import * as THREE from 'three';
import { clamp, damp, lerp } from '../utils/math.js';
import { createSoftParticleTexture } from '../utils/textures.js';
import { hitBox, propCylinder } from './common.js';

const COOLDOWN = 3.4;
const TABLE_POS = new THREE.Vector3(2.3, 0, -2.6);
const TABLE_TOP = 0.7025;

function smoothstep(edge0, edge1, value) {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Vape on a small side table. Activating it plays a soft synthesized inhale,
 * glides the camera toward it (unless calm mode is on), and releases a gentle
 * vapour cloud that expands, drifts and dissolves into the room haze.
 */
export class VapeProp {
  constructor({ scene, bus, settings, audio, cameraRig }) {
    this.scene = scene;
    this.bus = bus;
    this.settings = settings;
    this.audio = audio;
    this.cameraRig = cameraRig;

    this.cooling = 0;
    this.clouds = [];
    this.ledLevel = 0.28;
    this.inhaleGlow = 0;
    this._tmp = new THREE.Vector3();
    this.focusPoint = new THREE.Vector3(TABLE_POS.x, 0.94, TABLE_POS.z);
  }

  init() {
    this.particleTexture = createSoftParticleTexture(128);
    this._build();
    this.bus.emit('interactable:register', {
      id: 'prop-vape',
      kind: 'prop',
      index: 0,
      title: 'Vape',
      help: 'Tap the vape on the side table for a slow exhale. Double-tap a screen to lean in instead.',
      anchor: this.anchor,
      hitObjects: [this.hit],
      highlightObject: this.hit,
      highlightPad: 0.02,
      getLabel: () => (this.cooling > 0.15 ? 'Vape · settling…' : 'Vape · tap for a slow exhale'),
      onActivate: () => this._activate(),
    });
    return this;
  }

  _build() {
    const root = new THREE.Group();
    root.position.copy(TABLE_POS);
    root.name = 'prop-vape-table';

    const tableTopMat = new THREE.MeshStandardMaterial({ color: 0x3a2c25, roughness: 0.48, metalness: 0.22 });
    const tableMetalMat = new THREE.MeshStandardMaterial({ color: 0x17171d, roughness: 0.36, metalness: 0.8 });
    const top = propCylinder(0.4, 0.4, 0.045, 40, tableTopMat, 0, 0.68, 0);
    const stem = propCylinder(0.038, 0.05, 0.64, 20, tableMetalMat, 0, 0.34, 0);
    const base = propCylinder(0.21, 0.23, 0.03, 36, tableMetalMat, 0, 0.015, 0);
    root.add(top, stem, base);

    const vape = new THREE.Group();
    vape.position.set(0, TABLE_TOP, 0.02);
    vape.rotation.set(0.05, 0.5, -0.13);
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x2a2f3f, roughness: 0.26, metalness: 0.78 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0xb08c55, roughness: 0.3, metalness: 0.85 });
    const mouthMat = new THREE.MeshStandardMaterial({ color: 0x101116, roughness: 0.62, metalness: 0.2 });
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.023, 0.108, 6, 18), bodyMat);
    body.position.y = 0.077;
    const accent = new THREE.Mesh(new THREE.TorusGeometry(0.0238, 0.0038, 8, 24), trimMat);
    accent.rotation.x = Math.PI / 2;
    accent.position.y = 0.028;
    const mouthpiece = propCylinder(0.016, 0.019, 0.05, 18, mouthMat, 0, 0.166, 0);
    const mouth = new THREE.Object3D();
    mouth.position.set(0, 0.2, 0);
    vape.add(body, accent, mouthpiece, mouth);

    this.ledMaterial = new THREE.MeshBasicMaterial({ color: 0x7dffd9, toneMapped: false });
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.0065, 12, 10), this.ledMaterial);
    led.position.set(0, 0.044, 0.0235);
    vape.add(led);
    root.add(vape);

    this.mouth = mouth;
    this.hit = hitBox(0.32, 0.34, 0.32, 0, TABLE_TOP + 0.1, 0.02);
    root.add(this.hit);

    this.anchor = new THREE.Object3D();
    this.anchor.position.set(0, 1.28, 0.02);
    root.add(this.anchor);
    this.scene.add(root);
  }

  _activate() {
    if (this.cooling > 0) return;
    this.cooling = COOLDOWN;
    const calm = Boolean(this.settings.state.accessibility.calmMode);
    const volume = clamp(this.settings.state.media.vapeVolume, 0, 1);
    this.audio.playInhale(volume);
    this.inhaleGlow = 1.9;
    if (!calm && this.cameraRig.enabled) {
      this.cameraRig.peekAt(this.focusPoint, { fovScale: 0.95, distance: 0.12, hold: 2.4 });
    }
    this._spawnCloud(calm);
  }

  _spawnCloud(calm) {
    this.mouth.getWorldPosition(this._tmp);
    const mouthPos = this._tmp.clone();
    const base = this.cameraRig.basePosition;
    const dx = base.x - mouthPos.x;
    const dz = base.z - mouthPos.z;
    const dist = Math.max(0.001, Math.hypot(dx, dz));
    const fx = dx / dist;
    const fz = dz / dist;
    const rx = -fz;
    const rz = fx;

    const count = calm ? 24 : 34;
    const positions = new Float32Array(count * 3);
    const data = [];
    const speed = calm ? 0.45 : 1;
    const rng = Math.random;
    for (let i = 0; i < count; i++) {
      const a = (rng() + rng() - 1) * 0.075;
      const b = (rng() + rng() - 1) * 0.075;
      const c = (rng() + rng() - 1) * 0.055;
      positions[i * 3] = mouthPos.x + a;
      positions[i * 3 + 1] = mouthPos.y + 0.02 + c;
      positions[i * 3 + 2] = mouthPos.z + b;
      const forward = (0.075 + rng() * 0.115) * speed;
      const lateral = (rng() - 0.5) * 0.1 * speed;
      data.push({
        vx: fx * forward + rx * lateral,
        vy: (0.045 + rng() * 0.065) * (calm ? 0.55 : 1),
        vz: fz * forward + rz * lateral,
        phase: rng() * Math.PI * 2,
        sway: (0.008 + rng() * 0.014) * speed,
      });
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const material = new THREE.PointsMaterial({
      map: this.particleTexture,
      color: 0xcfe2fa,
      size: calm ? 0.5 : 0.46,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
      toneMapped: false,
      fog: false,
    });
    const points = new THREE.Points(geometry, material);
    points.frustumCulled = false;
    points.renderOrder = 4;
    this.scene.add(points);
    this.clouds.push({
      points,
      geometry,
      material,
      data,
      count,
      age: 0,
      life: calm ? 9.5 : 7.8,
      calm,
      opacityMax: calm ? 0.07 : 0.115,
      size0: calm ? 0.46 : 0.4,
      size1: calm ? 0.82 : 0.96,
    });
  }

  update(dt, elapsed) {
    const step = Math.min(dt, 0.05);
    if (this.cooling > 0) this.cooling = Math.max(0, this.cooling - step);
    if (this.inhaleGlow > 0) this.inhaleGlow = Math.max(0, this.inhaleGlow - step);

    const ledTarget = this.inhaleGlow > 0 ? 1 : 0.28;
    this.ledLevel = damp(this.ledLevel, ledTarget, 2.4, step);
    this.ledMaterial.color.setRGB(0.49 * (0.35 + this.ledLevel * 1.5), 1.0 * (0.35 + this.ledLevel * 1.25), 0.85 * (0.35 + this.ledLevel * 1.25));

    for (let c = this.clouds.length - 1; c >= 0; c--) {
      const cloud = this.clouds[c];
      cloud.age += step;
      const arr = cloud.geometry.attributes.position.array;
      const rise = (cloud.calm ? 0.004 : 0.009) * step;
      for (let i = 0; i < cloud.count; i++) {
        const d = cloud.data[i];
        const i3 = i * 3;
        d.vy += rise;
        const sway = Math.sin(elapsed * 0.42 + d.phase) * d.sway * step;
        arr[i3] += d.vx * step + sway;
        arr[i3 + 1] += d.vy * step + Math.sin(elapsed * 0.33 + d.phase * 1.6) * d.sway * 0.45 * step;
        arr[i3 + 2] += d.vz * step + Math.cos(elapsed * 0.37 + d.phase) * d.sway * step;
        d.vx *= 1 - 0.09 * step;
        d.vz *= 1 - 0.09 * step;
      }
      cloud.geometry.attributes.position.needsUpdate = true;

      const t = cloud.age / cloud.life;
      const fadeIn = smoothstep(0, 0.12, t);
      const fadeOut = 1 - smoothstep(0.55, 1, t);
      cloud.material.opacity = cloud.opacityMax * fadeIn * fadeOut;
      cloud.material.size = lerp(cloud.size0, cloud.size1, Math.min(1, t * 1.15));

      if (cloud.age >= cloud.life) {
        this.scene.remove(cloud.points);
        cloud.geometry.dispose();
        cloud.material.dispose();
        this.clouds.splice(c, 1);
      }
    }
  }

  dispose() {
    for (const cloud of this.clouds) {
      this.scene.remove(cloud.points);
      cloud.geometry.dispose();
      cloud.material.dispose();
    }
    this.clouds = [];
    this.particleTexture?.dispose();
  }
}
