import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { CAMERA_BASE, ROOM } from './constants.js';
import { createRugTexture, createWoodFloorTexture } from './utils/textures.js';

function box(w, h, d, material, x, y, z, rx = 0, ry = 0, rz = 0) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  mesh.rotation.set(rx, ry, rz);
  return mesh;
}

/**
 * Owns the renderer, scene graph, room geometry and the bloom post-processing chain.
 * VR rendering is delegated to VRMode; everything else renders through here.
 */
export class SceneManager {
  constructor({ canvas, bus, settings }) {
    this.canvas = canvas;
    this.bus = bus;
    this.settings = settings;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x05060c);
    this.scene.fog = new THREE.FogExp2(0x0a0f1c, 0.025);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setClearColor(0x05060c, 1);

    this.camera = new THREE.PerspectiveCamera(60, 1, 0.05, 70);
    this.camera.position.set(CAMERA_BASE.x, CAMERA_BASE.y, CAMERA_BASE.z);
    this.camera.rotation.order = 'YXZ';

    this.room = new THREE.Group();
    this.room.name = 'room';
    this.scene.add(this.room);
    this._buildRoom();

    this.composer = new EffectComposer(this.renderer);
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.56, 0.72, 0.68);
    this.outputPass = new OutputPass();
    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(this.outputPass);

    this.lowQuality = Boolean(settings.state.accessibility.lowQuality);
    this.resize();
    window.addEventListener('resize', () => this.resize());
    window.addEventListener('orientationchange', () => setTimeout(() => this.resize(), 80));

    bus.on('settings:changed', ({ path }) => {
      if (path === 'accessibility.lowQuality' || path === '*') {
        this.lowQuality = Boolean(settings.state.accessibility.lowQuality);
        // Slightly stronger bloom when it is enabled keeps dim scenes luminous.
        this.bloomPass.strength = this.lowQuality ? 0 : 0.56;
        this.resize();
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
    floorTex.repeat.set(3.1, 3.4);
    const rugTex = createRugTexture(aniso);

    const materials = {
      floor: new THREE.MeshStandardMaterial({ map: floorTex, color: 0xd8cec8, roughness: 0.6, metalness: 0.06 }),
      rug: new THREE.MeshStandardMaterial({ map: rugTex, color: 0xd4cfda, roughness: 0.98, metalness: 0.0 }),
      ceiling: new THREE.MeshStandardMaterial({ color: 0x17161f, roughness: 0.94, metalness: 0.0 }),
      frontWall: new THREE.MeshStandardMaterial({ color: 0x262433, roughness: 0.95, metalness: 0.0 }),
      wall: new THREE.MeshStandardMaterial({ color: 0x272431, roughness: 0.95, metalness: 0.0 }),
      sideWall: new THREE.MeshStandardMaterial({ color: 0x22202c, roughness: 0.96, metalness: 0.0 }),
      panel: new THREE.MeshStandardMaterial({ color: 0x111019, roughness: 0.82, metalness: 0.12 }),
      trim: new THREE.MeshStandardMaterial({ color: 0x0d0d14, roughness: 0.68, metalness: 0.25 }),
      wainscot: new THREE.MeshStandardMaterial({ color: 0x1b1925, roughness: 0.85, metalness: 0.05 }),
      door: new THREE.MeshStandardMaterial({ color: 0x1c1a25, roughness: 0.7, metalness: 0.08 }),
      frame: new THREE.MeshStandardMaterial({ color: 0x2e2630, roughness: 0.62, metalness: 0.2 }),
      brass: new THREE.MeshStandardMaterial({ color: 0x9a7848, roughness: 0.34, metalness: 0.82 }),
    };

    // Shell: floor, ceiling and four walls, all simple planes.
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, D), materials.floor);
    floor.rotation.x = -Math.PI / 2;
    this.room.add(floor);

    const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(W, D), materials.ceiling);
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.y = H;
    this.room.add(ceiling);

    const front = new THREE.Mesh(new THREE.PlaneGeometry(W, H), materials.frontWall);
    front.position.set(0, H / 2, -halfD);
    this.room.add(front);

    const back = new THREE.Mesh(new THREE.PlaneGeometry(W, H), materials.wall);
    back.position.set(0, H / 2, halfD);
    back.rotation.y = Math.PI;
    this.room.add(back);

    const left = new THREE.Mesh(new THREE.PlaneGeometry(D, H), materials.sideWall);
    left.position.set(-halfW, H / 2, 0);
    left.rotation.y = Math.PI / 2;
    this.room.add(left);

    const right = new THREE.Mesh(new THREE.PlaneGeometry(D, H), materials.sideWall);
    right.position.set(halfW, H / 2, 0);
    right.rotation.y = -Math.PI / 2;
    this.room.add(right);

    // Rug.
    const rug = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 3.2), materials.rug);
    rug.rotation.x = -Math.PI / 2;
    rug.position.set(0, 0.012, 0.9);
    this.room.add(rug);

    // Acoustic wall panel behind the nine-screen grid.
    this.room.add(box(8.95, 4.42, 0.06, materials.panel, 0, 2.9, -halfD + 0.035));
    for (let i = 0; i < 4; i++) {
      this.room.add(box(0.03, 4.5, 0.035, materials.trim, -3.95 + i * 2.635, 2.9, -halfD + 0.08));
    }
    this.room.add(box(8.95, 0.035, 0.035, materials.trim, 0, 5.145, -halfD + 0.08));
    this.room.add(box(8.95, 0.035, 0.035, materials.trim, 0, 0.66, -halfD + 0.08));

    // Lower front-wall wainscot and cap.
    this.room.add(box(W - 0.08, 0.62, 0.035, materials.wainscot, 0, 0.33, -halfD + 0.025));
    this.room.add(box(W - 0.04, 0.035, 0.055, materials.trim, 0, 0.65, -halfD + 0.04));

    // Baseboards around the room.
    this.room.add(box(W, 0.13, 0.05, materials.trim, 0, 0.065, -halfD + 0.025));
    this.room.add(box(W, 0.13, 0.05, materials.trim, 0, 0.065, halfD - 0.025));
    this.room.add(box(0.05, 0.13, D, materials.trim, -halfW + 0.025, 0.065, 0));
    this.room.add(box(0.05, 0.13, D, materials.trim, halfW - 0.025, 0.065, 0));

    // Door on the back wall so turning around reveals a finished space.
    const doorZ = halfD - 0.06;
    this.room.add(box(1.18, 2.32, 0.07, materials.door, 0, 1.16, doorZ));
    this.room.add(box(0.1, 2.44, 0.1, materials.frame, -0.64, 1.22, doorZ - 0.005));
    this.room.add(box(0.1, 2.44, 0.1, materials.frame, 0.64, 1.22, doorZ - 0.005));
    this.room.add(box(1.38, 0.1, 0.1, materials.frame, 0, 2.44, doorZ - 0.005));
    this.room.add(box(0.68, 0.86, 0.025, materials.wainscot, 0, 1.62, doorZ - 0.045));
    this.room.add(box(0.68, 0.86, 0.025, materials.wainscot, 0, 0.62, doorZ - 0.045));
    const handle = new THREE.Mesh(new THREE.SphereGeometry(0.052, 18, 12), materials.brass);
    handle.position.set(0.42, 1.08, doorZ - 0.08);
    this.room.add(handle);
    this.room.add(box(0.07, 0.2, 0.02, materials.brass, 0.42, 1.08, doorZ - 0.055));

    // Subtle seams on the side walls to break up large flat surfaces.
    for (const side of [-1, 1]) {
      for (const z of [-5.1, 5.1]) {
        this.room.add(box(0.025, H - 0.4, 0.025, materials.trim, side * (halfW - 0.02), H / 2, z));
      }
    }
  }

  renderNormal(delta = 0) {
    if (this.lowQuality) {
      this.renderer.setRenderTarget(null);
      this.renderer.render(this.scene, this.camera);
    } else {
      this.composer.render(delta);
    }
  }
}
