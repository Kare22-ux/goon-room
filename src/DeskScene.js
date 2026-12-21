import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { DESK, DESK_LAYOUT } from './constants.js';
import { createNotebookPageTexture, createSpeakerGrilleTexture } from './utils/textures.js';
import { mulberry32 } from './utils/math.js';

const TOP_Y = DESK.top;

function shadowed(mesh) {
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  return mesh;
}

function box(w, h, d, material) {
  return shadowed(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material));
}

/** Capsule spanning from point a to point b (rounded ends overlap at joints). */
function limb(a, b, radius, material, radial = 12) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const geometry = new THREE.CapsuleGeometry(radius, Math.max(0.01, len - radius), 5, radial);
  const mesh = shadowed(new THREE.Mesh(geometry, material));
  mesh.position.copy(a).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  return mesh;
}

function v3(x, y, z) {
  return new THREE.Vector3(x, y, z);
}

/**
 * The desk, everything on it and the seated viewer's foreground (legs, feet,
 * notebook, chair armrest). The foreground group lifts with the camera's
 * breathing motion via `setLift()`.
 */
export class DeskScene {
  constructor(scene, { renderer, camera, lowQuality = false, isAppleMobile = false, anisotropy = 4 }) {
    this.scene = scene;
    this.renderer = renderer;
    this.camera = camera;
    this.isAppleMobile = isAppleMobile;
    this.lowQuality = lowQuality;
    this.root = new THREE.Group();
    this.root.name = 'desk';
    this.bodyGroup = new THREE.Group();
    this.bodyGroup.name = 'foreground-body';
    this.root.add(this.bodyGroup);
    scene.add(this.root);

    this._buildDesk(anisotropy);
    this._buildMat();
    this._buildKeyboard();
    this._buildMouse();
    this._buildDrink();
    this._buildUsb();
    this._buildSpeaker();
    this._buildForeground();
    this.applyQuality(lowQuality);
  }

  _buildDesk(anisotropy) {
    const whitePink = new THREE.MeshPhysicalMaterial({
      color: 0xeac3d6,
      roughness: 0.24,
      metalness: 0.0,
      clearcoat: 1,
      clearcoatRoughness: 0.09,
      envMapIntensity: 0.8,
    });
    const panelMat = new THREE.MeshStandardMaterial({ color: 0xe6d2dd, roughness: 0.5, metalness: 0.05 });
    const c = DESK.centerZ;

    const slab = box(DESK.width, 0.04, DESK.depth, whitePink);
    slab.position.set(0, TOP_Y - 0.02, c);
    this.root.add(slab);

    // Side panels and a modesty panel under the back.
    const sideGeo = new THREE.BoxGeometry(0.04, TOP_Y - 0.04, DESK.depth - 0.06);
    for (const x of [-DESK.halfW + 0.03, DESK.halfW - 0.03]) {
      const side = new THREE.Mesh(sideGeo, panelMat);
      side.position.set(x, (TOP_Y - 0.04) / 2, c);
      this.root.add(side);
    }
    const back = box(DESK.width - 0.08, 0.44, 0.025, panelMat);
    back.position.set(0, 0.5, DESK.backZ + 0.03);
    this.root.add(back);
    // Drawer pedestal on the left.
    const ped = box(0.4, 0.56, 0.56, panelMat);
    ped.position.set(-0.72, 0.28, c - 0.02);
    this.root.add(ped);
    const gap = new THREE.MeshStandardMaterial({ color: 0x2a2029, roughness: 0.8 });
    for (let i = 0; i < 3; i++) {
      const seam = box(0.36, 0.006, 0.004, gap);
      seam.position.set(-0.72, 0.19 + i * 0.18, c + 0.262);
      this.root.add(seam);
    }

    // Mirror layer (desktop only) + translucent gloss overlay so the shine stays soft.
    const mirrorGeo = new THREE.PlaneGeometry(DESK.width - 0.04, DESK.depth - 0.03);
    this.reflector = new Reflector(mirrorGeo, {
      clipBias: 0.003,
      textureWidth: 512,
      textureHeight: 512,
      color: 0x8f8794,
    });
    this.reflector.rotation.x = -Math.PI / 2;
    this.reflector.position.set(0, TOP_Y + 0.0012, c);
    this.root.add(this.reflector);

    const overlayMat = new THREE.MeshPhysicalMaterial({
      color: 0xf2d2e1,
      roughness: 0.16,
      metalness: 0.0,
      clearcoat: 1,
      clearcoatRoughness: 0.07,
      transparent: true,
      opacity: 0.66,
      envMapIntensity: 0.9,
      depthWrite: false,
    });
    this.overlayMat = overlayMat;
    const overlay = new THREE.Mesh(new THREE.PlaneGeometry(DESK.width - 0.01, DESK.depth - 0.01), overlayMat);
    overlay.rotation.x = -Math.PI / 2;
    overlay.position.set(0, TOP_Y + 0.0022, c);
    overlay.renderOrder = 1;
    this.root.add(overlay);

    // Thin front edge trim catch light.
    const edge = box(DESK.width, 0.012, 0.006, new THREE.MeshBasicMaterial({ color: 0x3a2a34, toneMapped: false }));
    edge.position.set(0, TOP_Y - 0.02, DESK.frontZ + 0.002);
    this.root.add(edge);
  }

  _buildMat() {
    const { mat } = DESK_LAYOUT;
    const matMat = new THREE.MeshStandardMaterial({ color: 0x121016, roughness: 0.82, metalness: 0.05 });
    const stitchMat = new THREE.MeshStandardMaterial({ color: 0x2d2533, roughness: 0.75 });
    const border = box(mat.width + 0.02, 0.004, mat.depth + 0.02, stitchMat);
    border.position.set(mat.x, TOP_Y + 0.004, mat.z);
    this.root.add(border);
    const top = box(mat.width, 0.006, mat.depth, matMat);
    top.position.set(mat.x, TOP_Y + 0.006, mat.z);
    this.root.add(top);
  }

  _buildKeyboard() {
    const { keyboard } = DESK_LAYOUT;
    const g = new THREE.Group();
    g.position.set(keyboard.x, TOP_Y + 0.009, keyboard.z);
    g.rotation.y = keyboard.yaw;
    this.root.add(g);

    // Soft pink under-glow spill on the mat.
    const glowMat = new THREE.MeshBasicMaterial({
      color: 0xff5cba,
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    });
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(0.47, 0.175), glowMat);
    glow.rotation.x = -Math.PI / 2;
    glow.position.set(0, 0.0005, 0);
    g.add(glow);

    const caseMat = new THREE.MeshPhysicalMaterial({
      color: 0xf3b6d2,
      roughness: 0.32,
      metalness: 0.1,
      clearcoat: 0.8,
      clearcoatRoughness: 0.25,
    });
    const base = box(0.43, 0.02, 0.145, caseMat);
    base.position.set(0, 0.011, 0);
    g.add(base);

    const cols = 14;
    const rows = 5;
    const pitchX = 0.0285;
    const pitchZ = 0.0255;
    const capGeo = new THREE.BoxGeometry(0.0235, 0.012, 0.0205);
    const capMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.42,
      metalness: 0.05,
      emissive: 0x45132c,
      emissiveIntensity: 0.75,
    });
    const caps = new THREE.InstancedMesh(capGeo, capMat, cols * rows);
    const rng = mulberry32(4242);
    const baseCol = new THREE.Color(0xf06aa8);
    const accentCol = new THREE.Color(0xffc6e0);
    const deepCol = new THREE.Color(0xc94b8c);
    const m = new THREE.Matrix4();
    const color = new THREE.Color();
    let n = 0;
    for (let r = 0; r < rows; r++) {
      const rowLen = r === rows - 1 ? cols - 2 : cols;
      const x0 = -((rowLen - 1) * pitchX) / 2;
      for (let cIdx = 0; cIdx < rowLen; cIdx++) {
        const x = x0 + cIdx * pitchX;
        const z = 0.045 - r * pitchZ - (r === rows - 1 ? 0.002 : 0);
        const wide = r === rows - 1 && cIdx >= 5 && cIdx <= 8;
        const sx = wide ? 3.6 : 1;
        const cx = wide ? x0 + 6.5 * pitchX : x;
        const jitter = rng();
        if (r === 0) color.copy(rng() > 0.72 ? accentCol : deepCol);
        else if (jitter > 0.86) color.copy(accentCol);
        else color.copy(baseCol).lerp(accentCol, jitter * 0.25);
        m.makeScale(sx, 1, 1);
        m.setPosition(cx, 0.0275, z - (r === rows - 1 ? 0.004 : 0));
        caps.setMatrixAt(n, m);
        caps.setColorAt(n, color);
        n++;
        if (wide) {
          cIdx = 8;
        }
      }
    }
    caps.count = n;
    caps.instanceMatrix.needsUpdate = true;
    if (caps.instanceColor) caps.instanceColor.needsUpdate = true;
    caps.frustumCulled = false;
    g.add(caps);
  }

  _buildMouse() {
    const { mouse } = DESK_LAYOUT;
    const g = new THREE.Group();
    g.position.set(mouse.x, TOP_Y + 0.004, mouse.z);
    g.rotation.y = -0.18;
    this.root.add(g);
    const shellMat = new THREE.MeshPhysicalMaterial({
      color: 0x1b1722,
      roughness: 0.35,
      metalness: 0.2,
      clearcoat: 0.7,
      clearcoatRoughness: 0.2,
    });
    const shell = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 12), shellMat);
    shell.scale.set(0.033, 0.024, 0.058);
    shell.position.y = 0.006;
    g.add(shell);
    const base = box(0.062, 0.008, 0.105, new THREE.MeshStandardMaterial({ color: 0x0d0b11, roughness: 0.6 }));
    base.position.y = 0.004;
    g.add(base);
    const wheel = box(0.007, 0.008, 0.02, new THREE.MeshBasicMaterial({ color: 0xff6fc0, toneMapped: false }));
    wheel.position.set(0, 0.03, -0.03);
    g.add(wheel);
    const stripe = box(0.062, 0.003, 0.004, new THREE.MeshBasicMaterial({ color: 0xff4fb8, toneMapped: false }));
    stripe.position.set(0, 0.012, 0.048);
    g.add(stripe);
  }

  _buildDrink() {
    const { drink } = DESK_LAYOUT;
    const g = new THREE.Group();
    g.position.set(drink.x, TOP_Y + 0.002, drink.z);
    this.root.add(g);

    const cupMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.08,
      metalness: 0.0,
      transparent: true,
      opacity: 0.28,
      clearcoat: 1,
      clearcoatRoughness: 0.05,
      envMapIntensity: 1.4,
      depthWrite: false,
    });
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.043, 0.032, 0.15, 24, 1, true), cupMat);
    cup.position.y = 0.076;
    cup.renderOrder = 3;
    g.add(cup);
    const cupBottom = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.004, 24), cupMat);
    cupBottom.position.y = 0.003;
    g.add(cupBottom);

    const liquidMat = new THREE.MeshPhysicalMaterial({
      color: 0x6b3a22,
      roughness: 0.18,
      metalness: 0.0,
      clearcoat: 0.6,
      transparent: true,
      opacity: 0.94,
    });
    const liquid = new THREE.Mesh(new THREE.CylinderGeometry(0.039, 0.0305, 0.115, 22), liquidMat);
    liquid.position.y = 0.002 + 0.0575;
    g.add(liquid);

    const iceMat = new THREE.MeshPhysicalMaterial({
      color: 0xe9d8cc,
      roughness: 0.15,
      transparent: true,
      opacity: 0.55,
      clearcoat: 1,
    });
    const rng = mulberry32(77);
    for (let i = 0; i < 4; i++) {
      const ice = box(0.02, 0.02, 0.02, iceMat);
      ice.position.set((rng() - 0.5) * 0.036, 0.1 + rng() * 0.016, (rng() - 0.5) * 0.036);
      ice.rotation.set(rng() * 1.2, rng() * 2, rng() * 1.2);
      g.add(ice);
    }

    const strawMat = new THREE.MeshStandardMaterial({ color: 0xff8ac6, roughness: 0.4, emissive: 0x3a1226, emissiveIntensity: 0.5 });
    const straw = new THREE.Mesh(new THREE.CylinderGeometry(0.0045, 0.0045, 0.24, 8), strawMat);
    straw.position.set(0.016, 0.13, 0.004);
    straw.rotation.z = -0.22;
    straw.rotation.x = 0.1;
    g.add(straw);

    const condensation = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0435, 0.033, 0.02, 24, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.12, depthWrite: false }),
    );
    condensation.position.y = 0.03;
    g.add(condensation);
  }

  _buildUsb() {
    const { usb } = DESK_LAYOUT;
    const g = new THREE.Group();
    g.position.set(usb.x, TOP_Y + 0.014, usb.z);
    g.rotation.y = 0.55;
    this.root.add(g);
    const body = box(0.05, 0.012, 0.018, new THREE.MeshStandardMaterial({ color: 0x23202b, roughness: 0.4, metalness: 0.4 }));
    g.add(body);
    const plug = box(0.014, 0.008, 0.014, new THREE.MeshStandardMaterial({ color: 0xc8c4cf, roughness: 0.25, metalness: 0.9 }));
    plug.position.x = 0.032;
    g.add(plug);
    const led = box(0.004, 0.005, 0.005, new THREE.MeshBasicMaterial({ color: 0xff5cc0, toneMapped: false }));
    led.position.set(-0.017, 0.008, 0.004);
    g.add(led);
  }

  _buildSpeaker() {
    const { speaker } = DESK_LAYOUT;
    const g = new THREE.Group();
    g.position.set(speaker.x, TOP_Y + 0.003, speaker.z);
    g.rotation.y = -0.5;
    this.root.add(g);
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x16141c, roughness: 0.62, metalness: 0.2 });
    const body = box(0.115, 0.16, 0.1, bodyMat);
    body.position.y = 0.08;
    g.add(body);
    const grilleMat = new THREE.MeshStandardMaterial({ map: createSpeakerGrilleTexture(), roughness: 0.6, metalness: 0.35 });
    const grille = new THREE.Mesh(new THREE.PlaneGeometry(0.1, 0.14), grilleMat);
    grille.position.set(0, 0.082, 0.0505);
    g.add(grille);
    const led = box(0.012, 0.004, 0.003, new THREE.MeshBasicMaterial({ color: 0xff70c4, toneMapped: false }));
    led.position.set(0, 0.012, 0.0505);
    g.add(led);
    const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.006, 12), bodyMat);
    knob.rotation.x = Math.PI / 2;
    knob.position.set(0.036, 0.15, 0.051);
    g.add(knob);
  }

  _buildForeground() {
    const b = this.bodyGroup;
    const sweats = new THREE.MeshStandardMaterial({ color: 0x4d5059, roughness: 0.94, metalness: 0.0 });
    const sweatsDark = new THREE.MeshStandardMaterial({ color: 0x42454e, roughness: 0.96 });
    const sock = new THREE.MeshStandardMaterial({ color: 0xd46aa0, roughness: 0.88, metalness: 0.0 });
    const sockStripe = new THREE.MeshStandardMaterial({ color: 0xe9bdd0, roughness: 0.85 });

    // Hips / lap base just behind and below the camera.
    const lap = limb(v3(-0.11, 0.84, -1.13), v3(0.11, 0.84, -1.13), 0.085, sweats, 14);
    b.add(lap);

    // Thighs.
    const lHip = v3(-0.115, 0.856, -1.13);
    const lKnee = v3(-0.155, 0.93, -1.685);
    const rHip = v3(0.115, 0.856, -1.13);
    const rKnee = v3(0.19, 0.945, -1.655);
    b.add(limb(lHip, lKnee, 0.077, sweats));
    b.add(limb(rHip, rKnee, 0.077, sweats));
    // Knee caps smooth the bend.
    const kneeGeo = new THREE.SphereGeometry(0.079, 14, 10);
    const lKneeCap = new THREE.Mesh(kneeGeo, sweats);
    lKneeCap.position.copy(lKnee);
    b.add(lKneeCap);
    const rKneeCap = new THREE.Mesh(kneeGeo, sweats);
    rKneeCap.position.copy(rKnee);
    b.add(rKneeCap);

    // Shins down to the desk edge.
    const lAnkle = v3(0.2, 0.805, -1.86);
    const rAnkle = v3(0.33, 0.805, -1.845);
    b.add(limb(lKnee, lAnkle, 0.058, sweats));
    b.add(limb(rKnee, rAnkle, 0.058, sweats));

    // Sock cuffs (pink over the lower shin) and feet resting on the desk edge.
    const lCuffStart = lKnee.clone().lerp(lAnkle, 0.62);
    const rCuffStart = rKnee.clone().lerp(rAnkle, 0.62);
    b.add(limb(lCuffStart, lAnkle.clone().add(v3(0.004, -0.006, -0.02)), 0.061, sock));
    b.add(limb(rCuffStart, rAnkle.clone().add(v3(0.004, -0.006, -0.02)), 0.061, sock));

    const lHeel = v3(0.207, 0.796, -1.892);
    const rHeel = v3(0.338, 0.796, -1.876);
    const lToe = v3(0.232, 0.783, -2.02);
    const rToe = v3(0.362, 0.783, -2.0);
    b.add(limb(lHeel, lToe, 0.041, sock, 14));
    b.add(limb(rHeel, rToe, 0.041, sock, 14));
    // Sole edge highlight + white sock band near the ankle.
    const bandGeo = new THREE.TorusGeometry(0.057, 0.006, 8, 18);
    for (const [start, ankle] of [
      [lCuffStart, lAnkle],
      [rCuffStart, rAnkle],
    ]) {
      const dir = new THREE.Vector3().subVectors(ankle, start).normalize();
      const band = new THREE.Mesh(bandGeo, sockStripe);
      band.position.copy(start).addScaledVector(dir, 0.035);
      band.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
      b.add(band);
    }

    // Notebook resting on the left thigh, tilted toward the eye.
    const nb = new THREE.Group();
    nb.position.set(-0.16, 0.955, -1.735);
    nb.rotation.order = 'YXZ';
    nb.rotation.y = 0.34;
    nb.rotation.x = -0.72;
    nb.rotation.z = 0.06;
    b.add(nb);
    const coverMat = new THREE.MeshStandardMaterial({ color: 0x241c2b, roughness: 0.7 });
    const cover = box(0.215, 0.007, 0.295, coverMat);
    cover.position.y = -0.006;
    nb.add(cover);
    const pagesMat = new THREE.MeshStandardMaterial({ color: 0xe8dfd2, roughness: 0.9 });
    const pages = box(0.207, 0.005, 0.287, pagesMat);
    pages.position.y = 0.0005;
    nb.add(pages);
    const pageTex = createNotebookPageTexture();
    pageTex.anisotropy = 4;
    const page = new THREE.Mesh(
      new THREE.PlaneGeometry(0.2, 0.28),
      new THREE.MeshStandardMaterial({ map: pageTex, roughness: 0.92, metalness: 0 }),
    );
    page.rotation.x = -Math.PI / 2;
    page.position.y = 0.0036;
    nb.add(page);
    const spiralMat = new THREE.MeshStandardMaterial({ color: 0x3b3944, roughness: 0.35, metalness: 0.8 });
    for (let i = 0; i < 9; i++) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.006, 0.0014, 6, 10), spiralMat);
      ring.position.set(-0.104, 0.003, -0.12 + i * 0.03);
      ring.rotation.y = Math.PI / 2;
      nb.add(ring);
    }
    // Pen lying on the page.
    const pen = new THREE.Group();
    pen.position.set(0.045, 0.008, 0.045);
    pen.rotation.y = 0.5;
    nb.add(pen);
    const penMat = new THREE.MeshStandardMaterial({ color: 0x1d1a24, roughness: 0.35, metalness: 0.5 });
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.0045, 0.13, 10), penMat);
    barrel.rotation.x = Math.PI / 2;
    pen.add(barrel);
    const clip = box(0.004, 0.004, 0.035, new THREE.MeshStandardMaterial({ color: 0xff7ac2, roughness: 0.4 }));
    clip.position.set(0, 0.006, 0.04);
    pen.add(clip);

    // Chair armrest, bottom-left of the default view.
    const chairMat = new THREE.MeshStandardMaterial({ color: 0x121118, roughness: 0.58, metalness: 0.1 });
    const pad = limb(v3(-0.475, 0.878, -1.93), v3(-0.45, 0.884, -1.68), 0.036, chairMat, 14);
    pad.scale.set(1, 1, 0.9);
    b.add(pad);
    const post = box(0.032, 0.24, 0.045, chairMat);
    post.position.set(-0.468, 0.75, -1.8);
    b.add(post);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.036, 12, 8), chairMat);
    cap.position.set(-0.452, 0.884, -1.69);
    cap.scale.set(1, 1, 1.2);
    b.add(cap);
  }

  applyQuality(lowQuality) {
    this.lowQuality = lowQuality;
    const mirrorOn = !lowQuality && !this.isAppleMobile && !this.renderer?.xr?.isPresenting;
    if (this.reflector) this.reflector.visible = mirrorOn;
    if (this.overlayMat) {
      this.overlayMat.opacity = mirrorOn ? 0.74 : 1.0;
      this.overlayMat.transparent = mirrorOn;
      this.overlayMat.depthWrite = !mirrorOn;
      this.overlayMat.needsUpdate = true;
    }
  }

  /** Vertical offset for the foreground body (synced to breathing). */
  setLift(lift) {
    this.bodyGroup.position.y = lift;
  }

  update() {
    if (this.renderer?.xr?.isPresenting) this.applyQuality(this.lowQuality);
  }
}
