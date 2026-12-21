import * as THREE from 'three';
import { VAPE_POSITION } from '../constants.js';
import { clamp, damp, lerp, mulberry32 } from '../utils/math.js';
import { createSoftParticleTexture } from '../utils/textures.js';
import { propCylinder } from './common.js';

const COOLDOWN = 3.0;
const INHALE_SECONDS = 1.35;
const CLOUD_LIFE = 8.2;
const UP = new THREE.Vector3(0, 1, 0);

function smoothstep(edge0, edge1, value) {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Decorative vape sitting on the desk next to the keyboard. Pulls are triggered
 * from the icon (or VR head gesture) via the `vape:pull` event: the tip glows
 * warm for the inhale, breathing deepens, then a soft pink-white cloud drifts
 * out from in front of the viewer's mouth and dissolves into the room haze.
 */
export class VapeProp {
  constructor({ scene, bus, settings, audio, cameraRig }) {
    this.scene = scene;
    this.bus = bus;
    this.settings = settings;
    this.audio = audio;
    this.cameraRig = cameraRig;

    this.cooling = 0;
    this.exhaleIn = 0;
    this.pendingCalm = false;
    this.clouds = [];
    this.ledLevel = 0.15;
    this.inhaleGlow = 0;
  }

  init() {
    this.particleTexture = createSoftParticleTexture(128);
    this._build();
    this.bus.on('vape:pull', () => this.trigger());
    return this;
  }

  _build() {
    const root = new THREE.Group();
    root.position.set(VAPE_POSITION.x, VAPE_POSITION.y, VAPE_POSITION.z);
    root.rotation.y = -0.55;
    root.name = 'prop-vape';

    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x9c6f8f, roughness: 0.3, metalness: 0.55 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0xe9c9da, roughness: 0.28, metalness: 0.6 });
    const mouthMat = new THREE.MeshStandardMaterial({ color: 0x1a151c, roughness: 0.62, metalness: 0.2 });

    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.011, 0.062, 6, 16), bodyMat);
    body.position.y = 0.042;
    root.add(body);
    const accent = new THREE.Mesh(new THREE.TorusGeometry(0.0118, 0.0018, 8, 20), trimMat);
    accent.rotation.x = Math.PI / 2;
    accent.position.y = 0.018;
    root.add(accent);
    const mouthpiece = propCylinder(0.0075, 0.0095, 0.028, 16, mouthMat, 0, 0.092, 0);
    root.add(mouthpiece);

    // Tip light ring + point light that warms up during the inhale.
    this.ledMaterial = new THREE.MeshBasicMaterial({ color: 0x552a1a, toneMapped: false, fog: false });
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.0052, 12, 10), this.ledMaterial);
    led.position.set(0, 0.108, 0);
    root.add(led);
    this.tipLight = new THREE.PointLight(0xffb27a, 0, 0.5, 2);
    this.tipLight.position.set(0, 0.125, 0);
    root.add(this.tipLight);

    root.position.y = VAPE_POSITION.y + 0.003;
    this.scene.add(root);
    this.root = root;
    this.tipPosition = new THREE.Vector3(VAPE_POSITION.x, VAPE_POSITION.y + 0.11, VAPE_POSITION.z);
  }

  /** Fire one pull. Returns false while cooling down or when VR hasn't finished settling. */
  trigger() {
    if (this.cooling > 0) return false;
    this.cooling = COOLDOWN;
    const calm = Boolean(this.settings.state.accessibility.calmMode);
    const muted = Boolean(this.settings.state.media.muted);
    const volume = muted ? 0 : clamp(this.settings.state.media.vapeVolume, 0, 1);
    this.audio.playInhale(volume);
    this.inhaleGlow = 1.9;
    this.exhaleIn = INHALE_SECONDS;
    this.pendingCalm = calm;
    this.cameraRig.deepBreath();
    this.bus.emit('vape:triggered', { cooldown: COOLDOWN });
    return true;
  }

  _hazeColor() {
    const hex = this.settings.state.lights.hazeColor || '#ffb3d9';
    const c = new THREE.Color(hex);
    // Soft pink-white so the cloud reads as vapour rather than pure haze colour.
    return c.lerp(new THREE.Color(0xffffff), 0.38);
  }

  _spawnCloud(calm) {
    const base = this.cameraRig.basePosition;
    const yaw = this.cameraRig.yaw;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const rx = -fz;
    const rz = fx;
    // Just in front of and below the eyes: the viewer's mouth.
    const mouth = new THREE.Vector3(base.x + fx * 0.12, base.y - 0.075, base.z + fz * 0.12);

    const count = calm ? 22 : 34;
    const positions = new Float32Array(count * 3);
    const data = [];
    const speed = calm ? 0.55 : 1;
    const rng = mulberry32((Math.floor(performance.now()) % 100000) + 17);
    for (let i = 0; i < count; i++) {
      const a = (rng() + rng() - 1) * 0.06;
      const b = (rng() + rng() - 1) * 0.045;
      const c = (rng() + rng() - 1) * 0.06;
      positions[i * 3] = mouth.x + rx * a + fx * 0.01;
      positions[i * 3 + 1] = mouth.y + b;
      positions[i * 3 + 2] = mouth.z + rz * a + fz * 0.01 + 0;
      const forward = (0.2 + rng() * 0.2) * speed;
      const lateral = (rng() - 0.5) * 0.09 * speed;
      const rise = (0.045 + rng() * 0.055) * (calm ? 0.6 : 1);
      data.push({
        vx: fx * forward + rx * lateral,
        vy: rise,
        vz: fz * forward + rz * lateral,
        phase: rng() * Math.PI * 2,
        swirl: 0.008 + rng() * 0.012,
      });
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const color = this._hazeColor();
    const material = new THREE.PointsMaterial({
      map: this.particleTexture,
      color: new THREE.Color(color.r * 1.25, color.g * 1.25, color.b * 1.25),
      size: calm ? 0.16 : 0.15,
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
      life: calm ? CLOUD_LIFE + 1.2 : CLOUD_LIFE,
      calm,
      opacityMax: calm ? 0.055 : 0.095,
      size0: calm ? 0.15 : 0.13,
      size1: calm ? 0.58 : 0.72,
    });
  }

  update(dt, elapsed) {
    const step = Math.min(dt, 0.05);
    if (this.cooling > 0) this.cooling = Math.max(0, this.cooling - step);
    if (this.inhaleGlow > 0) this.inhaleGlow = Math.max(0, this.inhaleGlow - step * 1.25);
    if (this.exhaleIn > 0) {
      this.exhaleIn -= step;
      if (this.exhaleIn <= 0) {
        this.exhaleIn = 0;
        this._spawnCloud(this.pendingCalm);
      }
    }

    // Tip LED: dim ember at rest, warm glow during the inhale.
    const target = this.inhaleGlow > 0.02 ? 1 : 0.15;
    this.ledLevel = damp(this.ledLevel, target, this.inhaleGlow > 0.02 ? 9 : 2.2, step);
    const g = this.ledLevel;
    this.ledMaterial.color.setRGB(0.32 + g * 2.5, 0.14 + g * 1.25, 0.08 + g * 0.95);
    this.tipLight.intensity = Math.max(0, g - 0.15) * 1.2;

    for (let c = this.clouds.length - 1; c >= 0; c--) {
      const cloud = this.clouds[c];
      cloud.age += step;
      const arr = cloud.geometry.attributes.position.array;
      const dragK = 1 - Math.exp(-0.42 * step);
      const lifeT = cloud.age / cloud.life;
      for (let i = 0; i < cloud.count; i++) {
        const d = cloud.data[i];
        const i3 = i * 3;
        // Forward speed decays while the cloud fans out, rises and blends into the haze.
        d.vx -= d.vx * dragK;
        d.vz -= d.vz * dragK;
        d.vy = lerp(d.vy, 0.03, dragK * 0.8);
        const swirl = Math.sin(elapsed * 0.6 + d.phase + lifeT * 2.4) * d.swirl * step;
        arr[i3] += d.vx * step + swirl;
        arr[i3 + 1] += d.vy * step + Math.sin(elapsed * 0.45 + d.phase * 1.6) * d.swirl * 0.5 * step;
        arr[i3 + 2] += d.vz * step + swirl * 0.6;
      }
      cloud.geometry.attributes.position.needsUpdate = true;

      const t = cloud.age / cloud.life;
      const fadeIn = smoothstep(0, 0.08, t);
      const fadeOut = 1 - smoothstep(0.42, 1, t);
      cloud.material.opacity = cloud.opacityMax * fadeIn * fadeOut;
      cloud.material.size = lerp(cloud.size0, cloud.size1, Math.min(1, Math.pow(t, 0.7) * 1.1));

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
