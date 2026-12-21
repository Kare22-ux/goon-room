// Shared world dimensions and layout. All units are metres.
export const ROOM = {
  width: 4.2,
  depth: 4.6,
  height: 2.6,
  halfW: 2.1,
  halfD: 2.3,
};

// Seated eye height at the desk, about 0.75 m from the centre screen.
export const CAMERA_BASE = { x: 0, y: 1.18, z: -1.3 };
export const CAMERA_DEFAULT_PITCH = -0.075;
export const CAMERA_BASE_FOV = 62;

export const DESK = {
  top: 0.74,
  width: 2.2,
  depth: 0.72,
  halfW: 1.1,
  centerZ: -1.92,
  frontZ: -1.56,
  backZ: -2.28,
};

// Horizontal row groups used by the "Mirror row" framing option:
// 0 = lower desk row, 1 = stacked upper pair, 2 = wall pair.
export const MIRROR_ROWS = [
  [0, 2, 3, 5, 6],
  [1, 4],
  [7, 8],
];

// Explicit list of the nine screens. `position` is the centre of the picture.
export const SCREENS = [
  {
    id: 'screen-0',
    name: 'Far-left',
    orientation: 'portrait',
    mount: 'desk',
    row: 0,
    position: { x: -0.6, y: 1.16, z: -1.95 },
    rotation: { x: 0, y: 0.36, z: 0 },
    width: 0.23,
    height: 0.42,
  },
  {
    id: 'screen-1',
    name: 'Upper-left',
    orientation: 'landscape',
    mount: 'desk',
    row: 1,
    position: { x: -0.42, y: 1.285, z: -2.03 },
    rotation: { x: 0, y: 0.1, z: 0 },
    width: 0.36,
    height: 0.205,
  },
  {
    id: 'screen-2',
    name: 'Lower-left',
    orientation: 'landscape',
    mount: 'desk',
    row: 0,
    position: { x: -0.42, y: 1.01, z: -2.03 },
    rotation: { x: 0, y: 0.09, z: 0 },
    width: 0.36,
    height: 0.205,
  },
  {
    id: 'screen-3',
    name: 'Centre',
    orientation: 'landscape',
    mount: 'desk',
    row: 0,
    position: { x: 0, y: 1.13, z: -2.06 },
    rotation: { x: 0, y: 0, z: 0 },
    width: 0.47,
    height: 0.265,
  },
  {
    id: 'screen-4',
    name: 'Upper-right',
    orientation: 'landscape',
    mount: 'desk',
    row: 1,
    position: { x: 0.42, y: 1.285, z: -2.03 },
    rotation: { x: 0, y: -0.1, z: 0 },
    width: 0.36,
    height: 0.205,
  },
  {
    id: 'screen-5',
    name: 'Lower-right',
    orientation: 'landscape',
    mount: 'desk',
    row: 0,
    position: { x: 0.42, y: 1.01, z: -2.03 },
    rotation: { x: 0, y: -0.09, z: 0 },
    width: 0.36,
    height: 0.205,
  },
  {
    id: 'screen-6',
    name: 'Far-right',
    orientation: 'portrait',
    mount: 'desk',
    row: 0,
    position: { x: 0.6, y: 1.16, z: -1.95 },
    rotation: { x: 0, y: -0.36, z: 0 },
    width: 0.23,
    height: 0.42,
  },
  {
    id: 'screen-7',
    name: 'Wall left',
    orientation: 'landscape',
    mount: 'wall',
    row: 2,
    position: { x: -0.52, y: 1.97, z: -2.25 },
    rotation: { x: 0, y: 0, z: 0 },
    width: 0.78,
    height: 0.44,
  },
  {
    id: 'screen-8',
    name: 'Wall right',
    orientation: 'landscape',
    mount: 'wall',
    row: 2,
    position: { x: 0.52, y: 1.97, z: -2.25 },
    rotation: { x: 0, y: 0, z: 0 },
    width: 0.78,
    height: 0.44,
  },
];

export const SCREEN_COUNT = SCREENS.length;
export const POSTER_COUNT = 4;

export const POSTERS = [
  {
    id: 'poster-0',
    wall: 'left',
    position: { x: -2.075, y: 1.55, z: -0.55 },
    rotationY: Math.PI / 2,
    width: 0.52,
    height: 0.68,
  },
  {
    id: 'poster-1',
    wall: 'right',
    position: { x: 2.075, y: 1.55, z: 0.35 },
    rotationY: -Math.PI / 2,
    width: 0.52,
    height: 0.68,
  },
  {
    id: 'poster-2',
    wall: 'back',
    position: { x: -0.97, y: 2.02, z: 2.275 },
    rotationY: Math.PI,
    width: 0.42,
    height: 0.55,
  },
  {
    id: 'poster-3',
    wall: 'back',
    position: { x: -0.35, y: 2.02, z: 2.275 },
    rotationY: Math.PI,
    width: 0.42,
    height: 0.55,
  },
];

// Soft pink neon sign on the right wall near the desk corner.
export const NEON_SIGN = {
  position: { x: 2.075, y: 1.72, z: -1.05 },
  rotationY: -Math.PI / 2,
  width: 1.0,
  height: 0.375,
};

// Night window with blinds on the left wall.
export const WINDOW_BLIND = {
  position: { x: -2.075, y: 1.45, z: 0.9 },
  rotationY: Math.PI / 2,
  width: 1.05,
  height: 0.9,
};

// Warm fairy lights strung in sagging swags along the front wall behind the monitors.
export const FAIRY_LIGHTS = {
  wallZ: -2.26,
  hookY: 2.42,
  sag: 0.2,
  hooks: [-2.0, -1.0, 0, 1.0, 2.0],
  bulbCount: 46,
};

// Door on the back wall (right side).
export const DOOR = { x: 1.25, z: 2.27, width: 0.86, height: 2.05 };

// Shelf with small props and a plant on the back wall.
export const SHELF = { x: -0.65, y: 1.42, z: 2.17, width: 1.25, depth: 0.2, thickness: 0.03 };

// Console cabinet (lamp + radio) against the left wall near the front corner.
export const CABINET = { x: -1.86, z: -1.55, rotationY: Math.PI / 2 };

// Decorative objects on the desk (world coordinates).
export const DESK_LAYOUT = {
  mat: { x: 0.02, z: -1.9, width: 0.88, depth: 0.36 },
  keyboard: { x: 0, z: -1.93, yaw: 0.015 },
  mouse: { x: 0.55, z: -1.92 },
  vape: { x: 0.31, y: 0.741, z: -1.84 },
  drink: { x: -0.66, z: -1.97 },
  usb: { x: -0.33, z: -1.79 },
  speaker: { x: 0.86, z: -1.99 },
};

// Vape trigger helper: where the vape sits on the desk.
export const VAPE_POSITION = DESK_LAYOUT.vape;
