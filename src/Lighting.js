import * as THREE from 'three';
import { NEON_SIGN, ROOM, SCREEN_GRID, screenPosition } from './constants.js';
import { clamp, lerp, mulberry32 } from './utils/math.js';
import { createNeonTexture, createSoftParticleTexture } from './utils/textures.js';

const HAZE_MAX = 360;
const FOG_BASE = new THREE.Color(0x0a1120);
const COOL_WHITE = new THREE.Color(0xdfe9ff);

/**
 * LED strip, neon sign, fog, soft particle haze, ambient fill and per-screen
 * glow lights. Screen colours arrive through the `media:screenColor` event and
 * are eased slowly so nothing flashes, especially with calm mode on.
 */
export class Lighting {
  constructor({ scene, bus, settings }) {
    this.scene = scene;
    this.bus = bus;
    this.settings = settings;
    this.time = 0;
    this.lowQuality = Boolean(settings.state.accessibility.lowQuality);

    this.ledColor = new THREE.Color(settings.state.lights.ledColor);
    this.neonColor = new THREE.Color(settings.state.lights.neonColor);
    this.ledBaseScalar = 1;
    this.neonBaseScalar = 1;
    this.ledLightBase = 0;
    this.neonLightBase = 0;
    this.screenGlow = settings.state.lights.screenGlow;

    this._buildAmbient();
    this._buildLedStrip();
    this._buildNeonSign();
    this._buildScreenLights();
    this._buildHaze();
    this.apply();

    bus.on('settings:changed', ({ path }) => {
      if (path === '*' || path.startsWith('lights.') || path.startsWith('accessibility.')) {
        this.lowQuality = Boolean(settings.state.accessibility.lowQuality);
        this.apply();
      }
    });

    bus.on('media:screenColor', ({ index, color } = {}) => {
      if (!Number.isInteger(index) || index < 0 || index >= 9 || !color) return;
      const slot = this.screenLights[index];
      if (!slot) return;
      slot.targetColor.setRGB(clamp(color.r ?? 0.4, 0, 1), clamp(color.g ?? 0.4, 0, 1), clamp(color.b ?? 0.5, 0, 1));
      slot.targetColor.lerp(COOL_WHITE, 0.14);
      const lum = 0.2126 * slot.targetColor.r + 0.7152 * slot.targetColor.g + 0.0722 * slot.targetColor.b;
      slot.targetLum = clamp(0.55 + Math.sqrt(lum) * 0.9, 0.55, 1.45);
    });
  }

  _buildAmbient() {
    this.hemi = new THREE.HemisphereLight(0x7386b8, 0x1d1420, 0.62);
    this.scene.add(this.hemi);
    this.ambient = new THREE.AmbientLight(0x4a4568, 0.3);
    this.scene.add(this.ambient);
  }

  _buildLedStrip() {
    const { width: W, depth: D, height: H, halfW, halfD } = ROOM;
    this.ledMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, fog: false });
    const group = new THREE.Group();
    group.name = 'led-strip';
    const y = H - 0.085;
    const add = (w, h, d, x, yy, z) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), this.ledMaterial);
      mesh.position.set(x, yy, z);
      mesh.frustumCulled = false;
      group.add(mesh);
    };
    // Tubes sit just inside the ceiling edge and bloom into a continuous line.
    add(W - 0.34, 0.04, 0.06, 0, y, -halfD + 0.11);
    add(W - 0.34, 0.04, 0.06, 0, y, halfD - 0.11);
    add(0.06, 0.04, D - 0.34, -halfW + 0.11, y, 0);
    add(0.06, 0.04, D - 0.34, halfW - 0.11, y, 0);
    // Dark mounting channels give the strip physical depth.
    const channelMat = new THREE.MeshStandardMaterial({ color: 0x0b0c13, roughness: 0.5, metalness: 0.5 });
    const channelPositions = [
      [W - 0.3, 0.07, 0.11, 0, H - 0.045, -halfD + 0.085],
      [W - 0.3, 0.07, 0.11, 0, H - 0.045, halfD - 0.085],
      [0.11, 0.07, D - 0.3, -halfW + 0.085, H - 0.045, 0],
      [0.11, 0.07, D - 0.3, halfW - 0.085, H - 0.045, 0],
    ];
    for (const [w, h, d, x, yy, z] of channelPositions) {
      const channel = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), channelMat);
      channel.position.set(x, yy, z);
      group.add(channel);
    }
    this.scene.add(group);

    const positions = [
      [-3.9, 4.72, -1.8],
      [3.9, 4.72, -1.8],
      [0, 4.72, 3.6],
    ];
    this.ledLights = positions.map(([x, yy, z]) => {
      const light = new THREE.PointLight(0x3fd8ff, 0, 13, 2);
      light.position.set(x, yy, z);
      this.scene.add(light);
      return light;
    });
  }

  _buildNeonSign() {
    const { position, rotationY, width, height } = NEON_SIGN;
    const group = new THREE.Group();
    group.position.set(position.x, position.y, position.z);
    group.rotation.y = rotationY;

    const boardMat = new THREE.MeshStandardMaterial({ color: 0x0b0a12, roughness: 0.28, metalness: 0.55 });
    const board = new THREE.Mesh(new THREE.BoxGeometry(width + 0.22, height + 0.22, 0.035), boardMat);
    group.add(board);
    const boardEdge = new THREE.Mesh(
      new THREE.BoxGeometry(width + 0.2, height + 0.2, 0.012),
      new THREE.MeshBasicMaterial({ color: 0x141320, toneMapped: false }),
    );
    boardEdge.position.z = 0.022;
    group.add(boardEdge);

    this.neonTexture = createNeonTexture();
    this.neonMaterial = new THREE.MeshBasicMaterial({
      map: this.neonTexture,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      fog: false,
      color: 0xffffff,
    });
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(width, height), this.neonMaterial);
    sign.position.z = 0.032;
    group.add(sign);
    this.scene.add(group);

    this.neonLight = new THREE.PointLight(0xff4fb8, 0, 8, 2);
    this.neonLight.position.set(0, 0, 0.62);
    group.add(this.neonLight);
  }

  _buildScreenLights() {
    this.screenLights = [];
    for (let i = 0; i < 9; i++) {
      const col = i % SCREEN_GRID.cols;
      const row = Math.floor(i / SCREEN_GRID.cols);
      const pos = screenPosition(col, row);
      const light = new THREE.PointLight(0x7ea8ff, 0, 4.4, 2);
      light.position.set(pos.x, pos.y, pos.z + 0.66);
      this.scene.add(light);
      this.screenLights.push({
        light,
        targetColor: new THREE.Color(0.32, 0.42, 0.62),
        color: new THREE.Color(0.32, 0.42, 0.62),
        targetLum: 0.9,
        lum: 0.9,
        phase: i * 1.37,
      });
    }
  }

  _buildHaze() {
    const { halfW, halfD, height } = ROOM;
    const rng = mulberry32(8088);
    const positions = new Float32Array(HAZE_MAX * 3);
    this.hazeData = [];
    for (let i = 0; i < HAZE_MAX; i++) {
      const x = lerp(-halfW + 0.45, halfW - 0.45, rng());
      const y = lerp(0.25, height - 0.3, rng());
      const z = lerp(-halfD + 0.4, halfD - 0.4, rng());
      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;
      this.hazeData.push({
        vx: (rng() - 0.5) * 0.025,
        vy: 0.006 + rng() * 0.012,
        vz: (rng() - 0.5) * 0.022,
        sway: 0.008 + rng() * 0.018,
        phase: rng() * Math.PI * 2,
      });
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.hazeTexture = createSoftParticleTexture(128);
    this.hazeMaterial = new THREE.PointsMaterial({
      map: this.hazeTexture,
      color: 0xa8c4ff,
      size: 0.95,
      transparent: true,
      opacity: 0.1,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
      toneMapped: false,
      fog: false,
    });
    this.haze = new THREE.Points(geometry, this.hazeMaterial);
    this.haze.frustumCulled = false;
    this.haze.renderOrder = 2;
    this.scene.add(this.haze);
  }

  apply() {
    const s = this.settings.state.lights;
    this.ledColor.set(s.ledColor);
    this.neonColor.set(s.neonColor);
    this.screenGlow = s.screenGlow;

    const ledB = clamp(s.ledBrightness, 0, 1);
    this.ledBaseScalar = ledB <= 0.001 ? 0 : 0.25 + ledB * 2.6;
    this.ledMaterial.color.copy(this.ledColor).multiplyScalar(this.ledBaseScalar);
    this.ledLightBase = Math.pow(ledB, 1.25) * 30;
    for (const light of this.ledLights) {
      light.color.copy(this.ledColor);
      light.intensity = this.ledLightBase;
    }

    const neonB = clamp(s.neonBrightness, 0, 1);
    this.neonBaseScalar = neonB <= 0.001 ? 0 : 0.22 + neonB * 2.45;
    this.neonMaterial.color.copy(this.neonColor).multiplyScalar(this.neonBaseScalar);
    this.neonLightBase = Math.pow(neonB, 1.2) * 20;
    this.neonLight.color.copy(this.neonColor);
    this.neonLight.intensity = this.neonLightBase;

    this.applyHaze();
  }

  applyHaze() {
    const haze = clamp(this.settings.state.lights.haze, 0, 1);
    const max = this.lowQuality ? Math.round(HAZE_MAX * 0.4) : HAZE_MAX;
    const density = 0.12 + haze * 0.88;
    const count = Math.min(max, Math.floor(max * density));
    this.haze.geometry.setDrawRange(0, count);
    this.haze.visible = count > 0;
    this.hazeMaterial.opacity = 0.035 + haze * 0.19;
    this.hazeMaterial.size = this.lowQuality ? 0.82 : 0.98;
    this.hazeMaterial.color.copy(this.ledColor).lerp(COOL_WHITE, 0.62);

    this.scene.fog.density = lerp(0.011, 0.052, haze);
    this.scene.fog.color.copy(FOG_BASE).lerp(this.ledColor, 0.12).lerp(this.neonColor, 0.04);
    this.scene.background.copy(FOG_BASE).multiplyScalar(0.55);
  }

  update(dt, elapsed) {
    this.time = elapsed;
    const settings = this.settings.state;
    const calm = settings.accessibility.calmMode;
    const t = elapsed;

    let ledFlicker = 1;
    let neonFlicker = 1;
    if (!calm) {
      ledFlicker = 0.955 + 0.03 * Math.sin(t * 17.3) + 0.012 * Math.sin(t * 31.1 + 1.2);
      const slow = 0.5 + 0.5 * Math.sin(t * 0.83 + 0.4);
      const buzz = Math.pow(slow, 18);
      neonFlicker = 0.97 - buzz * 0.18 + 0.025 * Math.sin(t * 23.0);
    }
    this.ledMaterial.color.copy(this.ledColor).multiplyScalar(this.ledBaseScalar * ledFlicker);
    for (const light of this.ledLights) light.intensity = this.ledLightBase * ledFlicker;
    this.neonMaterial.color.copy(this.neonColor).multiplyScalar(this.neonBaseScalar * neonFlicker);
    this.neonLight.intensity = this.neonLightBase * neonFlicker;

    const glow = this.screenGlow;
    const rate = calm ? 2.1 : 7.5;
    for (const slot of this.screenLights) {
      const k = 1 - Math.exp(-Math.min(dt, 0.05) * rate);
      slot.color.lerp(slot.targetColor, k);
      slot.lum += (slot.targetLum - slot.lum) * k;
      const shimmer = calm ? 1 : 1 + 0.025 * Math.sin(t * 11.0 + slot.phase);
      slot.light.color.copy(slot.color);
      slot.light.intensity = glow * slot.lum * 4.6 * shimmer;
    }

    if (this.haze.visible) {
      const { halfW, halfD, height } = ROOM;
      const pos = this.haze.geometry.attributes.position;
      const arr = pos.array;
      const count = this.haze.geometry.drawRange.count;
      const step = Math.min(dt, 0.05);
      for (let i = 0; i < count; i++) {
        const d = this.hazeData[i];
        const i3 = i * 3;
        arr[i3] += (d.vx + Math.sin(t * 0.12 + d.phase) * d.sway) * step;
        arr[i3 + 1] += (d.vy + Math.sin(t * 0.09 + d.phase * 1.7) * 0.004) * step;
        arr[i3 + 2] += (d.vz + Math.cos(t * 0.1 + d.phase) * d.sway) * step;
        if (arr[i3] > halfW - 0.35) arr[i3] = -halfW + 0.35;
        else if (arr[i3] < -halfW + 0.35) arr[i3] = halfW - 0.35;
        if (arr[i3 + 2] > halfD - 0.35) arr[i3 + 2] = -halfD + 0.35;
        else if (arr[i3 + 2] < -halfD + 0.35) arr[i3 + 2] = halfD - 0.35;
        if (arr[i3 + 1] > height - 0.25) arr[i3 + 1] = 0.25;
      }
      pos.needsUpdate = true;
    }
  }
}
