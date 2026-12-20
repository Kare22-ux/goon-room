import * as THREE from 'three';
import { POSTER_COUNT, POSTERS, SCREEN_COUNT, SCREEN_GRID, screenPosition } from './constants.js';
import { clamp, uid } from './utils/math.js';
import {
  applyCoverUV,
  averageColorOfCanvas,
  createPosterPlaceholder,
  createScreenPlaceholder,
  resetFullUV,
} from './utils/textures.js';

const SAMPLE_SECONDS = 0.45;

function withTimeout(promise, ms, message) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message || 'Timed out')), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function truncate(name, max = 26) {
  const clean = String(name || 'Untitled').replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/**
 * Owns the 9 screens, 4 posters and every user media item.
 * Files stay on-device: blobs are kept in memory through object URLs and mirrored
 * into IndexedDB for reloads. Average colours are sampled periodically and sent
 * to Lighting through the `media:screenColor` event.
 */
export class MediaManager {
  constructor({ scene, bus, settings, db, renderer, cameraRig, domElement }) {
    this.scene = scene;
    this.bus = bus;
    this.settings = settings;
    this.db = db;
    this.renderer = renderer;
    this.cameraRig = cameraRig;
    this.canvas = domElement;

    this.media = new Map();
    this.screenDisplays = [];
    this.posterDisplays = [];
    this.screenIds = Array(SCREEN_COUNT).fill(null);
    this.posterIds = Array(POSTER_COUNT).fill(null);
    this.pendingPicker = null;
    this._dropTarget = null;
    this._sampleTimer = SAMPLE_SECONDS;
    this._warnedPersistence = false;
    this._restoring = false;

    this.sampleCanvas = document.createElement('canvas');
    this.sampleCanvas.width = 24;
    this.sampleCanvas.height = 24;
    this.sampleCtx = this.sampleCanvas.getContext('2d', { willReadFrequently: true });
    this.raycaster = new THREE.Raycaster();
    this.videoHost = document.getElementById('video-host') || document.body.appendChild(document.createElement('div'));
    this.videoHost.className = 'video-host';

    this.frameMaterial = new THREE.MeshStandardMaterial({ color: 0x08090f, roughness: 0.4, metalness: 0.68 });
    this.posterFrameMaterial = new THREE.MeshStandardMaterial({ color: 0x3a2c27, roughness: 0.46, metalness: 0.38 });
    this.posterLinerMaterial = new THREE.MeshStandardMaterial({ color: 0x8a6e4c, roughness: 0.36, metalness: 0.62 });
    this.glassMaterial = new THREE.MeshBasicMaterial({ color: 0x020308, toneMapped: false });
  }

  init() {
    for (let i = 0; i < SCREEN_COUNT; i++) this._createScreenDisplay(i);
    for (let i = 0; i < POSTER_COUNT; i++) this._createPosterDisplay(i);
    this._bindEvents();
    this._refreshDisplays(true);
    this.ready = this._restoreLayout();
    return this;
  }

  // ---------------------------------------------------------------- displays

  _createScreenDisplay(index) {
    const row = Math.floor(index / SCREEN_GRID.cols);
    const col = index % SCREEN_GRID.cols;
    const pos = screenPosition(col, row);
    const W = SCREEN_GRID.width;
    const H = SCREEN_GRID.height;
    const group = new THREE.Group();
    group.position.set(pos.x, pos.y, pos.z);
    group.name = `screen-${index}`;

    const glass = new THREE.Mesh(new THREE.PlaneGeometry(W, H), this.glassMaterial);
    glass.position.z = 0.004;
    group.add(glass);

    const gap = 0.03;
    const bar = 0.048;
    const depth = 0.072;
    const frameParts = [
      [bar, H + gap * 2 + bar, depth, -(W / 2 + gap + bar / 2), 0],
      [bar, H + gap * 2 + bar, depth, W / 2 + gap + bar / 2, 0],
      [W + gap * 2 + bar * 2, bar, depth, 0, H / 2 + gap + bar / 2],
      [W + gap * 2 + bar * 2, bar, depth, 0, -(H / 2 + gap + bar / 2)],
    ];
    for (const [w, h, d, x, y] of frameParts) {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), this.frameMaterial);
      mesh.position.set(x, y, 0.022);
      group.add(mesh);
    }

    const placeholder = createScreenPlaceholder(index);
    const geometry = new THREE.PlaneGeometry(1, 1);
    const material = new THREE.MeshBasicMaterial({ map: placeholder.texture, color: 0xffffff });
    const mediaMesh = new THREE.Mesh(geometry, material);
    mediaMesh.position.z = 0.03;
    mediaMesh.scale.set(W, H, 1);
    mediaMesh.frustumCulled = false;
    group.add(mediaMesh);

    const anchor = new THREE.Object3D();
    anchor.position.set(0, H / 2 + 0.15, 0.08);
    group.add(anchor);

    this.scene.add(group);

    const display = {
      kind: 'screen',
      index,
      id: `screen-${index}`,
      title: `Screen ${index + 1}`,
      group,
      mediaMesh,
      geometry,
      material,
      placeholderTexture: placeholder.texture,
      placeholderColor: new THREE.Color(placeholder.avgColor.r, placeholder.avgColor.g, placeholder.avgColor.b),
      width: W,
      height: H,
      aspect: W / H,
      anchor,
      mediaId: null,
      focusPoint: new THREE.Vector3(pos.x, pos.y, pos.z + 0.03),
    };
    mediaMesh.userData.display = { kind: 'screen', index };
    this.screenDisplays.push(display);

    this.bus.emit('interactable:register', {
      id: display.id,
      kind: 'screen',
      index,
      title: display.title,
      help: `${display.title} — tap to load media, double-tap to lean in.`,
      anchor,
      hitObjects: [mediaMesh],
      highlightObject: group,
      highlightPad: 0.035,
      getLabel: () => this._screenLabel(index),
      lean: { point: display.focusPoint, fov: 36, distance: 0.52 },
      onActivate: ({ source }) => this.openPicker({ kind: 'screen', index }, { source }),
    });
  }

  _createPosterDisplay(index) {
    const cfg = POSTERS[index];
    const W = cfg.width;
    const H = cfg.height;
    const group = new THREE.Group();
    group.position.set(cfg.position.x, cfg.position.y, cfg.position.z);
    group.rotation.y = cfg.rotationY;
    group.name = cfg.id;

    const glass = new THREE.Mesh(new THREE.PlaneGeometry(W, H), this.glassMaterial);
    glass.position.z = 0.005;
    group.add(glass);

    const bar = 0.075;
    const gap = 0.022;
    const depth = 0.07;
    const outer = [
      [bar, H + (gap + bar) * 2, depth, -(W / 2 + gap + bar / 2), 0],
      [bar, H + (gap + bar) * 2, depth, W / 2 + gap + bar / 2, 0],
      [W + (gap + bar) * 2, bar, depth, 0, H / 2 + gap + bar / 2],
      [W + (gap + bar) * 2, bar, depth, 0, -(H / 2 + gap + bar / 2)],
    ];
    for (const [w, h, d, x, y] of outer) {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), this.posterFrameMaterial);
      mesh.position.set(x, y, 0.028);
      group.add(mesh);
    }
    const lip = 0.016;
    const inner = [
      [lip, H + lip * 2, 0.02, -(W / 2 + lip / 2), 0],
      [lip, H + lip * 2, 0.02, W / 2 + lip / 2, 0],
      [W + lip * 2, lip, 0.02, 0, H / 2 + lip / 2],
      [W + lip * 2, lip, 0.02, 0, -(H / 2 + lip / 2)],
    ];
    for (const [w, h, d, x, y] of inner) {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), this.posterLinerMaterial);
      mesh.position.set(x, y, 0.058);
      group.add(mesh);
    }

    const placeholder = createPosterPlaceholder(index);
    const geometry = new THREE.PlaneGeometry(1, 1);
    const material = new THREE.MeshBasicMaterial({ map: placeholder.texture, color: 0xffffff });
    const mediaMesh = new THREE.Mesh(geometry, material);
    mediaMesh.position.z = 0.034;
    mediaMesh.scale.set(W, H, 1);
    mediaMesh.frustumCulled = false;
    group.add(mediaMesh);

    const anchor = new THREE.Object3D();
    anchor.position.set(0, H / 2 + 0.28, 0.08);
    group.add(anchor);

    this.scene.add(group);

    const display = {
      kind: 'poster',
      index,
      id: cfg.id,
      title: `Poster ${index + 1}`,
      group,
      mediaMesh,
      geometry,
      material,
      placeholderTexture: placeholder.texture,
      placeholderColor: new THREE.Color(placeholder.avgColor.r, placeholder.avgColor.g, placeholder.avgColor.b),
      width: W,
      height: H,
      aspect: W / H,
      anchor,
      mediaId: null,
      focusPoint: new THREE.Vector3(cfg.position.x, cfg.position.y, cfg.position.z),
    };
    mediaMesh.userData.display = { kind: 'poster', index };
    this.posterDisplays.push(display);

    this.bus.emit('interactable:register', {
      id: display.id,
      kind: 'poster',
      index,
      title: display.title,
      help: `${display.title} — tap to load an image or video, double-tap to lean in.`,
      anchor,
      hitObjects: [mediaMesh],
      highlightObject: group,
      highlightPad: 0.045,
      getLabel: () => this._posterLabel(index),
      lean: { point: display.focusPoint, fov: 40, distance: 0.42 },
      onActivate: ({ source }) => this.openPicker({ kind: 'poster', index }, { source }),
    });
  }

  // --------------------------------------------------------------- resolving

  _resolveScreenEntry(index, framing = this.settings.state.media.framing) {
    if (framing === 'threeAcross') {
      const row = Math.floor(index / 3);
      for (let col = 0; col < 3; col++) {
        const id = this.screenIds[row * 3 + col];
        if (id && this.media.has(id)) return this.media.get(id);
      }
      return null;
    }
    const id = this.screenIds[index];
    return id && this.media.has(id) ? this.media.get(id) : null;
  }

  _screenLabel(index) {
    const entry = this._resolveScreenEntry(index);
    if (entry) return `Screen ${index + 1} · ${truncate(entry.name)} · tap to replace`;
    return `Screen ${index + 1} · empty — tap to load media`;
  }

  _posterLabel(index) {
    const id = this.posterIds[index];
    const entry = id ? this.media.get(id) : null;
    if (entry) return `Poster ${index + 1} · ${truncate(entry.name)} · tap to replace`;
    return `Poster ${index + 1} · empty — tap to load art`;
  }

  _targetLabel(target) {
    return target.kind === 'poster' ? `Poster ${target.index + 1}` : `Screen ${target.index + 1}`;
  }

  // -------------------------------------------------------- display updating

  _applyToDisplay(display, entry, framing) {
    display.mediaId = entry?.id ?? null;
    if (!entry) {
      display.material.map = display.placeholderTexture;
      display.material.color.setScalar(0.94);
      resetFullUV(display.geometry);
      display.mediaMesh.scale.set(display.width, display.height, 1);
      display.material.needsUpdate = true;
      return;
    }

    const srcAspect = clamp(entry.aspect || 16 / 9, 0.05, 20);
    display.material.map = entry.texture;
    display.material.color.setScalar(1.24);
    if (framing === 'whole') {
      let w = display.width;
      let h = display.height;
      if (srcAspect > display.aspect) h = display.width / srcAspect;
      else w = display.height * srcAspect;
      display.mediaMesh.scale.set(w, h, 1);
      resetFullUV(display.geometry);
    } else {
      display.mediaMesh.scale.set(display.width, display.height, 1);
      applyCoverUV(display.geometry, srcAspect, display.aspect);
    }
    display.material.needsUpdate = true;
  }

  _refreshDisplays(emit = true) {
    const framing = this.settings.state.media.framing;
    const fit = framing === 'whole' ? 'whole' : 'fill';
    for (let i = 0; i < SCREEN_COUNT; i++) {
      this._applyToDisplay(this.screenDisplays[i], this._resolveScreenEntry(i, framing), fit);
    }
    for (let i = 0; i < POSTER_COUNT; i++) {
      const id = this.posterIds[i];
      const entry = id ? this.media.get(id) : null;
      this._applyToDisplay(this.posterDisplays[i], entry || null, fit);
    }
    if (emit) {
      this._emitColors();
      this._emitChanged();
    }
  }

  _emitChanged() {
    const framing = this.settings.state.media.framing;
    const screens = Array.from({ length: SCREEN_COUNT }, (_, i) => {
      const entry = this._resolveScreenEntry(i, framing);
      return entry ? { id: entry.id, name: entry.name, kind: entry.kind } : null;
    });
    const posters = Array.from({ length: POSTER_COUNT }, (_, i) => {
      const id = this.posterIds[i];
      const entry = id ? this.media.get(id) : null;
      return entry ? { id: entry.id, name: entry.name, kind: entry.kind } : null;
    });
    this.bus.emit('media:changed', { screens, posters, framing });
  }

  _emitColors() {
    const framing = this.settings.state.media.framing;
    for (let i = 0; i < SCREEN_COUNT; i++) {
      const display = this.screenDisplays[i];
      const entry = this._resolveScreenEntry(i, framing);
      const color = entry?.avgColor || display.placeholderColor;
      this.bus.emit('media:screenColor', { kind: 'screen', index: i, color });
    }
  }

  // ------------------------------------------------------------ media loading

  _kindFromFile(file) {
    const type = (file.type || '').toLowerCase();
    const name = (file.name || '').toLowerCase();
    if (type.startsWith('video/') || /\.(mp4|m4v|webm|mov|ogv|ogm|mkv)$/i.test(name)) return 'video';
    if (type.startsWith('image/') || /\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i.test(name)) return 'image';
    return null;
  }

  async _loadImageEntry({ id, name, source, url, objectUrl = null, crossOrigin = false }) {
    const img = new Image();
    img.decoding = 'async';
    if (crossOrigin) img.crossOrigin = 'anonymous';
    const loaded = new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error('image'));
    });
    img.src = url;
    await withTimeout(loaded, 20000, 'Image load timed out');

    const texture = new THREE.Texture(img);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    texture.needsUpdate = true;
    const width = img.naturalWidth || img.width || 1;
    const height = img.naturalHeight || img.height || 1;
    let avgColor = { r: 0.36, g: 0.4, b: 0.55 };
    try {
      this.sampleCtx.drawImage(img, 0, 0, 24, 24);
      const data = this.sampleCtx.getImageData(0, 0, 24, 24).data;
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 8) continue;
        r += data[i];
        g += data[i + 1];
        b += data[i + 2];
        n++;
      }
      if (n) avgColor = { r: r / n / 255, g: g / n / 255, b: b / n / 255 };
    } catch {
      /* tainted canvas: keep neutral fallback colour */
    }

    return {
      id,
      name,
      kind: 'image',
      type: 'image',
      source,
      url: source === 'url' ? url : undefined,
      objectUrl,
      texture,
      image: img,
      width,
      height,
      aspect: width / height,
      avgColor,
    };
  }

  async _waitForVideo(video, timeout = 20000) {
    if (video.readyState >= 1 && video.videoWidth > 0) return;
    await withTimeout(
      new Promise((resolve, reject) => {
        const cleanup = () => {
          video.removeEventListener('loadedmetadata', onReady);
          video.removeEventListener('loadeddata', onReady);
          video.removeEventListener('error', onError);
        };
        const onReady = () => {
          if (video.videoWidth > 0) {
            cleanup();
            resolve();
          }
        };
        const onError = () => {
          cleanup();
          reject(new Error('video'));
        };
        video.addEventListener('loadedmetadata', onReady);
        video.addEventListener('loadeddata', onReady);
        video.addEventListener('error', onError);
      }),
      timeout,
      'Video load timed out',
    );
  }

  _startVideo(video) {
    try {
      const p = video.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {
      /* playback will be retried on the next user gesture */
    }
  }

  async _loadVideoEntry({ id, name, source, url, objectUrl = null, crossOrigin = false }) {
    const video = document.createElement('video');
    video.className = 'media-source';
    video.muted = true;
    video.defaultMuted = true;
    video.loop = true;
    video.autoplay = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.controls = false;
    video.disablePictureInPicture = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
    video.setAttribute('loop', '');
    video.setAttribute('muted', '');
    video.setAttribute('disablepictureinpicture', '');
    video.setAttribute('x-webkit-airplay', 'deny');
    video.setAttribute('aria-hidden', 'true');
    video.tabIndex = -1;
    if (crossOrigin) video.crossOrigin = 'anonymous';
    this.videoHost.appendChild(video);

    try {
      const ready = this._waitForVideo(video, 20000);
      video.src = url;
      video.load();
      await ready;
    } catch (error) {
      video.pause();
      video.removeAttribute('src');
      video.load();
      video.remove();
      throw error;
    }

    // Muted + inline playback starts immediately; audio is applied afterwards.
    this._startVideo(video);

    const texture = new THREE.VideoTexture(video);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    texture.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());

    const width = video.videoWidth || 16;
    const height = video.videoHeight || 9;
    return {
      id,
      name,
      kind: 'video',
      type: 'video',
      source,
      url: source === 'url' ? url : undefined,
      objectUrl,
      texture,
      video,
      width,
      height,
      aspect: width / height,
      avgColor: { r: 0.32, g: 0.38, b: 0.52 },
      sampleBlocked: false,
    };
  }

  async _createFileEntry(file, { id = null, persist = true, register = true } = {}) {
    const kind = this._kindFromFile(file);
    if (!kind) throw new Error('unsupported');
    const mediaId = id || uid('media');
    const objectUrl = URL.createObjectURL(file);
    let entry;
    try {
      const common = { id: mediaId, name: file.name || 'Untitled', source: 'file', url: objectUrl, objectUrl, crossOrigin: false };
      entry = kind === 'video' ? await this._loadVideoEntry(common) : await this._loadImageEntry(common);
    } catch (error) {
      URL.revokeObjectURL(objectUrl);
      throw error;
    }

    if (register) {
      this.media.set(mediaId, entry);
      if (entry.kind === 'video' && entry.video) {
        const { soundOn, volume } = this.settings.state.media;
        entry.video.volume = clamp(volume, 0, 1);
        entry.video.muted = !soundOn;
        if (soundOn && entry.video.paused) this._startVideo(entry.video);
      }
    }
    if (persist && !this._restoring) {
      const saved = await this.db.putFile({ id: mediaId, blob: file, name: entry.name, mime: file.type || '' });
      if (!saved && !this._warnedPersistence) {
        this._warnedPersistence = true;
        this.bus.emit('ui:toast', {
          message: 'Media is loaded for this session, but this browser would not let it be saved for next time.',
          type: 'info',
          duration: 5000,
        });
      }
    }
    return entry;
  }

  _validateUrl(raw) {
    const value = String(raw || '').trim();
    if (!value) throw new Error('Paste a direct image or video link first.');
    let parsed;
    try {
      parsed = new URL(value);
    } catch {
      throw new Error('That does not look like a valid link. Use a full http(s) URL.');
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Only http(s) image and video links are supported.');
    }
    return parsed.href;
  }

  _nameFromUrl(url) {
    try {
      const parsed = new URL(url);
      const last = parsed.pathname.split('/').filter(Boolean).pop();
      return last ? decodeURIComponent(last) : parsed.hostname;
    } catch {
      return 'Linked media';
    }
  }

  async _createUrlEntry(rawUrl, { id = null, name = null, preferredKind = null, register = true } = {}) {
    const url = this._validateUrl(rawUrl);
    const mediaId = id || uid('link');
    const looksVideo = /\.(mp4|m4v|webm|mov|ogv|ogm)(\?|#|$)/i.test(url);
    const first = preferredKind || (looksVideo ? 'video' : 'image');
    const attempt = async (kind) => {
      const common = {
        id: mediaId,
        name: name || this._nameFromUrl(url),
        source: 'url',
        url,
        objectUrl: null,
        crossOrigin: true,
      };
      return kind === 'video' ? this._loadVideoEntry(common) : this._loadImageEntry(common);
    };

    let entry = null;
    let firstError = null;
    try {
      entry = await attempt(first);
    } catch (error) {
      firstError = error;
      try {
        entry = await attempt(first === 'video' ? 'image' : 'video');
      } catch (secondError) {
        console.warn('[MediaManager] link failed to load:', firstError, secondError);
        throw new Error(
          'That link could not be loaded. It may be missing, unsupported, or the host may block embedding (CORS). Try downloading the file and choosing it from your device instead.',
        );
      }
    }
    if (register) this.media.set(mediaId, entry);
    return entry;
  }

  // -------------------------------------------------------------- placement

  _assignScreenInternal(index, mediaId) {
    if (this.settings.state.media.framing === 'threeAcross') {
      const row = Math.floor(index / 3);
      for (let col = 0; col < 3; col++) this.screenIds[row * 3 + col] = mediaId;
    } else {
      this.screenIds[index] = mediaId;
    }
  }

  _planScreenSlots(targetIndex, count, fillEmptyFirst) {
    const framing = this.settings.state.media.framing;
    if (framing === 'threeAcross') {
      if (fillEmptyFirst) {
        const rows = [0, 1, 2].filter((row) => [0, 1, 2].every((col) => !this.screenIds[row * 3 + col]));
        const allRows = [...rows, 0, 1, 2];
        const slots = [];
        const seen = new Set();
        for (const row of allRows) {
          if (seen.has(row)) continue;
          seen.add(row);
          slots.push(row * 3);
          if (slots.length >= 3) break;
        }
        return slots.slice(0, Math.min(count, 3));
      }
      const startRow = Math.floor(targetIndex / 3);
      return Array.from({ length: Math.min(count, 3) }, (_, k) => ((startRow + k) % 3) * 3);
    }

    if (!fillEmptyFirst) {
      return Array.from({ length: Math.min(count, SCREEN_COUNT) }, (_, k) => (targetIndex + k) % SCREEN_COUNT);
    }
    const empty = [];
    for (let i = 0; i < SCREEN_COUNT; i++) if (!this.screenIds[i]) empty.push(i);
    const slots = [];
    for (let k = 0; k < Math.min(count, SCREEN_COUNT); k++) {
      slots.push(k < empty.length ? empty[k] : (k - empty.length) % SCREEN_COUNT);
    }
    return slots;
  }

  _pruneUnusedMedia() {
    const used = new Set([...this.screenIds, ...this.posterIds].filter(Boolean));
    for (const [id, entry] of [...this.media.entries()]) {
      if (!used.has(id)) {
        this._disposeEntry(entry);
        this.media.delete(id);
      }
    }
  }

  _disposeEntry(entry) {
    if (entry.texture) entry.texture.dispose();
    if (entry.video) {
      try {
        entry.video.pause();
        entry.video.removeAttribute('src');
        entry.video.load();
      } catch {
        /* ignore teardown errors */
      }
      entry.video.remove();
    }
    if (entry.objectUrl) URL.revokeObjectURL(entry.objectUrl);
    if (entry.source === 'file') this.db.deleteFile(entry.id).catch(() => {});
  }

  _persistLayout() {
    const mediaMeta = {};
    const used = new Set([...this.screenIds, ...this.posterIds].filter(Boolean));
    for (const id of used) {
      const entry = this.media.get(id);
      if (!entry) continue;
      mediaMeta[id] =
        entry.source === 'url'
          ? { name: entry.name, type: entry.kind, source: 'url', url: entry.url }
          : { name: entry.name, type: entry.kind, source: 'file' };
    }
    this.settings.setLayout({
      screens: [...this.screenIds],
      posters: [...this.posterIds],
      media: mediaMeta,
    });
  }

  _afterLayoutChange() {
    this._pruneUnusedMedia();
    this._persistLayout();
    this._refreshDisplays(true);
  }

  // -------------------------------------------------------------- public API

  openPicker(target, { source = 'tap', fillEmptyFirst = false } = {}) {
    const normalized = { kind: target.kind, index: target.index };
    this.pendingPicker = { target: normalized, fillEmptyFirst };

    const activation = navigator.userActivation;
    const needsGesture = source === 'gaze' || (source !== 'ui' && activation && activation.isActive === false);
    if (needsGesture) {
      this.bus.emit('media:pickPrompt', {
        target: normalized,
        label: this._targetLabel(normalized),
        fillEmptyFirst,
      });
      return;
    }
    this._clickPicker();
  }

  openPanelPicker() {
    const framing = this.settings.state.media.framing;
    let start = 0;
    if (framing === 'threeAcross') {
      const emptyRow = [0, 1, 2].find((row) => [0, 1, 2].every((col) => !this.screenIds[row * 3 + col]));
      start = (emptyRow ?? 0) * 3;
    } else {
      const empty = this.screenIds.findIndex((id) => !id);
      start = empty >= 0 ? empty : 0;
    }
    this.openPicker({ kind: 'screen', index: start }, { source: 'ui', fillEmptyFirst: true });
  }

  _clickPicker() {
    if (!this.input || !this.pendingPicker) return;
    this.bus.emit('media:pickPrompt', null);
    try {
      this.input.click();
    } catch (error) {
      console.warn('[MediaManager] file picker failed to open', error);
    }
  }

  async handleFiles(files, target, { fillEmptyFirst = false } = {}) {
    const valid = [];
    let skipped = 0;
    for (const file of files) {
      const kind = this._kindFromFile(file);
      if (kind) valid.push({ file, kind });
      else skipped++;
    }
    if (!valid.length) {
      this.bus.emit('ui:toast', { message: 'Those files are not images or videos.', type: 'error' });
      return;
    }

    if (target.kind === 'poster') {
      if (valid.length > 1) {
        this.bus.emit('ui:toast', { message: 'A poster holds one item — using the first file.', type: 'info' });
      }
      await this._loadAndAssignPoster(target.index, valid[0].file);
      return;
    }

    const slots = this._planScreenSlots(target.index, valid.length, fillEmptyFirst);
    const used = valid.slice(0, slots.length);
    const overflow = valid.length - used.length;
    let loaded = 0;
    let failed = 0;
    this.bus.emit('ui:toast', {
      message: used.length === 1 ? `Loading ${truncate(used[0].file.name, 34)}…` : `Loading ${used.length} files…`,
      type: 'info',
      duration: 1600,
    });

    for (let k = 0; k < used.length; k++) {
      try {
        const entry = await this._createFileEntry(used[k].file);
        this._assignScreenInternal(slots[k], entry.id);
        loaded++;
      } catch (error) {
        failed++;
        console.warn('[MediaManager] failed to load file', used[k].file.name, error);
      }
    }

    if (loaded > 0) {
      this._afterLayoutChange();
      this.bus.emit('ui:toast', {
        message: `Loaded ${loaded} item${loaded === 1 ? '' : 's'}${failed ? ` · ${failed} could not be read` : ''}.`,
        type: failed ? 'info' : 'success',
      });
    } else {
      this.bus.emit('ui:toast', {
        message: 'Those files could not be read. Try a standard image or MP4/WebM video.',
        type: 'error',
        duration: 5000,
      });
    }
    if (overflow > 0) {
      this.bus.emit('ui:toast', {
        message:
          this.settings.state.media.framing === 'threeAcross'
            ? 'Three-across mode uses one file per row, so only the first three were placed.'
            : 'Only the first nine files were placed.',
        type: 'info',
        duration: 5000,
      });
    }
    if (skipped > 0 && loaded > 0) {
      this.bus.emit('ui:toast', { message: `${skipped} unsupported file${skipped === 1 ? '' : 's'} skipped.`, type: 'info' });
    }
  }

  async _loadAndAssignPoster(index, file) {
    this.bus.emit('ui:toast', { message: `Loading ${truncate(file.name, 34)}…`, type: 'info', duration: 1600 });
    try {
      const entry = await this._createFileEntry(file);
      this.posterIds[index] = entry.id;
      this._afterLayoutChange();
      this.bus.emit('ui:toast', { message: `Poster ${index + 1} updated.`, type: 'success', duration: 2200 });
    } catch (error) {
      console.warn('[MediaManager] failed to load poster file', error);
      this.bus.emit('ui:toast', {
        message: 'That file could not be read. Try a standard image or MP4/WebM video.',
        type: 'error',
        duration: 5000,
      });
    }
  }

  async loadLink(rawUrl, target) {
    const t = { kind: target?.kind === 'poster' ? 'poster' : 'screen', index: Number(target?.index) || 0 };
    let entry;
    try {
      this.bus.emit('ui:toast', { message: 'Loading link…', type: 'info', duration: 1800 });
      entry = await this._createUrlEntry(rawUrl);
    } catch (error) {
      this.bus.emit('ui:toast', { message: error.message || 'That link could not be loaded.', type: 'error', duration: 7000 });
      return false;
    }

    if (t.kind === 'poster') {
      this.posterIds[clamp(t.index, 0, POSTER_COUNT - 1)] = entry.id;
    } else {
      this._assignScreenInternal(clamp(t.index, 0, SCREEN_COUNT - 1), entry.id);
    }
    this._afterLayoutChange();
    this.bus.emit('ui:toast', { message: `${truncate(entry.name, 34)} loaded.`, type: 'success', duration: 2500 });
    return true;
  }

  spreadCurrentFiles() {
    const unique = [];
    const seen = new Set();
    for (const id of [...this.screenIds, ...this.posterIds]) {
      if (id && this.media.has(id) && !seen.has(id)) {
        seen.add(id);
        unique.push(id);
      }
    }
    if (!unique.length) {
      this.bus.emit('ui:toast', { message: 'Load some files first, then spread them across the nine screens.', type: 'info' });
      return;
    }

    const framing = this.settings.state.media.framing;
    if (framing === 'threeAcross') {
      for (let row = 0; row < 3; row++) {
        const id = unique[row % unique.length];
        for (let col = 0; col < 3; col++) this.screenIds[row * 3 + col] = id;
      }
    } else {
      for (let i = 0; i < SCREEN_COUNT; i++) this.screenIds[i] = unique[i % unique.length];
    }
    this._afterLayoutChange();
    this.bus.emit('ui:toast', {
      message: `Spread ${unique.length} item${unique.length === 1 ? '' : 's'} across the nine screens.`,
      type: 'success',
      duration: 2600,
    });
  }

  clearScreen(index) {
    if (this.settings.state.media.framing === 'threeAcross') {
      const row = Math.floor(index / 3);
      for (let col = 0; col < 3; col++) this.screenIds[row * 3 + col] = null;
    } else {
      this.screenIds[index] = null;
    }
    this._afterLayoutChange();
  }

  clearPoster(index) {
    this.posterIds[index] = null;
    this._afterLayoutChange();
  }

  clearEverything({ silent = false } = {}) {
    const hadAnything = this.screenIds.some(Boolean) || this.posterIds.some(Boolean) || this.media.size > 0;
    this.screenIds.fill(null);
    this.posterIds.fill(null);
    this._afterLayoutChange();
    if (!silent) {
      this.bus.emit('ui:toast', {
        message: hadAnything ? 'Everything is back to the original placeholder art.' : 'Everything is already back to the placeholders.',
        type: hadAnything ? 'success' : 'info',
      });
    }
  }

  /** Clear the room and wipe every saved file. Used by "Reset everything". */
  async destroyAll() {
    this.pendingPicker = null;
    this.bus.emit('media:pickPrompt', null);
    this.clearEverything({ silent: true });
    try {
      await this.db.clearAll?.();
    } catch (error) {
      console.warn('[MediaManager] could not clear the media database', error);
    }
  }

  // ---------------------------------------------------------------- sampling

  _sampleVideoColor(entry) {
    const video = entry.video;
    if (!video || video.readyState < 2 || !video.videoWidth || entry.sampleBlocked) return false;
    try {
      this.sampleCtx.drawImage(video, 0, 0, 24, 24);
      const data = this.sampleCtx.getImageData(0, 0, 24, 24).data;
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let i = 0; i < data.length; i += 4) {
        r += data[i];
        g += data[i + 1];
        b += data[i + 2];
        n++;
      }
      if (!n) return false;
      entry.avgColor = { r: r / n / 255, g: g / n / 255, b: b / n / 255 };
      return true;
    } catch {
      entry.sampleBlocked = true;
      return false;
    }
  }

  update(dt) {
    this._sampleTimer -= dt;
    if (this._sampleTimer > 0) return;
    this._sampleTimer = SAMPLE_SECONDS;

    const framing = this.settings.state.media.framing;
    const activeEntries = new Set();
    for (let i = 0; i < SCREEN_COUNT; i++) {
      const entry = this._resolveScreenEntry(i, framing);
      if (entry?.kind === 'video' && this._sampleVideoColor(entry)) activeEntries.add(entry);
    }
    if (activeEntries.size) this._emitColors();
  }

  // --------------------------------------------------------- restore & audio

  async _restoreLayout() {
    this._restoring = true;
    const layout = this.settings.state.layout;
    const meta = layout.media || {};
    const usedIds = new Set([...layout.screens, ...layout.posters].filter(Boolean));
    let missing = 0;

    for (const id of usedIds) {
      const info = meta[id];
      if (!info) {
        missing++;
        continue;
      }
      try {
        let entry;
        if (info.source === 'url' && info.url) {
          entry = await this._createUrlEntry(info.url, { id, name: info.name, preferredKind: info.type, register: false });
        } else {
          const record = await this.db.getFile(id);
          if (!record?.blob) throw new Error('missing blob');
          const fileName = record.name || info.name || 'Saved media';
          const file = new File([record.blob], fileName, { type: record.mime || record.blob.type || '' });
          entry = await this._createFileEntry(file, { id, persist: false, register: false });
        }
        this.media.set(id, entry);
      } catch (error) {
        console.warn('[MediaManager] could not restore media', id, error);
        missing++;
      }
    }

    const screens = this.settings.state.layout.screens;
    const posters = this.settings.state.layout.posters;
    this.screenIds = Array.from({ length: SCREEN_COUNT }, (_, i) => (screens[i] && this.media.has(screens[i]) ? screens[i] : null));
    this.posterIds = Array.from({ length: POSTER_COUNT }, (_, i) => (posters[i] && this.media.has(posters[i]) ? posters[i] : null));
    this._restoring = false;

    this._pruneUnusedMedia();
    this._refreshDisplays(true);
    if (missing > 0) {
      this.bus.emit('ui:toast', {
        message: `Some saved media was missing or unavailable, so it was skipped (${missing}).`,
        type: 'info',
        duration: 5500,
      });
      this._persistLayout();
    }
  }

  _applyVideoAudio() {
    const { soundOn, volume } = this.settings.state.media;
    for (const entry of this.media.values()) {
      if (entry.kind !== 'video' || !entry.video) continue;
      entry.video.volume = clamp(volume, 0, 1);
      entry.video.muted = !soundOn;
      if (soundOn && entry.video.paused) this._startVideo(entry.video);
    }
  }

  /** Retry playback of muted/autoplay-blocked videos after any user gesture. */
  unlockPlayback() {
    this._applyVideoAudio();
    for (const entry of this.media.values()) {
      if (entry.kind === 'video' && entry.video && entry.video.paused) this._startVideo(entry.video);
    }
  }

  // ----------------------------------------------------------------- events

  _bindEvents() {
    this.input = document.getElementById('media-file-input');
    if (!this.input) {
      this.input = document.createElement('input');
      this.input.type = 'file';
      this.input.accept = 'image/*,video/*';
      this.input.multiple = true;
      this.input.hidden = true;
      this.input.id = 'media-file-input';
      document.body.appendChild(this.input);
    }
    this.input.addEventListener('change', () => {
      const files = this.input.files ? [...this.input.files] : [];
      const job = this.pendingPicker;
      this.pendingPicker = null;
      this.input.value = '';
      if (files.length && job) this.handleFiles(files, job.target, { fillEmptyFirst: job.fillEmptyFirst });
    });

    this.bus.on('media:pickConfirm', () => {
      if (this.pendingPicker) this._clickPicker();
    });
    this.bus.on('media:pickCancel', () => {
      this.pendingPicker = null;
      this.bus.emit('media:pickPrompt', null);
    });

    this.bus.on('settings:changed', ({ path }) => {
      if (path === 'media.framing' || path === '*') this._refreshDisplays(true);
      if (path === 'media.soundOn' || path === 'media.volume' || path === '*') this._applyVideoAudio();
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') this.unlockPlayback();
    });

    this.canvas.addEventListener('dragover', (event) => this._onDragOver(event));
    this.canvas.addEventListener('dragleave', (event) => {
      if (!event.relatedTarget) this._resetDragVisual();
    });
    this.canvas.addEventListener('drop', (event) => this._onDrop(event));
    window.addEventListener('dragover', (event) => {
      if (this._hasFiles(event)) event.preventDefault();
    });
    window.addEventListener('drop', (event) => {
      if (this._hasFiles(event)) {
        event.preventDefault();
        this._resetDragVisual();
      }
    });
  }

  _hasFiles(event) {
    return Array.from(event.dataTransfer?.types || []).includes('Files');
  }

  _raycastDisplay(clientX, clientY) {
    if (document.body.classList.contains('vr-mode')) return null;
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.cameraRig.camera);
    const meshes = [...this.screenDisplays, ...this.posterDisplays].map((d) => d.mediaMesh);
    const hits = this.raycaster.intersectObjects(meshes, false);
    if (!hits.length) return null;
    const info = hits[0].object.userData.display;
    return info ? { kind: info.kind, index: info.index } : null;
  }

  _onDragOver(event) {
    if (!this._hasFiles(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    const target = this._raycastDisplay(event.clientX, event.clientY);
    this._dropTarget = target;
    this.canvas.classList.add('is-dragging');
    this.canvas.classList.toggle('is-drop-target', Boolean(target));
    this.bus.emit('pointer:move', { x: event.clientX, y: event.clientY, pointerType: 'mouse' });
  }

  _resetDragVisual() {
    this._dropTarget = null;
    this.canvas.classList.remove('is-dragging', 'is-drop-target');
    this.bus.emit('pointer:leave');
  }

  _onDrop(event) {
    if (!this._hasFiles(event)) return;
    event.preventDefault();
    const files = event.dataTransfer?.files ? [...event.dataTransfer.files] : [];
    const target = this._raycastDisplay(event.clientX, event.clientY);
    this._resetDragVisual();
    if (!files.length) return;
    if (!target) {
      this.bus.emit('ui:toast', { message: 'Drop files onto a screen or poster to load them.', type: 'info' });
      return;
    }
    this.handleFiles(files, target, {});
  }
}
