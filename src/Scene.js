import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import {
  CAMERA_BASE,
  CAMERA_BASE_FOV,
  DOOR,
  ROOM,
  SHELF,
} from './constants.js';
import { createRugTexture, createWoodFloorTexture } from './utils/textures.js';
import { mulberry32 } from './utils/math.js';
import { DeskScene } from './DeskScene.js';

function box(w, h, d, material, x, y, z, rx = 0, ry = 0, rz = 0) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  mesh.rotation.set(rx, ry, rz);
  return mesh;
}

const FinishShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uVignette: { value: 0.34 },
    uGrain: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uVignette;
    uniform float uGrain;
    varying vec2 vUv;
    float hash(vec2 p) {
      p = fract(p * vec2(443.897, 441.423));
      p += dot(p, p.yx + 19.19);
      return fract((p.x + p.y) * p.x);
    }
    void main() {
      vec4 color = texture2D(tDiffuse, vUv);
      vec2 p = vUv * 2.0 - 1.0;
      float d = length(p * vec2(0.92, 1.0));
      float vig = smoothstep(0.52, 1.38, d);
      color.rgb *= 1.0 - vig * uVignette;
      if (uGrain > 0.0) {
        float n = hash(vUv * vec2(1920.0, 1080.0) + uTime);
        color.rgb += (n - 0.5) * uGrain;
      }
      gl_FragColor = vec4(color.rgb, 1.0);
    }
  `,
};

function makePinkEnvironment(renderer) {
  const env = new THREE.Scene();
  env.background = new THREE.Color(0x0a0710);
  const basic = (r, g, b) => new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(r, g, b) });

  // Room shell with dark mauve walls.
  const shell = new THREE.Mesh(new THREE.BoxGeometry(5.4, 3.2, 5.6), new THREE.MeshBasicMaterial({ color: 0x24171f, side: THREE.BackSide }));
  shell.position.y = 1.4;
  env.add(shell);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(5.4, 5.6), new THREE.MeshBasicMaterial({ color: 0x150e12 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.18;
  env.add(floor);

  // Pink LED lines along the ceiling and under the desk.
  env.add(box(5.3, 0.07, 0.07, basic(6.0, 1.3, 3.6), 0, 2.9, -2.7));
  env.add(box(5.3, 0.07, 0.07, basic(4.6, 1.0, 2.8), 0, 2.9, 2.7));
  env.add(box(0.07, 0.07, 5.5, basic(5.6, 1.2, 3.4), -2.65, 2.9, 0));
  env.add(box(0.07, 0.07, 5.5, basic(5.6, 1.2, 3.4), 2.65, 2.9, 0));
  env.add(box(2.6, 0.05, 0.05, basic(4.0, 0.8, 2.6), 0, 0.6, -2.25));

  // Neon + screens + warm lamp.
  env.add(box(1.2, 0.42, 0.05, basic(4.8, 1.6, 3.0), 2.62, 1.7, -1.0));
  env.add(box(3.0, 1.0, 0.05, basic(1.7, 1.05, 1.55), 0, 1.45, -2.72));
  env.add(box(0.5, 0.3, 0.05, basic(2.4, 1.5, 2.2), 0, 1.15, -2.66));
  env.add(box(0.05, 0.4, 0.4, basic(3.6, 2.2, 1.1), -2.6, 1.1, -1.55));
  env.add(box(1.4, 0.06, 0.06, basic(2.6, 1.9, 1.0), 0, 2.3, 2.72));
  env.add(box(0.6, 0.5, 0.05, basic(1.4, 2.0, 2.6), -1.6, 1.6, 2.72));

  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(env, 0.045);
  pmrem.dispose();
  env.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) obj.material.dispose();
  });
  return target.texture;
}

/**
 * Owns the renderer, scene graph, room geometry, desk, foreground body and the
 * bloom + vignette/grain post chain. VR rendering is delegated to VRMode.
 */
export class SceneManager {
  constructor({ canvas, bus, settings, cameraRig, isAppleMobile = false }) {
    this.canvas = canvas;
    this.bus = bus;
    this.settings = settings;
    this.cameraRig = cameraRig;
    this.isAppleMobile = isAppleMobile;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0d0910);
    this.scene.fog = new THREE.FogExp2(0x150c14, 0.05);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.98;
    this.renderer.setClearColor(0x0d0910, 1);

    this.camera = new THREE.PerspectiveCamera(CAMERA_BASE_FOV, 1, 0.02, 40);
    this.camera.position.set(CAMERA_BASE.x, CAMERA_BASE.y, CAMERA_BASE.z);
    this.camera.rotation.order = 'YXZ';

    this.envTexture = makePinkEnvironment(this.renderer);
    this.scene.environment = this.envTexture;
    this.scene.environmentIntensity = 0.5;

    this.room = new THREE.Group();
    this.room.name = 'room';
    this.scene.add(this.room);
    this._buildRoom();

    this.desk = new DeskScene(this.scene, {
      renderer: this.renderer,
      camera: this.camera,
      lowQuality: Boolean(settings.state.accessibility.lowQuality),
      isAppleMobile,
      anisotropy: this.maxAnisotropy,
    });

    this.composer = new EffectComposer(this.renderer);
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.42, 0.62, 0.78);
    this.outputPass = new OutputPass();
    this.finishPass = new ShaderPass(FinishShader);
    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(this.outputPass);
    this.composer.addPass(this.finishPass);

    this.lowQuality = Boolean(settings.state.accessibility.lowQuality);
    this.calmMode = settings.state.accessibility.calmMode !== false;
    this._grainClock = 0;
    this.bloomPass.enabled = !this.lowQuality;
    this.finishPass.uniforms.uGrain.value = this.calmMode ? 0 : 0.034;

    this.resize();
    window.addEventListener('resize', () => this.resize());
    window.addEventListener('orientationchange', () => setTimeout(() => this.resize(), 80));

    bus.on('settings:changed', ({ path }) => {
      if (path === 'accessibility.lowQuality' || path === 'accessibility.calmMode' || path === '*') {
        const low = Boolean(settings.state.accessibility.lowQuality);
        this.calmMode = settings.state.accessibility.calmMode !== false;
        this.finishPass.uniforms.uGrain.value = this.calmMode ? 0 : 0.034;
        if (low !== this.lowQuality) {
          this.lowQuality = low;
          this.bloomPass.enabled = !low;
          this.desk.applyQuality(low);
          this.resize();
        }
      }
    });
  }

  get maxAnisotropy() {
    return Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
  }

  _pixelRatio() {
    const dpr = window.devicePixelRatio || 1;
    if (this.lowQuality) return Math.max(0.75, Math.min(dpr, 1) * 0.85);
    return Math.min(dpr, 2);
  }

  resize() {
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    const pr = this._pixelRatio();
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.composer.setPixelRatio(pr);
    this.composer.setSize(width, height);
    this.bus.emit('scene:resize', { width, height, pixelRatio: pr });
  }

  _buildRoom() {
    const { width: W, depth: D, height: H, halfW, halfD } = ROOM;
    const aniso = this.maxAnisotropy;

    const floorTex = createWoodFloorTexture(aniso);
    floorTex.repeat.set(2.2, 2.4);
    const rugTex = createRugTexture(aniso);

    const m = {
      floor: new THREE.MeshStandardMaterial({ map: floorTex, color: 0xb9a6ac, roughness: 0.52, metalness: 0.08 }),
      rug: new THREE.MeshStandardMaterial({ map: rugTex, color: 0xb8a9bc, roughness: 0.98, metalness: 0.0 }),
      ceiling: new THREE.MeshStandardMaterial({ color: 0x1c1822, roughness: 0.95, metalness: 0.0 }),
      frontWall: new THREE.MeshStandardMaterial({ color: 0x3b2f3d, roughness: 0.93, metalness: 0.0 }),
      wall: new THREE.MeshStandardMaterial({ color: 0x403342, roughness: 0.93, metalness: 0.0 }),
      sideWall: new THREE.MeshStandardMaterial({ color: 0x3c3040, roughness: 0.94, metalness: 0.0 }),
      trim: new THREE.MeshStandardMaterial({ color: 0x1b1620, roughness: 0.62, metalness: 0.15 }),
      door: new THREE.MeshStandardMaterial({ color: 0xeadfe4, roughness: 0.55, metalness: 0.05 }),
      doorInset: new THREE.MeshStandardMaterial({ color: 0xdccdd6, roughness: 0.6, metalness: 0.05 }),
      frame: new THREE.MeshStandardMaterial({ color: 0xd9ccd4, roughness: 0.55, metalness: 0.1 }),
      brass: new THREE.MeshStandardMaterial({ color: 0xb8925c, roughness: 0.32, metalness: 0.85 }),
      chair: new THREE.MeshStandardMaterial({ color: 0x15131b, roughness: 0.7, metalness: 0.1 }),
      chairMetal: new THREE.MeshStandardMaterial({ color: 0x2a2831, roughness: 0.35, metalness: 0.8 }),
      shelf: new THREE.MeshStandardMaterial({ color: 0xd9c7c2, roughness: 0.6, metalness: 0.05 }),
      pot: new THREE.MeshStandardMaterial({ color: 0xc98ba4, roughness: 0.68, metalness: 0.0 }),
      soil: new THREE.MeshStandardMaterial({ color: 0x20161a, roughness: 0.95 }),
      leaf: new THREE.MeshStandardMaterial({ color: 0x3f7a55, roughness: 0.72, metalness: 0.0 }),
      leafDark: new THREE.MeshStandardMaterial({ color: 0x2c5b40, roughness: 0.75 }),
    };

    // Shell.
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, D), m.floor);
    floor.rotation.x = -Math.PI / 2;
    this.room.add(floor);

    const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(W, D), m.ceiling);
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.y = H;
    this.room.add(ceiling);

    const front = new THREE.Mesh(new THREE.PlaneGeometry(W, H), m.frontWall);
    front.position.set(0, H / 2, -halfD);
    this.room.add(front);

    const back = new THREE.Mesh(new THREE.PlaneGeometry(W, H), m.wall);
    back.position.set(0, H / 2, halfD);
    back.rotation.y = Math.PI;
    this.room.add(back);

    const left = new THREE.Mesh(new THREE.PlaneGeometry(D, H), m.sideWall);
    left.position.set(-halfW, H / 2, 0);
    left.rotation.y = Math.PI / 2;
    this.room.add(left);

    const right = new THREE.Mesh(new THREE.PlaneGeometry(D, H), m.sideWall);
    right.position.set(halfW, H / 2, 0);
    right.rotation.y = -Math.PI / 2;
    this.room.add(right);

    // Baseboards.
    this.room.add(box(W, 0.1, 0.022, m.trim, 0, 0.05, -halfD + 0.011));
    this.room.add(box(W - DOOR.width - 0.12, 0.1, 0.022, m.trim, (DOOR.x - DOOR.width / 2 - halfW) / 2, 0.05, halfD - 0.011));
    this.room.add(box(halfW - (DOOR.x + DOOR.width / 2), 0.1, 0.022, m.trim, (halfW + DOOR.x + DOOR.width / 2) / 2, 0.05, halfD - 0.011));
    this.room.add(box(0.022, 0.1, D, m.trim, -halfW + 0.011, 0.05, 0));
    this.room.add(box(0.022, 0.1, D, m.trim, halfW - 0.011, 0.05, 0));

    // Thin ceiling cove trim.
    this.room.add(box(W, 0.045, 0.045, m.trim, 0, H - 0.022, -halfD + 0.03));
    this.room.add(box(W, 0.045, 0.045, m.trim, 0, H - 0.022, halfD - 0.03));
    this.room.add(box(0.045, 0.045, D, m.trim, -halfW + 0.03, H - 0.022, 0));
    this.room.add(box(0.045, 0.045, D, m.trim, halfW - 0.03, H - 0.022, 0));

    // Rug in front of the desk.
    const rug = new THREE.Mesh(new THREE.PlaneGeometry(1.95, 1.45), m.rug);
    rug.rotation.x = -Math.PI / 2;
    rug.position.set(0, 0.011, -0.45);
    this.room.add(rug);

    this._buildDoor(m, halfD);
    this._buildShelf(m);
    this._buildChair(m);
  }

  _buildDoor(m, halfD) {
    const { x, width, height } = DOOR;
    const z = halfD - 0.035;
    const casing = 0.07;
    this.room.add(box(casing, height + casing, 0.035, m.frame, x - width / 2 - casing / 2, (height + casing) / 2, z - 0.008));
    this.room.add(box(casing, height + casing, 0.035, m.frame, x + width / 2 + casing / 2, (height + casing) / 2, z - 0.008));
    this.room.add(box(width + casing * 2, casing, 0.035, m.frame, x, height + casing / 2, z - 0.008));
    this.room.add(box(width, height, 0.04, m.door, x, height / 2, z));
    // Two recessed panels.
    this.room.add(box(width - 0.22, 0.78, 0.012, m.doorInset, x, 1.42, z - 0.024));
    this.room.add(box(width - 0.22, 0.78, 0.012, m.doorInset, x, 0.52, z - 0.024));
    // Handle + rose.
    this.room.add(box(0.035, 0.16, 0.015, m.brass, x - width / 2 + 0.1, 1.02, z - 0.035));
    const lever = box(0.115, 0.022, 0.022, m.brass, x - width / 2 + 0.145, 1.06, z - 0.06);
    this.room.add(lever);
  }

  _buildShelf(m) {
    const { x, y, z, width, depth, thickness } = SHELF;
    const top = y;
    this.room.add(box(width, thickness, depth, m.shelf, x, top - thickness / 2, z));
    // Brackets.
    for (const dx of [-width / 2 + 0.12, width / 2 - 0.12]) {
      this.room.add(box(0.025, 0.16, 0.025, m.trim, x + dx, top - thickness - 0.08, z + depth / 2 - 0.03));
      this.room.add(box(0.025, 0.025, depth - 0.04, m.trim, x + dx, top - thickness - 0.012, z + 0.02));
    }

    // Potted plant.
    const potX = x - width / 2 + 0.22;
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.058, 0.13, 16), m.pot);
    pot.position.set(potX, top + 0.065, z + 0.01);
    this.room.add(pot);
    const soil = new THREE.Mesh(new THREE.CylinderGeometry(0.066, 0.066, 0.01, 16), m.soil);
    soil.position.set(potX, top + 0.127, z + 0.01);
    this.room.add(soil);
    const leafGeo = new THREE.SphereGeometry(1, 8, 6);
    const leaves = new THREE.InstancedMesh(leafGeo, m.leaf, 26);
    const rng = mulberry32(9001);
    const dummy = new THREE.Object3D();
    const cLeaf = new THREE.Color();
    for (let i = 0; i < 26; i++) {
      const ang = (i / 26) * Math.PI * 2 + rng() * 0.5;
      const tier = i / 26;
      const len = 0.1 + tier * 0.2 + rng() * 0.05;
      dummy.position.set(
        potX + Math.cos(ang) * len * (0.55 + rng() * 0.3),
        top + 0.14 + tier * 0.34 + rng() * 0.05,
        z + 0.01 + Math.sin(ang) * len * (0.3 + rng() * 0.3),
      );
      dummy.rotation.set(rng() * 1.2 - 0.6, ang, rng() * 1.4 - 0.7);
      const s = 0.035 + rng() * 0.035;
      dummy.scale.set(s * 1.5, s * 0.32, s * 0.85);
      dummy.updateMatrix();
      leaves.setMatrixAt(i, dummy.matrix);
      cLeaf.setHSL(0.36 + rng() * 0.05, 0.38, 0.24 + rng() * 0.16);
      leaves.setColorAt(i, cLeaf);
    }
    leaves.instanceMatrix.needsUpdate = true;
    if (leaves.instanceColor) leaves.instanceColor.needsUpdate = true;
    leaves.frustumCulled = false;
    this.room.add(leaves);

    // Stack of books.
    const bookColors = [0xc86a9a, 0x6c5a8a, 0xe2b7c9, 0x4a3d62];
    const bookW = [0.22, 0.2, 0.18, 0.16];
    let by = top;
    for (let i = 0; i < 4; i++) {
      const h = 0.028 + (i % 2) * 0.008;
      const book = box(bookW[i], h, 0.155, new THREE.MeshStandardMaterial({ color: bookColors[i], roughness: 0.8 }), x + 0.08 + (i % 2) * 0.01, by + h / 2, z);
      book.rotation.y = (i - 1.5) * 0.08;
      this.room.add(book);
      by += h;
    }

    // Small framed photo, candle and trailing vine pot.
    const frame = box(0.13, 0.17, 0.012, m.trim, x + 0.34, top + 0.09, z + 0.03);
    frame.rotation.x = -0.12;
    this.room.add(frame);
    const photo = new THREE.Mesh(
      new THREE.PlaneGeometry(0.1, 0.14),
      new THREE.MeshStandardMaterial({ color: 0xd6a8c2, roughness: 0.7, emissive: 0x30121f, emissiveIntensity: 0.5 }),
    );
    photo.position.set(x + 0.34, top + 0.09, z + 0.037);
    photo.rotation.x = -0.12;
    this.room.add(photo);

    const candle = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.075, 14), new THREE.MeshStandardMaterial({ color: 0xf0d9e4, roughness: 0.6 }));
    candle.position.set(x + 0.5, top + 0.038, z - 0.02);
    this.room.add(candle);
    const flame = new THREE.Mesh(
      new THREE.SphereGeometry(0.011, 8, 6),
      new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(3.2, 1.7, 0.7), toneMapped: false, fog: false }),
    );
    flame.scale.set(1, 1.6, 1);
    flame.position.set(x + 0.5, top + 0.092, z - 0.02);
    this.room.add(flame);

    // Small trailing plant at the right end of the shelf.
    const pot2 = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.038, 0.075, 14), new THREE.MeshStandardMaterial({ color: 0xe6d2dc, roughness: 0.6 }));
    pot2.position.set(x - 0.02, top + 0.038, z - 0.01);
    this.room.add(pot2);
    for (let i = 0; i < 7; i++) {
      const leaf = new THREE.Mesh(leafGeo, i % 2 ? m.leafDark : m.leaf);
      leaf.scale.set(0.03, 0.012, 0.045);
      leaf.position.set(x - 0.02 + (rng() - 0.5) * 0.09, top + 0.085 + rng() * 0.035, z - 0.01 + (rng() - 0.5) * 0.1);
      leaf.rotation.set(rng(), rng() * 3, rng());
      this.room.add(leaf);
    }
  }

  _buildChair(m) {
    const g = new THREE.Group();
    g.position.set(0, 0, -1.12);
    this.room.add(g);
    // Seat and backrest.
    const seat = box(0.48, 0.07, 0.46, m.chair, 0, 0.485, 0.02);
    g.add(seat);
    const back = box(0.44, 0.62, 0.07, m.chair, 0, 0.86, 0.25);
    back.rotation.x = 0.14;
    g.add(back);
    const backStrip = box(0.1, 0.5, 0.075, m.chairMetal, 0, 0.84, 0.24);
    backStrip.rotation.x = 0.14;
    g.add(backStrip);
    // Right armrest (the left one lives in the foreground group so it can ride breathing).
    const padR = box(0.075, 0.05, 0.32, m.chair, 0.465, 0.878, -0.685);
    g.add(padR);
    const postR = box(0.032, 0.34, 0.045, m.chair, 0.468, 0.7, -0.74);
    g.add(postR);
    const armBar = box(0.5, 0.035, 0.04, m.chairMetal, 0, 0.45, -0.42);
    g.add(armBar);
    // Gas lift and star base.
    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.036, 0.32, 12), m.chairMetal);
    column.position.set(0, 0.28, 0.02);
    g.add(column);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.05, 12), m.chairMetal);
    hub.position.set(0, 0.1, 0.02);
    g.add(hub);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + 0.3;
      const spoke = box(0.3, 0.035, 0.045, m.chairMetal, Math.cos(a) * 0.15, 0.085, 0.02 + Math.sin(a) * 0.15);
      spoke.rotation.y = -a;
      g.add(spoke);
      const caster = new THREE.Mesh(new THREE.SphereGeometry(0.028, 10, 8), m.chair);
      caster.position.set(Math.cos(a) * 0.29, 0.03, 0.02 + Math.sin(a) * 0.29);
      g.add(caster);
    }
  }

  renderNormal(delta = 0, elapsed = 0) {
    this.desk.update();
    if (this.cameraRig) this.desk.setLift(this.cameraRig.getBodyLift());
    if (this.lowQuality) {
      this.renderer.setRenderTarget(null);
      this.renderer.render(this.scene, this.camera);
    } else {
      // Step film grain at ~14 fps so it reads as film rather than shimmer.
      this._grainClock += delta;
      if (this._grainClock > 0.07) {
        this._grainClock = 0;
        this.finishPass.uniforms.uTime.value = elapsed;
      }
      this.composer.render(delta);
    }
  }
}
