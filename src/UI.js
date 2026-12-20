import { readAdultConfirmation, writeAdultConfirmation } from './Settings.js';
import { clamp } from './utils/math.js';
import { isTextInput } from './utils/dom.js';

const FRAMING_NOTES = {
  fill: 'Fill crops edges so every screen is covered edge to edge.',
  whole: 'Whole picture fits the entire image inside each, leaving soft bars where needed.',
  threeAcross:
    "Three across uses each row's first item on all three screens in that row. Loading or clearing one screen in a row updates all three.",
};

const PANEL_BUTTONS = {
  media: 'btn-media',
  lights: 'btn-lights',
  help: 'btn-help',
};

/** DOM interface: adult gate, panels, hotkeys, toasts, labels and reset flows. */
export class UI {
  constructor({ bus, settings, interaction, vrMode, media, cameraRig }) {
    this.bus = bus;
    this.settings = settings;
    this.interaction = interaction;
    this.vrMode = vrMode;
    this.media = media;
    this.cameraRig = cameraRig;

    this.gateOpen = false;
    this.openPanelName = null;
    this.modalOpen = false;
    this.lastFocus = null;
    this.modalReturnFocus = null;
    this.lastMediaState = null;
    this._toastCount = 0;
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
      btnMedia: byId('btn-media'),
      btnLights: byId('btn-lights'),
      btnHelp: byId('btn-help'),
      btnFullscreen: byId('btn-fullscreen'),
      btnXR: byId('btn-xr'),
      btnVr: byId('btn-vr'),
      btnVrLabel: byId('btn-vr')?.querySelector('.btn-label') || null,
      btnResetView: byId('btn-reset-view'),
      interactLabel: byId('interact-label'),
      interactLabelText: byId('interact-label-text'),
      backdrop: byId('panel-backdrop'),
      panels: {
        media: byId('panel-media'),
        lights: byId('panel-lights'),
        help: byId('panel-help'),
      },
      mediaChoose: byId('media-choose'),
      mediaSpread: byId('media-spread'),
      mediaUrlInput: byId('media-url-input'),
      mediaUrlTarget: byId('media-url-target'),
      mediaUrlLoad: byId('media-url-load'),
      mediaScreenList: byId('media-screen-list'),
      mediaPosterList: byId('media-poster-list'),
      mediaSound: byId('media-sound'),
      mediaVolume: byId('media-volume'),
      mediaVolumeValue: byId('media-volume-value'),
      vapeVolume: byId('vape-volume'),
      vapeVolumeValue: byId('vape-volume-value'),
      mediaReset: byId('media-reset'),
      framingNote: byId('framing-note'),
      lightsLedColor: byId('lights-led-color'),
      lightsLedBrightness: byId('lights-led-brightness'),
      lightsLedBrightnessValue: byId('lights-led-brightness-value'),
      lightsNeonColor: byId('lights-neon-color'),
      lightsNeonBrightness: byId('lights-neon-brightness'),
      lightsNeonBrightnessValue: byId('lights-neon-brightness-value'),
      lightsScreenGlow: byId('lights-screen-glow'),
      lightsScreenGlowValue: byId('lights-screen-glow-value'),
      lightsHaze: byId('lights-haze'),
      lightsHazeValue: byId('lights-haze-value'),
      accCalm: byId('acc-calm'),
      accLow: byId('acc-low'),
      helpTouchables: byId('help-touchables'),
      btnResetEverything: byId('btn-reset-everything'),
      modalReset: byId('modal-reset'),
      resetCancel: byId('reset-cancel'),
      resetConfirm: byId('reset-confirm'),
      toastContainer: byId('toast-container'),
      vrOverlay: byId('vr-overlay'),
      framingInputs: [...document.querySelectorAll('input[name="framing"]')],
    };

    this._bindGate();
    this._bindHud();
    this._bindPanels();
    this._bindMediaPanel();
    this._bindLightsPanel();
    this._bindResetModal();
    this._bindBusEvents();
    this._bindHotkeys();
    this._syncControls();
    this._syncVrUi(this.vrMode?.active === true);
    this._renderTouchables();
    if (this.lastMediaState) this._renderMediaLists();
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
    this.toast('Welcome to your room. Tap any screen or poster to load media.', 'success', 4200);
  }

  // -------------------------------------------------------------------- hud

  _bindHud() {
    const d = this._dom;
    d.btnMedia?.addEventListener('click', () => this.togglePanel('media'));
    d.btnLights?.addEventListener('click', () => this.togglePanel('lights'));
    d.btnHelp?.addEventListener('click', () => this.togglePanel('help'));
    d.btnFullscreen?.addEventListener('click', () => this.toggleFullscreen());
    d.btnVr?.addEventListener('click', () => this.toggleVR());
    d.btnXR?.addEventListener('click', () => this.enterXR());
    d.btnResetView?.addEventListener('click', () => this.cameraRig?.resetView());

    document.addEventListener('fullscreenchange', () => this._syncFullscreenButton());
    this._syncFullscreenButton();
  }

  _syncFullscreenButton() {
    const btn = this._dom.btnFullscreen;
    if (!btn) return;
    const active = Boolean(document.fullscreenElement);
    btn.setAttribute('aria-pressed', String(active));
    btn.setAttribute('aria-label', active ? 'Exit fullscreen' : 'Toggle fullscreen');
    btn.title = active ? 'Exit fullscreen (F)' : 'Fullscreen (F)';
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
      const btn = d[`btn${key[0].toUpperCase()}${key.slice(1)}`] || document.getElementById(id);
      btn?.setAttribute('aria-expanded', String(key === name));
    }

    if (name === 'media' && this.lastMediaState) this._renderMediaLists();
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

  // ------------------------------------------------------------ media panel

  _bindMediaPanel() {
    const d = this._dom;

    d.mediaChoose?.addEventListener('click', () => this.media?.openPanelPicker());
    d.mediaSpread?.addEventListener('click', () => this.media?.spreadCurrentFiles());

    for (const input of d.framingInputs) {
      input.addEventListener('change', () => {
        if (input.checked) this.settings.set('media.framing', input.value);
      });
    }

    d.mediaUrlLoad?.addEventListener('click', () => this._loadUrlFromInput());
    d.mediaUrlInput?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        this._loadUrlFromInput();
      }
    });

    d.mediaSound?.addEventListener('change', () => {
      this.settings.set('media.soundOn', d.mediaSound.checked);
    });
    d.mediaVolume?.addEventListener('input', () => {
      this.settings.set('media.volume', Number(d.mediaVolume.value));
    });
    d.vapeVolume?.addEventListener('input', () => {
      this.settings.set('media.vapeVolume', Number(d.vapeVolume.value));
    });

    d.mediaReset?.addEventListener('click', () => this.media?.clearEverything());
  }

  async _loadUrlFromInput() {
    const d = this._dom;
    const input = d.mediaUrlInput;
    const button = d.mediaUrlLoad;
    if (!input || !button || button.disabled) return;

    const raw = input.value.trim();
    if (!raw) {
      this.toast('Paste a direct image or video link first.', 'error', 3200);
      input.focus();
      return;
    }

    const [kindRaw, indexRaw] = String(d.mediaUrlTarget?.value || 'screen:0').split(':');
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

  _renderMediaLists() {
    const d = this._dom;
    const state = this.lastMediaState;
    if (!state) return;
    this._renderedFraming = this.settings.state.media.framing;
    this._renderMediaList(d.mediaScreenList, state.screens, 'screen');
    this._renderMediaList(d.mediaPosterList, state.posters, 'poster');
  }

  _renderMediaList(container, items, kind) {
    if (!container) return;
    const list = Array.isArray(items) ? items : [];
    const fragment = document.createDocumentFragment();
    const total = kind === 'screen' ? 9 : 4;
    const threeAcross = kind === 'screen' && this.settings.state.media.framing === 'threeAcross';

    for (let i = 0; i < total; i++) {
      const item = list[i] || null;
      const row = document.createElement('div');
      row.className = `item-row${item ? ' is-filled' : ''}`;

      const badge = document.createElement('span');
      badge.className = 'item-badge';
      badge.setAttribute('aria-hidden', 'true');
      badge.textContent = kind === 'screen' ? String(i + 1) : `P${i + 1}`;

      const info = document.createElement('span');
      info.className = 'item-info';

      const title = document.createElement('span');
      title.className = 'item-title';
      title.textContent = kind === 'screen' ? `Screen ${i + 1}` : `Poster ${i + 1}`;

      const name = document.createElement('span');
      name.className = 'item-name';
      name.textContent = item
        ? item.name || 'Untitled'
        : kind === 'screen'
          ? threeAcross
            ? 'Empty row'
            : 'Empty — tap in the room to load'
          : 'Empty — tap in the room to load';

      info.append(title, name);

      const clear = document.createElement('button');
      clear.type = 'button';
      clear.className = 'item-clear';
      clear.textContent = 'Clear';
      clear.disabled = !item;
      clear.setAttribute(
        'aria-label',
        item ? `Clear ${kind === 'screen' ? `screen ${i + 1}` : `poster ${i + 1}`}` : '',
      );
      clear.addEventListener('click', () => {
        if (kind === 'screen') this.media.clearScreen(i);
        else this.media.clearPoster(i);
      });

      row.append(badge, info, clear);
      fragment.appendChild(row);
    }

    container.replaceChildren(fragment);
  }

  // ----------------------------------------------------------- lights panel

  _bindLightsPanel() {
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

    color(d.lightsLedColor, 'lights.ledColor');
    range(d.lightsLedBrightness, 'lights.ledBrightness');
    color(d.lightsNeonColor, 'lights.neonColor');
    range(d.lightsNeonBrightness, 'lights.neonBrightness');
    range(d.lightsScreenGlow, 'lights.screenGlow');
    range(d.lightsHaze, 'lights.haze');
    toggle(d.accCalm, 'accessibility.calmMode');
    toggle(d.accLow, 'accessibility.lowQuality');
  }

  // ------------------------------------------------------------- reset modal

  _bindResetModal() {
    const d = this._dom;
    d.btnResetEverything?.addEventListener('click', () => this.openResetModal());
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
    bus.on('interact:label', (state) => this._positionLabel(state));
    bus.on('interact:registry', () => this._renderTouchables());
    bus.on('media:changed', (payload) => {
      this.lastMediaState = payload;
      this._renderMediaLists();
    });
    bus.on('vr:changed', ({ active } = {}) => {
      if (active) {
        this.closePanel({ restoreFocus: false });
        this.closeResetModal({ restoreFocus: false });
      }
      this._syncVrUi(Boolean(active));
    });
    bus.on('vr:xrSupport', ({ supported } = {}) => {
      if (this._dom.btnXR) this._dom.btnXR.hidden = !supported;
    });
  }

  _syncControls() {
    const d = this._dom;
    const s = this.settings.state;
    const pct = (v) => `${Math.round(clamp(Number(v) || 0, 0, 1) * 100)}%`;

    for (const input of d.framingInputs) input.checked = input.value === s.media.framing;
    if (d.framingNote) d.framingNote.textContent = FRAMING_NOTES[s.media.framing] || FRAMING_NOTES.fill;

    if (d.mediaSound) d.mediaSound.checked = s.media.soundOn;
    if (d.mediaVolume) d.mediaVolume.value = String(s.media.volume);
    if (d.mediaVolumeValue) d.mediaVolumeValue.textContent = pct(s.media.volume);
    if (d.vapeVolume) d.vapeVolume.value = String(s.media.vapeVolume);
    if (d.vapeVolumeValue) d.vapeVolumeValue.textContent = pct(s.media.vapeVolume);

    if (d.lightsLedColor) d.lightsLedColor.value = s.lights.ledColor;
    if (d.lightsLedBrightness) d.lightsLedBrightness.value = String(s.lights.ledBrightness);
    if (d.lightsLedBrightnessValue) d.lightsLedBrightnessValue.textContent = pct(s.lights.ledBrightness);
    if (d.lightsNeonColor) d.lightsNeonColor.value = s.lights.neonColor;
    if (d.lightsNeonBrightness) d.lightsNeonBrightness.value = String(s.lights.neonBrightness);
    if (d.lightsNeonBrightnessValue) d.lightsNeonBrightnessValue.textContent = pct(s.lights.neonBrightness);
    if (d.lightsScreenGlow) d.lightsScreenGlow.value = String(clamp(s.lights.screenGlow, 0, 1));
    if (d.lightsScreenGlowValue) d.lightsScreenGlowValue.textContent = pct(s.lights.screenGlow);
    if (d.lightsHaze) d.lightsHaze.value = String(s.lights.haze);
    if (d.lightsHazeValue) d.lightsHazeValue.textContent = pct(s.lights.haze);

    if (d.accCalm) d.accCalm.checked = s.accessibility.calmMode;
    if (d.accLow) d.accLow.checked = s.accessibility.lowQuality;

    if (this.lastMediaState && this._renderedFraming !== s.media.framing) this._renderMediaLists();
  }

  _syncVrUi(active) {
    const d = this._dom;
    d.btnVr?.setAttribute('aria-pressed', String(active && !this.vrMode?.usingXR));
    if (d.btnVrLabel) d.btnVrLabel.textContent = active && !this.vrMode?.usingXR ? 'Exit VR' : 'Enter VR';
    d.vrOverlay?.setAttribute('aria-hidden', String(!active));
  }

  async toggleVR() {
    if (this.gateOpen || !this.vrMode || this.vrMode.usingXR) return;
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

  // --------------------------------------------------------------- touchables

  _renderTouchables() {
    const container = this._dom.helpTouchables;
    if (!container || !this.interaction) return;
    const entries = this.interaction.getEntries();
    const fragment = document.createDocumentFragment();

    for (const entry of entries) {
      const card = document.createElement('div');
      card.className = `touchable kind-${entry.kind || 'prop'}`;

      const head = document.createElement('div');
      head.className = 'touchable-head';

      const kindBadge = document.createElement('span');
      kindBadge.className = 'touchable-kind';
      kindBadge.textContent = entry.kind === 'screen' ? 'Screen' : entry.kind === 'poster' ? 'Poster' : 'Prop';

      const title = document.createElement('span');
      title.className = 'touchable-title';
      title.textContent = entry.title || 'Touchable';

      head.append(kindBadge, title);

      const help = document.createElement('span');
      help.className = 'touchable-help';
      help.textContent = entry.help || '';

      card.append(head, help);
      fragment.appendChild(card);
    }

    if (!entries.length) {
      const empty = document.createElement('p');
      empty.className = 'note';
      empty.textContent = 'Touchable items are still loading…';
      fragment.appendChild(empty);
    }
    container.replaceChildren(fragment);
  }

  // ------------------------------------------------------------- interact label

  _positionLabel(state) {
    const el = this._dom.interactLabel;
    const text = this._dom.interactLabelText;
    if (!el || !text) return;
    if (!state || !state.text) {
      el.classList.remove('is-visible');
      return;
    }
    text.textContent = state.text;
    el.className = `interact-label kind-${state.kind || 'screen'} is-visible`;
    const maxX = Math.max(120, window.innerWidth - 120);
    const x = clamp(Number(state.x) || 0, Math.min(120, maxX), maxX);
    const y = clamp(Number(state.y) || 0, 86, Math.max(96, window.innerHeight - 78));
    el.style.left = `${Math.round(x)}px`;
    el.style.top = `${Math.round(y)}px`;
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
      this.togglePanel('media');
    } else if (key === 'l') {
      event.preventDefault();
      this.togglePanel('lights');
    } else if (event.key === '?') {
      event.preventDefault();
      this.togglePanel('help');
    } else if (key === 'f') {
      event.preventDefault();
      this.toggleFullscreen();
    }
  }
}
