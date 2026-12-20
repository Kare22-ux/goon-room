// Shared world dimensions and layout. All units are metres.
export const ROOM = {
  width: 11.2,
  depth: 12.4,
  height: 5.2,
  halfW: 5.6,
  halfD: 6.2,
};

export const CAMERA_BASE = { x: 0, y: 1.65, z: 0.35 };

export const SCREEN_GRID = {
  cols: 3,
  rows: 3,
  width: 2.62,
  height: 1.18,
  gapX: 0.18,
  gapY: 0.16,
  centerY: 2.9,
  z: -6.08,
};

export function screenPosition(col, row) {
  return {
    x: (col - 1) * (SCREEN_GRID.width + SCREEN_GRID.gapX),
    y: SCREEN_GRID.centerY + (1 - row) * (SCREEN_GRID.height + SCREEN_GRID.gapY),
    z: SCREEN_GRID.z,
  };
}

export const POSTERS = [
  { id: 'poster-0', wall: 'left', position: { x: -5.565, y: 2.95, z: -3.55 }, rotationY: Math.PI / 2, width: 1.35, height: 1.8 },
  { id: 'poster-1', wall: 'left', position: { x: -5.565, y: 2.95, z: -1.35 }, rotationY: Math.PI / 2, width: 1.35, height: 1.8 },
  { id: 'poster-2', wall: 'right', position: { x: 5.565, y: 2.95, z: -3.55 }, rotationY: -Math.PI / 2, width: 1.35, height: 1.8 },
  { id: 'poster-3', wall: 'right', position: { x: 5.565, y: 2.95, z: -1.35 }, rotationY: -Math.PI / 2, width: 1.35, height: 1.8 },
];

export const NEON_SIGN = { position: { x: 5.495, y: 3.55, z: 1.85 }, rotationY: -Math.PI / 2, width: 3.05, height: 1.15 };

export const WINDOW_BLIND = { position: { x: -5.575, y: 2.62, z: 1.85 }, rotationY: Math.PI / 2, width: 2.5, height: 1.95 };

export const SCREEN_COUNT = 9;
export const POSTER_COUNT = 4;
