import { readAdultConfirmation, writeAdultConfirmation } from './Settings.js';
import { clamp } from './utils/math.js';
import { isTextInput } from './utils/dom.js';
import { POSTER_COUNT, SCREEN_COUNT } from './constants.js';

const IDLE_MS = 3000;
const PANEL_BUTTONS = { menu: 'btn-menu', options: 'btn-options' };

function makeButton(className, text) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = className;
  btn.textContent = text;
  return btn;
}

/**
 * Minimal DOM interface: adult gate, the right-side icon stack, the slide-in
 * main menu / options / help panels, toasts, hotkeys and the reset flow.
 * The room itself is view-only — every media control lives in the main menu.
 */
export class UI {
  constructor({ bus, settings, vrMode, media, cameraRig }) {
    this.bus = bus;
    this.settings = settings;
    this.vrMode = vrMode;
    this.media = media;
    this.cameraRig = cameraRig;

    this.gateOpen = false;
    this.openPanelName = null;
    this.modalOpen = false;
    this.lastFocus = null;
    this.modalReturnFocus = null;
    this.lastMediaState = null;
    this._screenRows = [];
    this._posterRows = [];
    this._toastCount = 0;
    this._idleTimer = null;
    this._vapeTimers = [];
    this._dom = {};
  }

  init() {
    const byId = (id) => document.getElementById(id);
    this._dom = {
      body: document.body,
      gate: byId('gate'),
      gateCheck: byId('gate-check'),
      gateEnter: byId('gate-enter'),
      gateExit: byId('gate-exit'),
      gateExitNote: byId('gate-exit-note'),
      btnVape: byId('btn-vape'),
      btnZoomIn: byId('btn-zoom-in'),
      btnZoomOut: byId('btn-zoom-out'),
      btnOptions: byId('btn-options'),
      btnMenu: byId('btn-menu'),
      backdrop: byId('panel-backdrop'),
      panels: {
        menu: byId('panel-menu'),
        options: byId('panel-options'),
        help: byId('panel-help'),
      },
      menuScreenList: byId('menu-screen-list'),
      menuPosterList: byId('menu-poster-list'),
      menuChoose: byId('menu-choose'),
      menuSpread: byId('menu-spread'),
      menuMirrorRow: byId('menu-mirror-row'),
      menuUrlInput: byId('menu-url-input'),
      menuUrlTarget: byId('menu-url-target'),
      menuUrlLoad: byId('menu-url-load'),
      menuSound: byId('menu-sound'),
      menuMasterVolume: byId('menu-master-volume'),
      menuMasterVolumeValue: byId('menu-master-volume-value'),
      menuMuteAll: byId('menu-mute-all'),
      menuVapeVolume: byId('menu-vape-volume'),
      menuVapeVolumeValue: byId('menu-vape-volume-value'),
      menuIpd: byId('menu-ipd'),
      menuIpdValue: byId('menu-ipd-value'),
      menuSmoothing: byId('menu-smoothing'),
      menuSmoothingValue: byId('menu-smoothing-value'),
      menuVr: byId('menu-vr'),
      menuXr: byId('menu-xr'),
      menuFullscreen: byId('menu-fullscreen'),
      menuResetMedia: byId('menu-reset-media'),
      menuHelp: byId('menu-help'),
      menuResetEverything: byId('menu-reset-everything'),
      optLedColor: byId('opt-led-color'),
      optLedBrightness: byId('opt-led-brightness'),
      optLedBrightnessValue: byId('opt-led-brightness-value'),
      optNeonColor: byId('opt-neon-color'),
      optNeonBrightness: byId('opt-neon-brightness'),
      optNeonBrightnessValue: byId('opt-neon-brightness-value'),
      optScreenGlow: byId('opt-screen-glow'),
      optScreenGlowValue: byId('opt-screen-glow-value'),
      optHaze: byId('opt-haze'),
      optHazeValue: byId('opt-haze-value'),
      optHazeColor: byId('opt-haze-color'),
      propFan: byId('prop-fan'),
      propLamp: byId('prop-lamp'),
      propBlinds: byId('prop-blinds'),
      propRadio: byId('prop-radio'),
      accNatural: byId('acc-natural'),
      accCalm: byId('acc-calm'),
      accLow: byId('acc-low'),
      helpResetEverything: byId('help-reset-everything'),
      modalReset: byId('modal-reset'),
      resetCancel: byId('reset-cancel'),
      resetConfirm: byId('reset-confirm'),
      toastContainer: byId('toast-container'),
      vrOverlay: byId('vr-overlay'),
    };

    this._bindGate();
    this._bindHud();
    this._bindPanels();
    this._buildMenuRows();
    this._bindMenuPanel();
    this._bindOptionsPanel();
    this._bindResetModal();
    this._bindBusEvents();
    this._bindHotkeys();
    this._bindIdle();
    this._syncControls();
    this._syncVrUi(this.vrMode?.active === true);
    if (this.lastMediaState) this._renderMediaRows(this.lastMediaState);
    return this;
  }

  // ------------------------------------------------------------------- gate

  _bindGate() {
    const d = this._dom;
    if (!readAdultConfirmation()) {
      this.gateOpen = true;
      d.body.classList.add('gate-open');
      d.gate?.classList.remove('is-hidden');
      d.gate?.setAttribute('aria-hidden', 'false');
      if (d.gateCheck) d.gateCheck.checked = false;
      if (d.gateEnter) d.gateEnter.disabled = true;
      requestAnimationFrame(() => d.gateCheck?.focus({ preventScroll: true }));
    } else {
      this.gateOpen = false;
      d.body.classList.remove('gate-open');
      d.gate?.classList.add('is-hidden');
      d.gate?.setAttribute('aria-hidden', 'true');
    }

    d.gateCheck?.addEventListener('change', () => {
      if (d.gateEnter) d.gateEnter.disabled = !d.gateCheck.checked;
    });

    const enter = () => {
      if (!d.gateCheck?.checked) return;
      this._acceptGate();
    };
    d.gateEnter?.addEventListener('click', enter);
    d.gateCheck?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        enter();
      }
    });

    d.gateExit?.addEventListener('click', () => {
      try {
        window.close();
      } catch {
        /* browsers block closing tabs that were not opened by script */
      }
      setTimeout(() => {
        if (this.gateOpen && d.gateExitNote) d.gateExitNote.hidden = false;
      }, 320);
    });
  }

  _acceptGate() {
    const d = this._dom;
    writeAdultConfirmation(true);
    this.gateOpen = false;
    d.gate?.classList.add('is-hidden');
    d.gate?.setAttribute('aria-hidden', 'true');
    d.body.classList.remove('gate-open');
    d.gateEnter?.blur();
    this._wakeUi();
    this.toast('Welcome to your room. Open the main menu (⋮) to load media onto the monitors.', 'success', 4600);
  }

  // -------------------------------------------------------------------- hud

  _bindHud() {
    const d = this._dom;
    d.btnMenu?.addEventListener('click', () => this.togglePanel('menu'));
    d.btnOptions?.addEventListener('click', () => this.togglePanel('options'));
    d.btnZoomIn?.addEventListener('click', () => this.cameraRig?.zoomStep(1));
    d.btnZoomOut?.addEventListener('click', () => this.cameraRig?.zoomStep(-1));
    d.btnVape?.addEventListener('click', () => this.triggerVape());

    document.addEventListener('fullscreenchange', () => this._syncFullscreenButton());
  }

  triggerVape() {
    const btn = this._dom.btnVape;
    if (btn?.classList.contains('is-cooling')) return;
    this.bus.emit('vape:pull');
  }

  _onVapeTriggered(cooldown) {
    const btn = this._dom.btnVape;
    if (!btn) return;
    for (const id of this._vapeTimers) clearTimeout(id);
    this._vapeTimers = [];
    const seconds = Math.max(0.5, Number(cooldown) || 3);
    btn.classList.add('is-cooling', 'is-puffing');
    this._vapeTimers.push(setTimeout(() => btn.classList.remove('is-puffing'), 1400));
    this._vapeTimers.push(
      setTimeout(() => {
        btn.classList.remove('is-cooling');
      }, seconds * 1000),
    );
  }

  _syncFullscreenButton() {
    const btn = this._dom.menuFullscreen;
    if (!btn) return;
    btn.textContent = document.fullscreenElement ? 'Exit fullscreen' : 'Toggle fullscreen';
  }

  async toggleFullscreen() {
    const el = document.documentElement;
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen?.();
      } catch {
        /* ignore */
      }
      return;
    }
    if (typeof el.requestFullscreen !== 'function') {
      this.toast(
        'Fullscreen is not available in this browser here. On iPhone, use Share → Add to Home Screen for a full-screen app.',
        'info',
        5200,
      );
      return;
    }
    try {
      await el.requestFullscreen({ navigationUI: 'hide' });
    } catch {
      try {
        await el.requestFullscreen();
      } catch {
        this.toast('Fullscreen was blocked by this browser.', 'info');
      }
    }
  }

  // ------------------------------------------------------------- idle fade

  _bindIdle() {
    const wake = () => this._wakeUi();
    window.addEventListener('pointermove', wake, { passive: true });
    window.addEventListener('pointerdown', wake, { passive: true });
    window.addEventListener('touchstart', wake, { passive: true });
    window.addEventListener('keydown', wake, { passive: true });
    window.addEventListener('wheel', wake, { passive: true });
    this._wakeUi();
  }

  _wakeUi() {
    if (this._idleTimer) clearTimeout(this._idleTimer);
    this._idleTimer = null;
    const body = this._dom.body || document.body;
    body.classList.remove('ui-idle');
    if (this.gateOpen || this.vrMode?.active) return;
    this._idleTimer = setTimeout(() => {
      this._idleTimer = null;
      if (this.openPanelName || this.modalOpen || this.gateOpen || this.vrMode?.active) return;
      body.classList.add('ui-idle');
    }, IDLE_MS);
  }

  // ----------------------------------------------------------------- panels

  _bindPanels() {
    const d = this._dom;
    d.backdrop?.addEventListener('click', () => this.closePanel());
    for (const panel of Object.values(d.panels)) {
      panel?.addEventListener('click', (event) => {
        if (event.target.closest?.('[data-close-panel]')) this.closePanel();
      });
    }
  }

  togglePanel(name) {
    if (this.gateOpen || this.vrMode?.active) return;
    if (this.openPanelName === name) {
      this.closePanel();
      return;
    }
    this.openPanel(name);
  }

  openPanel(name) {
    const d = this._dom;
    const panel = d.panels[name];
    if (!panel || this.gateOpen || this.vrMode?.active) return;
    if (!this.openPanelName) this.lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (this._idleTimer) clearTimeout(this._idleTimer);
    this._idleTimer = null;
    d.body.classList.remove('ui-idle');

    for (const [key, el] of Object.entries(d.panels)) {
      const isOpen = key === name;
      el?.classList.toggle('is-open', isOpen);
      el?.setAttribute('aria-hidden', String(!isOpen));
    }
    d.backdrop?.classList.add('is-open');
    d.backdrop?.setAttribute('aria-hidden', 'false');
    d.body.classList.add('panel-open');
    this.openPanelName = name;

    for (const [key, id] of Object.entries(PANEL_BUTTONS)) {
      document.getElementById(id)?.setAttribute('aria-expanded', String(key === name));
    }

    if (name === 'menu' && this.lastMediaState) this._renderMediaRows(this.lastMediaState);
    requestAnimationFrame(() => panel.focus({ preventScroll: true }));
  }

  closePanel({ restoreFocus = true } = {}) {
    const d = this._dom;
    if (!this.openPanelName) return;
    for (const el of Object.values(d.panels)) {
      el?.classList.remove('is-open');
      el?.setAttribute('aria-hidden', 'true');
    }
    d.backdrop?.classList.remove('is-open');
    d.backdrop?.setAttribute('aria-hidden', 'true');
    d.body.classList.remove('panel-open');
    this.openPanelName = null;

    for (const id of Object.values(PANEL_BUTTONS)) document.getElementById(id)?.setAttribute('aria-expanded', 'false');

    this._wakeUi();

    const target = this.lastFocus;
    this.lastFocus = null;
    if (restoreFocus && target && document.contains(target)) {
      try {
        target.focus({ preventScroll: true });
      } catch {
        /* ignore */
      }
    }
  }

  // ------------------------------------------------------------- main menu

  _buildMenuRows() {
    const d = this._dom;
    if (d.menuScreenList) {
      const frag = document.createDocumentFragment();
      for (let i = 0; i < SCREEN_COUNT; i++) {
        const row = this._createMediaRow('screen', i);
        this._screenRows.push(row);
        frag.appendChild(row.root);
      }
      d.menuScreenList.replaceChildren(frag);
    }
    if (d.menuPosterList) {
      const frag = document.createDocumentFragment();
      for (let i = 0; i < POSTER_COUNT; i++) {
        const row = this._createMediaRow('poster', i);
        this._posterRows.push(row);
        frag.appendChild(row.root);
      }
      d.menuPosterList.replaceChildren(frag);
    }
    this._renderMediaRows({ screens: [], posters: [], framing: 'fill' });
  }

  _createMediaRow(kind, index) {
    const root = document.createElement('div');
    root.className = 'media-row';
    root.dataset.dropZone = 'true';
    root.dataset.kind = kind;
    root.dataset.index = String(index);

    const main = document.createElement('div');
    main.className = 'media-row-main';

    const thumb = document.createElement('div');
    thumb.className = 'media-thumb';
    const img = document.createElement('img');
    img.alt = '';
    img.draggable = false;
    img.hidden = true;
    const badge = document.createElement('span');
    badge.className = 'media-thumb-badge';
    badge.textContent = kind === 'screen' ? String(index + 1) : `P${index + 1}`;
    thumb.append(img, badge);

    const info = document.createElement('div');
    info.className = 'media-info';
    const title = document.createElement('span');
    title.className = 'media-title';
    title.textContent = kind === 'screen' ? `Screen ${index + 1}` : `Poster ${index + 1}`;
    const name = document.createElement('span');
    name.className = 'media-name';
    name.textContent = 'Empty';
    info.append(title, name);

    const actions = document.createElement('div');
    actions.className = 'media-actions';
    const pick = makeButton('btn btn-small btn-ghost', 'Choose…');
    pick.addEventListener('click', () => this.media?.openPicker({ kind, index }));
    const clear = makeButton('btn btn-small btn-ghost', 'Clear');
    clear.addEventListener('click', () => {
      if (kind === 'screen') this.media?.clearScreen(index);
      else this.media?.clearPoster(index);
    });
    actions.append(pick, clear);

    main.append(thumb, info, actions);
    root.appendChild(main);

    const row = { kind, index, root, img, badge, title, name, pick, clear, _thumbSrc: null };

    if (kind === 'screen') {
      const controls = document.createElement('div');
      controls.className = 'media-row-controls';

      const power = makeButton('chip-btn', 'On');
      power.dataset.act = 'power';
      power.addEventListener('click', () => this.media?.toggleScreenPower(index));

      const mute = makeButton('chip-btn', 'Mute');
      mute.dataset.act = 'mute';
      mute.addEventListener('click', () => {
        const muted = Boolean(this.settings.state.screens.muted[index]);
        this.media?.setScreenMuted(index, !muted);
      });

      const volWrap = document.createElement('label');
      volWrap.className = 'mini-range';
      const volLabel = document.createElement('span');
      volLabel.className = 'sr-only';
      volLabel.textContent = `Screen ${index + 1} volume`;
      const volume = document.createElement('input');
      volume.type = 'range';
      volume.min = '0';
      volume.max = '1';
      volume.step = '0.05';
      volume.value = '1';
      volume.dataset.act = 'volume';
      volume.addEventListener('input', () => this.media?.setScreenVolume(index, Number(volume.value)));
      volWrap.append(volLabel, volume);

      const seg = document.createElement('div');
      seg.className = 'seg';
      seg.setAttribute('role', 'group');
      seg.setAttribute('aria-label', `Screen ${index + 1} framing`);
      const fill = makeButton('seg-btn', 'Fill');
      fill.dataset.act = 'fill';
      fill.addEventListener('click', () => this.media?.setScreenFraming(index, 'fill'));
      const whole = makeButton('seg-btn', 'Whole');
      whole.dataset.act = 'whole';
      whole.addEventListener('click', () => this.media?.setScreenFraming(index, 'whole'));
      seg.append(fill, whole);

      controls.append(power, mute, volWrap, seg);
      root.appendChild(controls);
      Object.assign(row, { power, mute, volume, fill, whole });
    }

    // Dragging files onto a row loads them onto that monitor / poster.
    const hasFiles = (event) => Array.from(event.dataTransfer?.types || []).includes('Files');
    root.addEventListener('dragenter', (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      root.classList.add('is-dragover');
    });
    root.addEventListener('dragover', (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      root.classList.add('is-dragover');
    });
    root.addEventListener('dragleave', (event) => {
      if (!root.contains(event.relatedTarget)) root.classList.remove('is-dragover');
    });
    root.addEventListener('drop', (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      root.classList.remove('is-dragover');
      const files = event.dataTransfer?.files ? [...event.dataTransfer.files] : [];
      if (!files.length) return;
      this.media?.handleFiles(files, { kind, index });
    });

    return row;
  }

  _renderMediaRows(state) {
    if (!state) return;
    const mirrorRow = state.framing === 'mirrorRow' || this.settings.state.media.framing === 'mirrorRow';
    const screens = Array.isArray(state.screens) ? state.screens : [];
    const posters = Array.isArray(state.posters) ? state.posters : [];
    for (let i = 0; i < this._screenRows.length; i++) this._updateMediaRow(this._screenRows[i], screens[i] || null, mirrorRow);
    for (let i = 0; i < this._posterRows.length; i++) this._updateMediaRow(this._posterRows[i], posters[i] || null, false);
  }

  _updateMediaRow(row, item, mirrorRow) {
    const has = Boolean(item && item.id);
    row.root.classList.toggle('is-filled', has);

    const thumbSrc = item?.thumb || null;
    if (thumbSrc !== row._thumbSrc) {
      row._thumbSrc = thumbSrc;
      if (thumbSrc) row.img.src = thumbSrc;
      else row.img.removeAttribute('src');
    }
    row.img.hidden = !thumbSrc;
    row.badge.hidden = Boolean(thumbSrc);

    const label = row.kind === 'screen' ? `screen ${row.index + 1}` : `poster ${row.index + 1}`;
    row.title.textContent = item?.title || (row.kind === 'screen' ? `Screen ${row.index + 1}` : `Poster ${row.index + 1}`);
    if (item?.name) row.name.textContent = item.name;
    else if (row.kind === 'screen' && mirrorRow) row.name.textContent = 'Empty row — choose or drop a file';
    else row.name.textContent = 'Empty — placeholder art';
    row.name.title = item?.name || '';
    row.clear.disabled = !has;
    row.pick.setAttribute('aria-label', `Choose a file for ${label}`);

    if (row.kind !== 'screen') return;

    const power = item ? item.power !== false : true;
    row.power.textContent = power ? 'On' : 'Off';
    row.power.classList.toggle('is-on', power);
    row.power.setAttribute('aria-pressed', String(power));
    row.power.setAttribute('aria-label', `Screen ${row.index + 1} power`);

    const muted = Boolean(item?.muted);
    row.mute.textContent = muted ? 'Muted' : 'Mute';
    row.mute.classList.toggle('is-on', muted);
    row.mute.setAttribute('aria-pressed', String(muted));
    row.mute.setAttribute('aria-label', `Mute screen ${row.index + 1}`);

    if (document.activeElement !== row.volume) {
      const value = String(item ? clamp(Number(item.volume), 0, 1) : 1);
      if (row.volume.value !== value) row.volume.value = value;
    }

    const framing = item?.framing === 'whole' ? 'whole' : 'fill';
    row.fill.classList.toggle('is-active', framing === 'fill');
    row.whole.classList.toggle('is-active', framing === 'whole');
    row.fill.setAttribute('aria-pressed', String(framing === 'fill'));
    row.whole.setAttribute('aria-pressed', String(framing === 'whole'));
  }

  _bindMenuPanel() {
    const d = this._dom;

    d.menuChoose?.addEventListener('click', () => this.media?.openPanelPicker());
    d.menuSpread?.addEventListener('click', () => this.media?.spreadCurrentFiles());
    d.menuMirrorRow?.addEventListener('change', () => {
      this.settings.set('media.framing', d.menuMirrorRow.checked ? 'mirrorRow' : 'fill');
    });

    d.menuUrlLoad?.addEventListener('click', () => this._loadUrlFromInput());
    d.menuUrlInput?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        this._loadUrlFromInput();
      }
    });

    d.menuSound?.addEventListener('change', () => this.settings.set('media.soundOn', d.menuSound.checked));
    d.menuMuteAll?.addEventListener('change', () => this.settings.set('media.muted', d.menuMuteAll.checked));
    d.menuMasterVolume?.addEventListener('input', () => this.settings.set('media.volume', Number(d.menuMasterVolume.value)));
    d.menuVapeVolume?.addEventListener('input', () => this.settings.set('media.vapeVolume', Number(d.menuVapeVolume.value)));

    d.menuIpd?.addEventListener('input', () => this.settings.set('vr.ipd', Number(d.menuIpd.value)));
    d.menuSmoothing?.addEventListener('input', () => this.settings.set('vr.smoothing', Number(d.menuSmoothing.value)));

    d.menuVr?.addEventListener('change', () => {
      if (d.menuVr.checked) this.toggleVR();
      else if (this.vrMode?.active && !this.vrMode.usingXR) this.vrMode.exitSBS();
      else this._syncVrUi(this.vrMode?.active === true);
    });
    d.menuXr?.addEventListener('click', () => this.enterXR());
    d.menuFullscreen?.addEventListener('click', () => this.toggleFullscreen());

    d.menuResetMedia?.addEventListener('click', () => this.media?.clearEverything());
    d.menuHelp?.addEventListener('click', () => this.openPanel('help'));
    d.menuResetEverything?.addEventListener('click', () => this.openResetModal());
  }

  async _loadUrlFromInput() {
    const d = this._dom;
    const input = d.menuUrlInput;
    const button = d.menuUrlLoad;
    if (!input || !button || button.disabled) return;

    const raw = input.value.trim();
    if (!raw) {
      this.toast('Paste a direct image or video link first.', 'error', 3200);
      input.focus();
      return;
    }

    const [kindRaw, indexRaw] = String(d.menuUrlTarget?.value || 'screen:0').split(':');
    const target = { kind: kindRaw === 'poster' ? 'poster' : 'screen', index: Number(indexRaw) || 0 };

    const originalLabel = button.textContent;
    button.disabled = true;
    button.textContent = 'Loading…';
    try {
      const ok = await this.media.loadLink(raw, target);
      if (ok) input.value = '';
    } finally {
      button.disabled = false;
      button.textContent = originalLabel;
    }
  }

  // ---------------------------------------------------------------- options

  _bindOptionsPanel() {
    const d = this._dom;
    const range = (el, path) => {
      el?.addEventListener('input', () => this.settings.set(path, Number(el.value)));
    };
    const color = (el, path) => {
      el?.addEventListener('input', () => this.settings.set(path, el.value));
    };
    const toggle = (el, path) => {
      el?.addEventListener('change', () => this.settings.set(path, el.checked));
    };

    color(d.optLedColor, 'lights.ledColor');
    range(d.optLedBrightness, 'lights.ledBrightness');
    color(d.optNeonColor, 'lights.neonColor');
    range(d.optNeonBrightness, 'lights.neonBrightness');
    range(d.optScreenGlow, 'lights.screenGlow');
    range(d.optHaze, 'lights.haze');
    color(d.optHazeColor, 'lights.hazeColor');

    toggle(d.propFan, 'props.fanOn');
    toggle(d.propLamp, 'props.lampOn');
    toggle(d.propBlinds, 'props.blindsOpen');
    toggle(d.propRadio, 'props.radioOn');

    toggle(d.accNatural, 'accessibility.naturalMovement');
    toggle(d.accCalm, 'accessibility.calmMode');
    toggle(d.accLow, 'accessibility.lowQuality');
  }

  // ------------------------------------------------------------- reset modal

  _bindResetModal() {
    const d = this._dom;
    const openers = [d.menuResetEverything, d.helpResetEverything].filter(Boolean);
    for (const btn of openers) btn.addEventListener('click', () => this.openResetModal());
    d.resetCancel?.addEventListener('click', () => this.closeResetModal());
    d.resetConfirm?.addEventListener('click', () => {
      this.closeResetModal({ restoreFocus: false });
      this.closePanel({ restoreFocus: false });
      this.bus.emit('app:resetEverything');
    });
    d.modalReset?.addEventListener('click', (event) => {
      if (event.target === d.modalReset) this.closeResetModal();
    });
  }

  openResetModal() {
    const d = this._dom;
    if (!d.modalReset || this.modalOpen) return;
    this.modalReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.modalOpen = true;
    d.modalReset.classList.add('is-open');
    d.modalReset.setAttribute('aria-hidden', 'false');
    d.body.classList.add('modal-open');
    requestAnimationFrame(() => d.resetCancel?.focus({ preventScroll: true }));
  }

  closeResetModal({ restoreFocus = true } = {}) {
    const d = this._dom;
    if (!this.modalOpen) return;
    this.modalOpen = false;
    d.modalReset?.classList.remove('is-open');
    d.modalReset?.setAttribute('aria-hidden', 'true');
    d.body.classList.remove('modal-open');
    const target = this.modalReturnFocus;
    this.modalReturnFocus = null;
    if (restoreFocus && target && document.contains(target)) {
      try {
        target.focus({ preventScroll: true });
      } catch {
        /* ignore */
      }
    }
  }

  // -------------------------------------------------------------- bus events

  _bindBusEvents() {
    const bus = this.bus;
    bus.on('ui:toast', ({ message, type, duration } = {}) => this.toast(message, type, duration));
    bus.on('settings:changed', () => this._syncControls());
    bus.on('media:changed', (payload) => {
      this.lastMediaState = payload;
      this._renderMediaRows(payload);
    });
    bus.on('vape:triggered', ({ cooldown } = {}) => this._onVapeTriggered(cooldown));
    bus.on('vr:changed', ({ active } = {}) => {
      if (active) {
        this.closePanel({ restoreFocus: false });
        this.closeResetModal({ restoreFocus: false });
        if (this._idleTimer) clearTimeout(this._idleTimer);
        this._idleTimer = null;
        this._dom.body.classList.remove('ui-idle');
      } else {
        this._wakeUi();
      }
      this._syncVrUi(Boolean(active));
    });
    bus.on('vr:xrSupport', ({ supported } = {}) => {
      if (this._dom.menuXr) this._dom.menuXr.hidden = !supported;
    });
  }

  _syncControls() {
    const d = this._dom;
    const s = this.settings.state;
    const pct = (v) => `${Math.round(clamp(Number(v) || 0, 0, 1) * 100)}%`;

    if (d.menuMirrorRow) d.menuMirrorRow.checked = s.media.framing === 'mirrorRow';
    if (d.menuSound) d.menuSound.checked = Boolean(s.media.soundOn);
    if (d.menuMuteAll) d.menuMuteAll.checked = Boolean(s.media.muted);
    if (d.menuMasterVolume) d.menuMasterVolume.value = String(s.media.volume);
    if (d.menuMasterVolumeValue) d.menuMasterVolumeValue.textContent = pct(s.media.volume);
    if (d.menuVapeVolume) d.menuVapeVolume.value = String(s.media.vapeVolume);
    if (d.menuVapeVolumeValue) d.menuVapeVolumeValue.textContent = pct(s.media.vapeVolume);

    if (d.menuIpd) d.menuIpd.value = String(s.vr.ipd);
    if (d.menuIpdValue) d.menuIpdValue.textContent = `${Math.round(s.vr.ipd)} mm`;
    if (d.menuSmoothing) d.menuSmoothing.value = String(s.vr.smoothing);
    if (d.menuSmoothingValue) d.menuSmoothingValue.textContent = pct(s.vr.smoothing);

    if (d.optLedColor) d.optLedColor.value = s.lights.ledColor;
    if (d.optLedBrightness) d.optLedBrightness.value = String(s.lights.ledBrightness);
    if (d.optLedBrightnessValue) d.optLedBrightnessValue.textContent = pct(s.lights.ledBrightness);
    if (d.optNeonColor) d.optNeonColor.value = s.lights.neonColor;
    if (d.optNeonBrightness) d.optNeonBrightness.value = String(s.lights.neonBrightness);
    if (d.optNeonBrightnessValue) d.optNeonBrightnessValue.textContent = pct(s.lights.neonBrightness);
    if (d.optScreenGlow) d.optScreenGlow.value = String(clamp(s.lights.screenGlow, 0, 1));
    if (d.optScreenGlowValue) d.optScreenGlowValue.textContent = pct(s.lights.screenGlow);
    if (d.optHaze) d.optHaze.value = String(s.lights.haze);
    if (d.optHazeValue) d.optHazeValue.textContent = pct(s.lights.haze);
    if (d.optHazeColor) d.optHazeColor.value = s.lights.hazeColor;

    if (d.propFan) d.propFan.checked = s.props.fanOn !== false;
    if (d.propLamp) d.propLamp.checked = s.props.lampOn !== false;
    if (d.propBlinds) d.propBlinds.checked = s.props.blindsOpen !== false;
    if (d.propRadio) d.propRadio.checked = Boolean(s.props.radioOn);

    if (d.accNatural) d.accNatural.checked = s.accessibility.naturalMovement !== false;
    if (d.accCalm) d.accCalm.checked = Boolean(s.accessibility.calmMode);
    if (d.accLow) d.accLow.checked = Boolean(s.accessibility.lowQuality);
  }

  _syncVrUi(active) {
    const d = this._dom;
    const inVr = Boolean(active) && !this.vrMode?.usingXR;
    if (d.menuVr) d.menuVr.checked = inVr;
    d.vrOverlay?.setAttribute('aria-hidden', String(!active));
  }

  async toggleVR() {
    if (this.gateOpen || !this.vrMode || this.vrMode.usingXR) {
      this._syncVrUi(this.vrMode?.active === true);
      return;
    }
    if (!this.vrMode.active) {
      this.closePanel({ restoreFocus: false });
      this.closeResetModal({ restoreFocus: false });
    }
    try {
      await this.vrMode.toggleSBS();
    } catch (error) {
      console.warn('[UI] VR toggle failed', error);
      this.toast('VR mode could not start on this device.', 'error');
    }
    this._syncVrUi(this.vrMode?.active === true);
  }

  async enterXR() {
    if (this.gateOpen || !this.vrMode || this.vrMode.usingXR) return;
    this.closePanel({ restoreFocus: false });
    this.closeResetModal({ restoreFocus: false });
    try {
      await this.vrMode.enterXR();
    } catch (error) {
      console.warn('[UI] WebXR entry failed', error);
    }
  }

  // ------------------------------------------------------------------- toasts

  toast(message, type = 'info', duration = 3600) {
    const container = this._dom.toastContainer;
    if (!container || !message) return;
    while (container.children.length >= 4) container.firstElementChild?.remove();

    const el = document.createElement('div');
    el.className = `toast toast-${type === 'error' || type === 'success' ? type : 'info'}`;
    el.textContent = String(message);
    container.appendChild(el);

    const id = ++this._toastCount;
    el.dataset.toastId = String(id);
    requestAnimationFrame(() => el.classList.add('is-visible'));

    const ttl = Math.max(1400, Number(duration) || 3600);
    setTimeout(() => {
      el.classList.remove('is-visible');
      el.classList.add('is-leaving');
      setTimeout(() => el.remove(), 320);
    }, ttl);
  }

  // ----------------------------------------------------------------- hotkeys

  _bindHotkeys() {
    window.addEventListener('keydown', (event) => this._onKeyDown(event));
  }

  _onKeyDown(event) {
    if (event.key === 'Escape') {
      if (this.modalOpen) {
        event.preventDefault();
        this.closeResetModal();
        return;
      }
      if (this.openPanelName) {
        event.preventDefault();
        this.closePanel();
        return;
      }
      if (this.vrMode?.active && !this.vrMode.usingXR) {
        event.preventDefault();
        this.vrMode.exitSBS();
      }
      return;
    }

    if (isTextInput(event.target)) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (this.gateOpen || this.modalOpen) return;

    const key = event.key.toLowerCase();

    if (key === 'v') {
      event.preventDefault();
      if (!event.repeat) this.toggleVR();
      return;
    }

    if (this.vrMode?.active) return;

    if (key === 'm') {
      event.preventDefault();
      this.togglePanel('menu');
    } else if (key === 'l') {
      event.preventDefault();
      this.togglePanel('options');
    } else if (event.key === '?') {
      event.preventDefault();
      this.togglePanel('help');
    } else if (key === 'f') {
      event.preventDefault();
      this.toggleFullscreen();
    }
  }
}
