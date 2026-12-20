import * as THREE from 'three';

export const INVISIBLE_HIT_MATERIAL = new THREE.MeshBasicMaterial({ visible: false });

export function propBox(w, h, d, material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  mesh.rotation.set(rx, ry, rz);
  return mesh;
}

export function propCylinder(radiusTop, radiusBottom, height, segments, material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments), material);
  mesh.position.set(x, y, z);
  mesh.rotation.set(rx, ry, rz);
  return mesh;
}

export function hitBox(w, h, d, x = 0, y = 0, z = 0) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), INVISIBLE_HIT_MATERIAL);
  mesh.position.set(x, y, z);
  return mesh;
}

export function worldBox(center, size) {
  return new THREE.Box3().setFromCenterAndSize(
    new THREE.Vector3(center.x, center.y, center.z),
    new THREE.Vector3(size.x, size.y, size.z),
  );
}
