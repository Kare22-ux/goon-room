import * as THREE from 'three';
import { DESK } from './constants.js';

// Shared materials and geometries so the nine monitors stay cheap to draw.
const bezelMat = new THREE.MeshStandardMaterial({ color: 0x0a0b10, roughness: 0.38, metalness: 0.5 });
const housingMat = new THREE.MeshStandardMaterial({ color: 0x0f1016, roughness: 0.66, metalness: 0.3 });
const standMat = new THREE.MeshStandardMaterial({ color: 0x13141a, roughness: 0.42, metalness: 0.68 });
const baseMat = new THREE.MeshStandardMaterial({ color: 0x0d0e13, roughness: 0.3, metalness: 0.78 });
const offMat = new THREE.MeshStandardMaterial({ color: 0x05060b, roughness: 0.12, metalness: 0.6, envMapIntensity: 1.6 });
const glassMat = new THREE.MeshPhysicalMaterial({
  color: 0x17131f,
  roughness: 0.06,
  metalness: 0.0,
  clearcoat: 1,
  clearcoatRoughness: 0.04,
  transparent: true,
  opacity: 0.15,
  depthWrite: false,
  envMapIntensity: 1.8,
});

const VIGNETTE_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// Soft LCD look: gentle corner vignette plus a slight backlight falloff near the edges.
const VIGNETTE_FRAGMENT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float d = length(p * vec2(0.9, 1.04));
    float vig = smoothstep(0.58, 1.42, d);
    float edgeX = smoothstep(0.86, 1.0, abs(p.x));
    float edgeY = smoothstep(0.84, 1.0, abs(p.y));
    float a = clamp(vig * 0.5 + (edgeX + edgeY) * 0.22, 0.0, 0.82);
    gl_FragColor = vec4(0.0, 0.0, 0.0, a);
  }
`;

const vignetteMat = new THREE.ShaderMaterial({
  vertexShader: VIGNETTE_VERTEX,
  fragmentShader: VIGNETTE_FRAGMENT,
  transparent: true,
  depthWrite: false,
  toneMapped: false,
});

function box(w, h, d, material) {
  return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
}

/**
 * Builds one monitor assembly: thin bezel, rear housing, stand or wall bracket,
 * the picture plane, an LCD vignette overlay, a clearcoat glass layer and a power LED.
 * Picture geometry is created per monitor because framing crops its UVs.
 */
export function createMonitor(descriptor) {
  const { width: W, height: H, position, rotation, mount, orientation } = descriptor;
  const group = new THREE.Group();
  group.name = descriptor.id;
  group.position.set(position.x, position.y, position.z);
  group.rotation.set(rotation.x || 0, rotation.y || 0, rotation.z || 0);

  const bar = 0.013;
  const bezelDepth = 0.034;
  const bars = [
    [bar, H + bar * 2, bezelDepth, -(W / 2 + bar / 2), 0],
    [bar, H + bar * 2, bezelDepth, W / 2 + bar / 2, 0],
    [W, bar, bezelDepth, 0, H / 2 + bar / 2],
    [W, bar, bezelDepth, 0, -(H / 2 + bar / 2)],
  ];
  for (const [bw, bh, bd, bx, by] of bars) {
    const mesh = box(bw, bh, bd, bezelMat);
    mesh.position.set(bx, by, 0.003);
    group.add(mesh);
  }

  // Rear housing with a slightly raised electronics bulge.
  const housing = box(W * 0.86, H * 0.86, 0.03, housingMat);
  housing.position.z = -0.028;
  group.add(housing);
  const bulge = box(W * 0.56, H * 0.58, 0.016, housingMat);
  bulge.position.z = -0.048;
  group.add(bulge);

  // Picture group: the media surface plus the LCD vignette overlay.
  const pictureGroup = new THREE.Group();
  const pictureGeometry = new THREE.PlaneGeometry(1, 1);
  const pictureMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, fog: false });
  const pictureMesh = new THREE.Mesh(pictureGeometry, pictureMaterial);
  pictureMesh.scale.set(W, H, 1);
  pictureMesh.position.z = 0.004;
  pictureMesh.frustumCulled = false;
  const overlayMesh = new THREE.Mesh(pictureGeometry, vignetteMat);
  overlayMesh.scale.set(W, H, 1);
  overlayMesh.position.z = 0.007;
  overlayMesh.renderOrder = 1;
  pictureGroup.add(pictureMesh, overlayMesh);
  group.add(pictureGroup);

  // Off surface: dark glossy slab visible when the monitor is powered down.
  const offMesh = new THREE.Mesh(pictureGeometry, offMat);
  offMesh.scale.set(W, H, 1);
  offMesh.position.z = 0.0045;
  offMesh.visible = false;
  group.add(offMesh);

  // Glass layer in front of the picture; picks up the room environment reflection.
  const glassMesh = new THREE.Mesh(pictureGeometry, glassMat);
  glassMesh.scale.set(W, H * 1.0, 1);
  glassMesh.position.z = 0.016;
  glassMesh.renderOrder = 2;
  group.add(glassMesh);

  // Power LED on the lower bezel; colour is switched between on and standby.
  const ledMaterial = new THREE.MeshBasicMaterial({ color: 0xffc4e6, toneMapped: false, fog: false });
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.0026, 10, 8), ledMaterial);
  led.position.set(W / 2 - 0.024, -(H / 2 + bar / 2), 0.022);
  group.add(led);

  if (mount === 'wall') {
    const bracket = box(0.14, 0.09, 0.034, standMat);
    bracket.position.set(0, 0, -0.045);
    group.add(bracket);
  } else {
    const monitorBottom = -(H / 2 + bar);
    const baseLocalY = DESK.top + 0.008 - position.y;
    const neckLen = Math.max(0.04, monitorBottom - baseLocalY);
    const neck = box(0.032, neckLen, 0.02, standMat);
    neck.position.set(0, monitorBottom - neckLen / 2 + 0.004, -0.02);
    group.add(neck);
    const mountPad = box(0.085, 0.06, 0.018, standMat);
    mountPad.position.set(0, monitorBottom - 0.035, -0.022);
    group.add(mountPad);
    const portrait = orientation === 'portrait';
    const base = box(portrait ? 0.15 : 0.22, 0.014, portrait ? 0.19 : 0.15, baseMat);
    base.position.set(0, baseLocalY, -0.035);
    group.add(base);
  }

  return {
    group,
    pictureGroup,
    pictureMesh,
    pictureMaterial,
    pictureGeometry,
    overlayMesh,
    glassMesh,
    offMesh,
    ledMaterial,
    setPowered(on) {
      pictureGroup.visible = on;
      offMesh.visible = !on;
      if (on) {
        ledMaterial.color.setRGB(1.0, 0.72, 0.9);
      } else {
        ledMaterial.color.setRGB(0.22, 0.11, 0.04);
      }
    },
  };
}
