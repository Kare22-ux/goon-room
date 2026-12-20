import { clamp } from './utils/math.js';
import { safeLocalStorageGet, safeLocalStorageRemove, safeLocalStorageSet } from './utils/dom.js';

const STORAGE_KEY = 'roomsim:settings:v1';
const ADULTS_KEY = 'roomsim:adults-confirmed:v1';
const FRAMINGS = ['fill', 'whole', 'threeAcross'];
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

export const DEFAULT_SETTINGS = Object.freeze({
  version: 1,
  lights: {
    ledColor: '#3fd8ff',
    ledBrightness: 0.7,
    neonColor: '#ff4fb8',
    neonBrightness: 0.75,
    screenGlow: 0.85,
    haze: 0.35,
  },
  media: {
    soundOn: false,
    volume: 0.6,
    framing: 'fill',
    vapeVolume: 0.65,
  },
  accessibility: {
    calmMode: true,
    lowQuality: false,
  },
  vr: {
    ipd: 63,
    distortion: 0.18,
    smoothing: 0.55,
  },
  props: {
    fanOn: false,
    lampOn: true,
    blindsOpen: true,
    radioOn: false,
  },
  layout: {
    screens: Array(9).fill(null),
    posters: Array(4).fill(null),
    media: {},
  },
});

function clone(value) {
  return typeof structuredClone === 'function' ? structuredClone(value) : JSON.parse(JSON.stringify(value));
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function mergeKnown(base, extra) {
  if (Array.isArray(base)) return Array.isArray(extra) ? clone(extra) : clone(base);
  if (isPlainObject(base)) {
    if (!isPlainObject(extra)) return clone(base);
    const keys = Object.keys(base);
    if (keys.length === 0) return clone(extra); // dynamic maps such as layout.media
    const result = {};
    for (const key of keys) result[key] = key in extra ? mergeKnown(base[key], extra[key]) : clone(base[key]);
    return result;
  }
  if (typeof extra !== typeof base) return base;
  if (typeof base === 'number' && !Number.isFinite(extra)) return base;
  return extra;
}

function sanitize(state) {
  const num = (value, min, max, fallback) => {
    const n = Number(value);
    return Number.isFinite(n) ? clamp(n, min, max) : fallback;
  };
  const hex = (value, fallback) => (typeof value === 'string' && HEX_COLOR.test(value) ? value.toLowerCase() : fallback);

  state.lights.ledColor = hex(state.lights.ledColor, DEFAULT_SETTINGS.lights.ledColor);
  state.lights.neonColor = hex(state.lights.neonColor, DEFAULT_SETTINGS.lights.neonColor);
  state.lights.ledBrightness = num(state.lights.ledBrightness, 0, 1, 0.7);
  state.lights.neonBrightness = num(state.lights.neonBrightness, 0, 1, 0.75);
  state.lights.screenGlow = num(state.lights.screenGlow, 0, 1, 0.85);
  state.lights.haze = num(state.lights.haze, 0, 1, 0.35);

  state.media.soundOn = Boolean(state.media.soundOn);
  state.media.volume = num(state.media.volume, 0, 1, 0.6);
  state.media.vapeVolume = num(state.media.vapeVolume, 0, 1, 0.65);
  if (!FRAMINGS.includes(state.media.framing)) state.media.framing = 'fill';

  state.accessibility.calmMode = state.accessibility.calmMode !== false;
  state.accessibility.lowQuality = Boolean(state.accessibility.lowQuality);

  state.vr.ipd = num(state.vr.ipd, 55, 72, 63);
  state.vr.distortion = num(state.vr.distortion, 0, 0.6, 0.18);
  state.vr.smoothing = num(state.vr.smoothing, 0, 1, 0.55);

  state.props.fanOn = Boolean(state.props.fanOn);
  state.props.lampOn = state.props.lampOn !== false;
  state.props.blindsOpen = state.props.blindsOpen !== false;
  state.props.radioOn = Boolean(state.props.radioOn);

  const screens = Array.isArray(state.layout.screens) ? state.layout.screens : [];
  const posters = Array.isArray(state.layout.posters) ? state.layout.posters : [];
  state.layout.screens = Array.from({ length: 9 }, (_, i) => (typeof screens[i] === 'string' ? screens[i] : null));
  state.layout.posters = Array.from({ length: 4 }, (_, i) => (typeof posters[i] === 'string' ? posters[i] : null));
  state.layout.media = isPlainObject(state.layout.media) ? state.layout.media : {};
  return state;
}

function loadState() {
  const raw = safeLocalStorageGet(STORAGE_KEY);
  if (!raw) return sanitize(clone(DEFAULT_SETTINGS));
  try {
    return sanitize(mergeKnown(clone(DEFAULT_SETTINGS), JSON.parse(raw)));
  } catch {
    return sanitize(clone(DEFAULT_SETTINGS));
  }
}

export function readAdultConfirmation() {
  const raw = safeLocalStorageGet(ADULTS_KEY);
  if (!raw) return false;
  try {
    const data = JSON.parse(raw);
    return data?.confirmed === true;
  } catch {
    return raw === 'true';
  }
}

export function writeAdultConfirmation(confirmed) {
  if (confirmed) {
    safeLocalStorageSet(ADULTS_KEY, JSON.stringify({ confirmed: true, at: new Date().toISOString() }));
  } else {
    safeLocalStorageRemove(ADULTS_KEY);
  }
}

/** Persistent, validated app settings. Emits `settings:changed` with `{ path, value, state }`. */
export class Settings {
  constructor(bus) {
    this.bus = bus;
    this.state = loadState();
    this._saveTimer = null;
  }

  get(path) {
    return path.split('.').reduce((acc, key) => (acc == null ? acc : acc[key]), this.state);
  }

  set(path, value) {
    const keys = path.split('.');
    let target = this.state;
    for (let i = 0; i < keys.length - 1; i++) target = target[keys[i]];
    if (!target) return;
    target[keys[keys.length - 1]] = value;
    this.bus.emit('settings:changed', { path, value, state: this.state });
    this.scheduleSave();
  }

  /** Replace the layout wholesale and notify listeners once. */
  setLayout(layout) {
    this.state.layout = layout;
    this.bus.emit('settings:changed', { path: 'layout', value: layout, state: this.state });
    this.scheduleSave();
  }

  scheduleSave(delay = 220) {
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => this.flush(), delay);
  }

  flush() {
    clearTimeout(this._saveTimer);
    this._saveTimer = null;
    safeLocalStorageSet(STORAGE_KEY, JSON.stringify(this.state));
  }

  resetAll() {
    clearTimeout(this._saveTimer);
    this.state = sanitize(clone(DEFAULT_SETTINGS));
    safeLocalStorageRemove(STORAGE_KEY);
    writeAdultConfirmation(false);
    this.bus.emit('settings:changed', { path: '*', value: null, state: this.state });
  }
}
