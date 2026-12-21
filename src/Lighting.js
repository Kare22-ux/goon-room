import * as THREE from 'three';
import { DESK, FAIRY_LIGHTS, NEON_SIGN, ROOM, SCREENS } from './constants.js';
import { clamp, lerp, mulberry32 } from './utils/math.js';
import { createNeonTexture, createSoftParticleTexture } from './utils/textures.js';

const HAZE_MAX = 330;
const HAZE_LOW = 120;
const FOG_BASE = new THREE.Color(0x150c14);
const WARM_FAIRY = new THREE.Color(0xffc98a);
const LOW_QUALITY_SCREEN_LIGHTS = new Set([2, 3, 5]);

const HAZE_VERTEX = /* glsl */ `
  attribute float aAlpha;
  attribute float aSize;
  attribute vec3 aColor;
  uniform float uScale;
  uniform float uSizeMul;
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vAlpha = aAlpha;
    vColor = aColor;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * uSizeMul * uScale / max(0.25, -mv.z);
    gl_Position = projectionMatrix * mv;
  }
`;

const HAZE_FRAGMENT = /* glsl */ `
  uniform sampler2D uMap;
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    if (vAlpha <= 0.0005) discard;
    vec4 tex = texture2D(uMap, gl_PointCoord);
    gl_FragColor = vec4(vColor * tex.rgb, tex.a * vAlpha);
  }
`;

/**
 * Pink LED strips (ceiling line + under the desk), warm fairy lights, soft pink
 * neon sign, dim ambient fill, per-screen glow lights and the drifting pink haze.
 * Screen colours arrive through `media:screenColor` and ease slowly so nothing
 * flashes; calm mode keeps everything steady and low quality trims the counts.
 */
export class Lighting {
  constructor({ scene, bus, settings, renderer }) {
    this.scene = scene;
    this.bus = bus;
    this.settings = settings;
    this.renderer = renderer;
    this.time = 0;
    this.lowQuality = Boolean(settings.state.accessibility.lowQuality);

    this.ledColor = new THREE.Color(settings.state.lights.ledColor);
    this.neonColor = new THREE.Color(settings.state.lights.neonColor);
    this.hazeColor = new THREE.Color(settings.state.lights.hazeColor);
    this.ledBaseScalar = 1;
    this.neonBaseScalar = 1;
    this.ledCeilBase = 0;
    this.ledDeskBase = 0;
    this.neonLightBase = 0;
    this.screenGlow = settings.state.lights.screenGlow;
    this._hazeColorTimer = 0;

    this._buildAmbient();
    this._buildLedStrips();
    this._buildNeonSign();
    this._buildFairyLights();
    this._buildScreenLights();
    this._buildHaze();
    this.apply();

    bus.on('settings:changed', ({ path }) => {
      if (path === '*' || path.startsWith('lights.') || path.startsWith('accessibility.')) {
        const low = Boolean(settings.state.accessibility.lowQuality);
        const lowChanged = low !== this.lowQuality;
        this.lowQuality = low;
        this.apply();
        if (lowChanged) this._updateHazeCount();
      }
    });

    bus.on('media:screenColor', ({ index, color, power } = {}) => {
      if (!Number.isInteger(index) || index < 0 || index >= SCREENS.length) return;
      const slot = this.screenLights[index];
      if (!slot || !color) return;
      const on = power !== false;
      slot.targetColor.setRGB(clamp(color.r ?? 0.4, 0, 1), clamp(color.g ?? 0.4, 0, 1), clamp(color.b ?? 0.5, 0, 1));
      slot.targetColor.lerp(WARM_FAIRY, 0.06);
      const lum = 0.2126 * slot.targetColor.r + 0.7152 * slot.targetColor.g + 0.0722 * slot.targetColor.b;
      slot.targetLum = on ? clamp(0.55 + Math.sqrt(lum) * 0.95, 0.55, 1.5) : 0;
    });

    bus.on('scene:resize', () => this._updateHazeScale());
  }

  _buildAmbient() {
    this.hemi = new THREE.HemisphereLight(0x8a6280, 0x221018, 0.42);
    this.scene.add(this.hemi);
    this.ambient = new THREE.AmbientLight(0x4a2c44, 0.34);
    this.scene.add(this.ambient);
  }

  _buildLedStrips() {
    const { width: W, depth: D, height: H, halfW, halfD } = ROOM;
    this.ledMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, fog: false });
    const group = new THREE.Group();
    group.name = 'led-strip';
    const add = (w, h, d, x, y, z) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), this.ledMaterial);
      mesh.position.set(x, y, z);
      mesh.frustumCulled = false;
      group.add(mesh);
    };

    // Ceiling line along all four walls, tucked into dark channels.
    const cy = H - 0.07;
    const inset = 0.045;
    const t = 0.03;
    add(W - inset * 2, t, t, 0, cy, -halfD + inset);
    add(W - inset * 2, t, t, 0, cy, halfD - inset);
    add(t, t, D - inset * 2, -halfW + inset, cy, 0);
    add(t, t, D - inset * 2, halfW - inset, cy, 0);

    const channelMat = new THREE.MeshStandardMaterial({ color: 0x140d13, roughness: 0.5, metalness: 0.4 });
    const cw = 0.045;
    const channels = [
      [W - inset * 2, cw, cw, 0, cy + 0.004, -halfD + inset - 0.012],
      [W - inset * 2, cw, cw, 0, cy + 0.004, halfD - inset + 0.012],
      [cw, cw, D - inset * 2, -halfW + inset - 0.012, cy + 0.004, 0],
      [cw, cw, D - inset * 2, halfW - inset + 0.012, cy + 0.004, 0],
    ];
    for (const [w, h, d, x, y, z] of channels) {
      const channel = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), channelMat);
      channel.position.set(x, y, z);
      group.add(channel);
    }

    // Under-desk strip along the desk front edge.
    this.deskStrip = new THREE.Mesh(new THREE.BoxGeometry(DESK.width - 0.12, 0.022, 0.022), this.ledMaterial);
    this.deskStrip.position.set(0, DESK.top - 0.07, DESK.frontZ - 0.018);
    group.add(this.deskStrip);
    const deskChannel = new THREE.Mesh(new THREE.BoxGeometry(DESK.width - 0.1, 0.036, 0.03), channelMat);
    deskChannel.position.set(0, DESK.top - 0.07, DESK.frontZ - 0.006);
    group.add(deskChannel);

    this.scene.add(group);

    // Cheap fill lights: two ceiling, two under-desk.
    this.ledCeilLights = [
      [-0.55, 2.32, -1.2],
      [0.55, 2.32, 1.0],
    ].map(([x, y, z]) => {
      const light = new THREE.PointLight(0xff4fb8, 0, 6.5, 2);
      light.position.set(x, y, z);
      this.scene.add(light);
      return light;
    });
    this.ledDeskLights = [
      [-0.58, DESK.top - 0.12, DESK.frontZ + 0.02],
      [0.58, DESK.top - 0.12, DESK.frontZ + 0.02],
    ].map(([x, y, z]) => {
      const light = new THREE.PointLight(0xff4fb8, 0, 2.6, 2);
      light.position.set(x, y, z);
      this.scene.add(light);
      return light;
    });
  }

  _buildNeonSign() {
    const { position, rotationY, width, height } = NEON_SIGN;
    const group = new THREE.Group();
    group.position.set(position.x, position.y, position.z);
    group.rotation.y = rotationY;
    group.name = 'neon-sign';

    const boardMat = new THREE.MeshStandardMaterial({ color: 0x1d141c, roughness: 0.34, metalness: 0.4 });
    const board = new THREE.Mesh(new THREE.BoxGeometry(width + 0.16, height + 0.16, 0.028), boardMat);
    group.add(board);
    const boardEdge = new THREE.Mesh(
      new THREE.BoxGeometry(width + 0.14, height + 0.14, 0.01),
      new THREE.MeshBasicMaterial({ color: 0x2a1a26, toneMapped: false }),
    );
    boardEdge.position.z = 0.018;
    group.add(boardEdge);

    // Soft pink backing bloom behind the lettering.
    const glowMat = new THREE.MeshBasicMaterial({
      color: 0xff7ac6,
      transparent: true,
      opacity: 0.16,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    });
    this.neonGlowMat = glowMat;
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(width + 0.1, height + 0.1), glowMat);
    glow.position.z = 0.026;
    group.add(glow);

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

    this.neonLight = new THREE.PointLight(0xff8ad1, 0, 4.6, 2);
    this.neonLight.position.set(-0.35, -0.05, 0.55);
    group.add(this.neonLight);
  }

  _buildFairyLights() {
    const { wallZ, hookY, sag, hooks, bulbCount } = FAIRY_LIGHTS;
    const group = new THREE.Group();
    group.name = 'fairy-lights';

    const curveY = (x) => {
      for (let i = 0; i < hooks.length - 1; i++) {
        if (x >= hooks[i] && x <= hooks[i + 1]) {
          const u = (x - hooks[i]) / (hooks[i + 1] - hooks[i]);
          return hookY - sag * 4 * u * (1 - u);
        }
      }
      return hookY;
    };

    // Wire.
    const wirePts = [];
    const wireSpan = hooks[hooks.length - 1] - hooks[0];
    for (let i = 0; i <= 80; i++) {
      const x = hooks[0] + (wireSpan * i) / 80;
      wirePts.push(new THREE.Vector3(x, curveY(x), wallZ + 0.022));
    }
    const wire = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(wirePts),
      new THREE.LineBasicMaterial({ color: 0x3a2a30, transparent: true, opacity: 0.85 }),
    );
    group.add(wire);

    // Bulbs.
    const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, fog: false });
    this.fairyBulbMat = bulbMat;
    const bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.013, 8, 6), bulbMat, bulbCount);
    const dummy = new THREE.Object3D();
    const rng = mulberry32(3113);
    this.fairySeeds = [];
    for (let i = 0; i < bulbCount; i++) {
      const u = (i + 0.5) / bulbCount;
      const x = hooks[0] + wireSpan * u;
      const y = curveY(x) - 0.018 - rng() * 0.01;
      dummy.position.set(x, y, wallZ + 0.03 + rng() * 0.008);
      const s = 0.85 + rng() * 0.35;
      dummy.scale.setScalar(s);
      dummy.updateMatrix();
      bulbs.setMatrixAt(i, dummy.matrix);
      this.fairySeeds.push(rng() * Math.PI * 2);
    }
    bulbs.instanceMatrix.needsUpdate = true;
    bulbs.frustumCulled = false;
    group.add(bulbs);
    this.fairyBulbs = bulbs;

    // Small hooks on the wall.
    const hookMat = new THREE.MeshStandardMaterial({ color: 0x3a3038, roughness: 0.4, metalness: 0.7 });
    for (const hx of hooks) {
      const hook = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 6), hookMat);
      hook.position.set(hx, hookY + 0.005, wallZ + 0.024);
      group.add(hook);
    }

    this.scene.add(group);

    // Two warm fill lights along the string.
    this.fairyLights = [
      [-1.0, hookY - 0.16, wallZ + 0.22],
      [1.0, hookY - 0.16, wallZ + 0.22],
    ].map(([x, y, z]) => {
      const light = new THREE.PointLight(0xffc98a, 0, 2.8, 2);
      light.position.set(x, y, z);
      this.scene.add(light);
      return light;
    });
  }

  _buildScreenLights() {
    this.screenLights = [];
    for (let i = 0; i < SCREENS.length; i++) {
      const s = SCREENS[i];
      const ry = s.rotation.y || 0;
      const nx = Math.sin(ry);
      const nz = Math.cos(ry);
      const light = new THREE.PointLight(0xffa8d8, 0, 2.5, 2);
      // Sit a little in front of the picture so it washes the desk and the viewer's feet.
      light.position.set(s.position.x + nx * 0.2, s.position.y - 0.03, s.position.z + nz * 0.2);
      light.visible = !this.lowQuality || LOW_QUALITY_SCREEN_LIGHTS.has(i);
      this.scene.add(light);
      this.screenLights.push({
        light,
        index: i,
        position: light.position,
        targetColor: new THREE.Color(0.55, 0.42, 0.56),
        color: new THREE.Color(0.55, 0.42, 0.56),
        targetLum: 0.85,
        lum: 0.85,
        phase: i * 1.37,
      });
    }
  }

  _buildHaze() {
    const { halfW, halfD, height } = ROOM;
    const rng = mulberry32(8088);
    const base = [];
    const sizes = new Float32Array(HAZE_MAX);
    const alphas = new Float32Array(HAZE_MAX);
    for (let i = 0; i < HAZE_MAX; i++) {
      const tier = i / HAZE_MAX;
      let x, y, z, size;
      if (tier < 0.5) {
        // Ceiling band: thicker near the LED line around the walls.
        const onXWall = rng() > 0.5;
        if (onXWall) {
          x = (rng() > 0.5 ? 1 : -1) * lerp(halfW - 0.75, halfW - 0.2, rng());
          z = lerp(-halfD + 0.3, halfD - 0.3, rng());
        } else {
          x = lerp(-halfW + 0.3, halfW - 0.3, rng());
          z = (rng() > 0.5 ? 1 : -1) * lerp(halfD - 0.75, halfD - 0.2, rng());
        }
        y = lerp(1.86, height - 0.14, rng());
        size = 0.8 + rng() * 0.55;
      } else if (tier < 0.86) {
        // Mid room.
        x = lerp(-halfW + 0.4, halfW - 0.4, rng());
        y = lerp(0.95, 1.95, rng());
        z = lerp(-halfD + 0.4, halfD - 0.4, rng());
        size = 0.75 + rng() * 0.5;
      } else {
        // Around the desk edge LED strip, tucked below the knee line so the
        // default forward view is not veiled by nearby additive sprites.
        x = lerp(-1.05, 1.05, rng());
        y = lerp(0.42, 0.72, rng());
        z = lerp(-2.15, -1.72, rng());
        size = 0.36 + rng() * 0.24;
      }
      base.push(x, y, z);
      sizes[i] = size;
      alphas[i] = tier >= 0.86 ? 0.03 + rng() * 0.045 : 0.03 + rng() * 0.09;
    }

    this.hazeBase = new Float32Array(base);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(base), 3));
    geometry.setAttribute('aAlpha', new THREE.BufferAttribute(new Float32Array(HAZE_MAX), 1));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geometry.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(HAZE_MAX * 3), 3));
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, height / 2, 0), 6);

    this.hazeSeeds = [];
    for (let i = 0; i < HAZE_MAX; i++) {
      this.hazeSeeds.push({
        baseAlpha: alphas[i],
        fadePeriod: 11 + rng() * 9,
        fadePhase: rng(),
        ax: 0.1 + rng() * 0.22,
        ay: 0.06 + rng() * 0.12,
        az: 0.1 + rng() * 0.2,
        wx: 0.05 + rng() * 0.11,
        wy: 0.04 + rng() * 0.08,
        wz: 0.05 + rng() * 0.1,
        px: rng() * Math.PI * 2,
        py: rng() * Math.PI * 2,
        pz: rng() * Math.PI * 2,
      });
    }

    this.hazeTexture = createSoftParticleTexture(128);
    this.hazeMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: this.hazeTexture },
        uScale: { value: 900 },
        uSizeMul: { value: 1 },
      },
      vertexShader: HAZE_VERTEX,
      fragmentShader: HAZE_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      fog: false,
    });
    this.haze = new THREE.Points(geometry, this.hazeMaterial);
    this.haze.frustumCulled = false;
    this.haze.renderOrder = 3;
    this.scene.add(this.haze);
    this._updateHazeScale();
  }

  _updateHazeScale() {
    const h = (this.renderer?.domElement?.height || window.innerHeight || 900);
    const fov = 62;
    this.hazeMaterial.uniforms.uScale.value = (h * 0.5) / Math.tan((fov * Math.PI) / 360);
  }

  _updateHazeCount() {
    const haze = clamp(this.settings.state.lights.haze, 0, 1);
    const max = this.lowQuality ? HAZE_LOW : HAZE_MAX;
    this.hazeMaterial.uniforms.uSizeMul.value = this.lowQuality ? 0.72 : 1;
    const density = haze <= 0.001 ? 0 : 0.22 + haze * 0.78;
    const count = Math.floor(max * density);
    this.haze.geometry.setDrawRange(0, count);
    this.haze.visible = count > 0;
  }

  apply() {
    const s = this.settings.state.lights;
    this.ledColor.set(s.ledColor);
    this.neonColor.set(s.neonColor);
    this.hazeColor.set(s.hazeColor);
    this.screenGlow = s.screenGlow;

    const ledB = clamp(s.ledBrightness, 0, 1);
    this.ledBaseScalar = ledB <= 0.001 ? 0 : 0.25 + ledB * 3.1;
    this.ledMaterial.color.copy(this.ledColor).multiplyScalar(this.ledBaseScalar);
    this.ledCeilBase = Math.pow(ledB, 1.2) * 5.4;
    this.ledDeskBase = Math.pow(ledB, 1.2) * 3.4;
    for (const light of this.ledCeilLights) {
      light.color.copy(this.ledColor);
      light.intensity = this.ledCeilBase;
      light.visible = ledB > 0.001;
    }
    for (const light of this.ledDeskLights) {
      light.color.copy(this.ledColor);
      light.intensity = this.ledDeskBase;
      light.visible = ledB > 0.001;
    }

    const neonB = clamp(s.neonBrightness, 0, 1);
    this.neonBaseScalar = neonB <= 0.001 ? 0 : 0.22 + neonB * 2.9;
    this.neonMaterial.color.copy(this.neonColor).multiplyScalar(this.neonBaseScalar);
    this.neonGlowMat.color.copy(this.neonColor);
    this.neonGlowMat.opacity = 0.05 + neonB * 0.19;
    this.neonLightBase = Math.pow(neonB, 1.2) * 5.2;
    this.neonLight.color.copy(this.neonColor);
    this.neonLight.intensity = this.neonLightBase;

    // Low quality keeps only one ceiling and one under-desk LED light.
    if (this.ledCeilLights[1]) this.ledCeilLights[1].visible = !this.lowQuality && ledB > 0.001;
    if (this.ledDeskLights[1]) this.ledDeskLights[1].visible = !this.lowQuality && ledB > 0.001;
    for (const slot of this.screenLights) {
      slot.light.visible = !this.lowQuality || LOW_QUALITY_SCREEN_LIGHTS.has(slot.index);
    }

    this.applyHaze();
  }

  applyHaze() {
    const s = this.settings.state.lights;
    const haze = clamp(s.haze, 0, 1);
    this._updateHazeCount();
    this.hazeMaterial.uniforms.uMap.value = this.hazeTexture;
    this._hazeTimer = 0;
    this._updateHazeColors();

    this.scene.fog.density = lerp(0.02, 0.06, haze);
    this.scene.fog.color.copy(FOG_BASE).lerp(this.hazeColor, 0.12 + haze * 0.08);
    this.scene.background.copy(FOG_BASE).multiplyScalar(0.6);
  }

  _updateHazeColors() {
    const n = this.lowQuality ? HAZE_LOW : HAZE_MAX;
    const colors = this.haze.geometry.attributes.aColor.array;
    const hazeAmount = clamp(this.settings.state.lights.haze, 0, 1);
    const baseCol = this.hazeColor;
    // Tint sources: LED ceiling line, neon sign, warm fairy lights, strongest screen.
    const sources = [
      { x: 0, y: 2.45, z: -2.05, col: this.ledColor, w: 0.9 },
      { x: NEON_SIGN.position.x, y: NEON_SIGN.position.y, z: NEON_SIGN.position.z, col: this.neonColor, w: 0.8 },
      { x: 0, y: FAIRY_LIGHTS.hookY - 0.1, z: FAIRY_LIGHTS.wallZ + 0.1, col: WARM_FAIRY, w: 0.5 },
    ];
    let best = this.screenLights[3];
    let bestLum = -1;
    for (const slot of this.screenLights) {
      if (slot.lum * (slot.light.visible ? 1 : 0.4) > bestLum) {
        bestLum = slot.lum;
        best = slot;
      }
    }
    if (best) sources.push({ x: best.position.x, y: best.position.y, z: best.position.z, col: best.color, w: 0.85 });

    const gain = 0.55 + hazeAmount * 1.3;
    for (let i = 0; i < n; i++) {
      const bx = this.hazeBase[i * 3];
      const by = this.hazeBase[i * 3 + 1];
      const bz = this.hazeBase[i * 3 + 2];
      let wr = 0;
      let wg = 0;
      let wb = 0;
      let ws = 0;
      for (const src of sources) {
        const dx = bx - src.x;
        const dy = by - src.y;
        const dz = bz - src.z;
        const w = src.w / (dx * dx + dy * dy + dz * dz + 0.35);
        wr += src.col.r * w;
        wg += src.col.g * w;
        wb += src.col.b * w;
        ws += w;
      }
      const tr = ws > 0 ? wr / ws : baseCol.r;
      const tg = ws > 0 ? wg / ws : baseCol.g;
      const tb = ws > 0 ? wb / ws : baseCol.b;
      // Base haze colour dominates; light sources tint it softly.
      colors[i * 3] = lerp(baseCol.r, tr, 0.5) * gain;
      colors[i * 3 + 1] = lerp(baseCol.g, tg, 0.5) * gain;
      colors[i * 3 + 2] = lerp(baseCol.b, tb, 0.5) * gain;
    }
    this.haze.geometry.attributes.aColor.needsUpdate = true;
  }

  update(dt, elapsed) {
    this.time = elapsed;
    const settings = this.settings.state;
    const calm = settings.accessibility.calmMode;
    const t = elapsed;
    const step = Math.min(dt, 0.05);

    // LED and neon keep a steady level; when calm mode is on there is no flicker at all.
    let ledFlicker = 1;
    let neonFlicker = 1;
    if (!calm) {
      ledFlicker = 0.97 + 0.018 * Math.sin(t * 0.9 + 0.3) + 0.008 * Math.sin(t * 1.7 + 1.1);
      neonFlicker = 0.965 + 0.02 * Math.sin(t * 0.7 + 1.4) + 0.01 * Math.sin(t * 1.9 + 0.2);
    }
    this.ledMaterial.color.copy(this.ledColor).multiplyScalar(this.ledBaseScalar * ledFlicker);
    for (const light of this.ledCeilLights) light.intensity = this.ledCeilBase * ledFlicker;
    for (const light of this.ledDeskLights) light.intensity = this.ledDeskBase * ledFlicker;
    this.neonMaterial.color.copy(this.neonColor).multiplyScalar(this.neonBaseScalar * neonFlicker);
    this.neonGlowMat.opacity = (0.05 + clamp(settings.lights.neonBrightness, 0, 1) * 0.19) * neonFlicker;
    this.neonLight.intensity = this.neonLightBase * neonFlicker;
    this.fairyBulbMat.color.copy(WARM_FAIRY).multiplyScalar(calm ? 2.1 : 2.1 + 0.12 * Math.sin(t * 1.3));

    const glow = this.screenGlow;
    const rate = calm ? 2.2 : 6.5;
    for (const slot of this.screenLights) {
      const k = 1 - Math.exp(-step * rate);
      slot.color.lerp(slot.targetColor, k);
      slot.lum += (slot.targetLum - slot.lum) * k;
      const shimmer = calm ? 1 : 1 + 0.02 * Math.sin(t * 0.8 + slot.phase);
      slot.light.color.copy(slot.color);
      slot.light.intensity = glow * slot.lum * 1.45 * shimmer;
    }

    if (this.haze.visible) {
      const count = this.haze.geometry.drawRange.count;
      const pos = this.haze.geometry.attributes.position;
      const alpha = this.haze.geometry.attributes.aAlpha;
      const arr = pos.array;
      const alphaArr = alpha.array;
      const hazeAmount = clamp(settings.lights.haze, 0, 1);
      // Slow steady drift in calm mode; a touch livelier otherwise.
      const speed = calm ? 0.5 : 1;
      const twoPi = Math.PI * 2;
      for (let i = 0; i < count; i++) {
        const d = this.hazeSeeds[i];
        const i3 = i * 3;
        const bx = this.hazeBase[i3];
        const by = this.hazeBase[i3 + 1];
        const bz = this.hazeBase[i3 + 2];
        const tx = t * speed;
        arr[i3] = bx + d.ax * (Math.sin(tx * d.wx + d.px) + 0.45 * Math.sin(tx * d.wx * 2.13 + d.pz));
        arr[i3 + 1] = by + d.ay * (Math.sin(tx * d.wy + d.py) + 0.4 * Math.sin(tx * d.wy * 1.7 + d.px));
        arr[i3 + 2] = bz + d.az * (Math.sin(tx * d.wz + d.pz) + 0.45 * Math.sin(tx * d.wz * 1.9 + d.py));
        // Smooth fade in/out over each sprite's lifetime.
        const cycle = (t / d.fadePeriod + d.fadePhase) % 1;
        const fade = 0.5 - 0.5 * Math.cos(twoPi * cycle);
        alphaArr[i] = d.baseAlpha * fade * (0.55 + hazeAmount * 1.3);
      }
      pos.needsUpdate = true;
      alpha.needsUpdate = true;

      if (this.lowQuality) {
        // No colour animation on low quality; refresh rarely.
        this._hazeColorTimer -= step;
        if (this._hazeColorTimer <= 0) {
          this._hazeColorTimer = 1.2;
          this._updateHazeColors();
        }
      } else {
        this._updateHazeColors();
      }
    }
  }
}
