import { VapeProp } from './props/VapeProp.js';
import { CeilingFanProp } from './props/CeilingFanProp.js';
import { DeskLampProp } from './props/DeskLampProp.js';
import { WindowBlindProp } from './props/WindowBlindProp.js';
import { RadioProp } from './props/RadioProp.js';

/**
 * Collects the five decorative props. Nothing here reacts to clicks — the vape
 * is driven by the icon / VR gesture via `vape:pull`, the rest by settings.
 */
export class Props {
  constructor(ctx) {
    this.vape = new VapeProp(ctx);
    this.fan = new CeilingFanProp(ctx);
    this.lamp = new DeskLampProp(ctx);
    this.blinds = new WindowBlindProp(ctx);
    this.radio = new RadioProp(ctx);
    this.items = [this.vape, this.fan, this.lamp, this.blinds, this.radio];
  }

  init() {
    for (const item of this.items) item.init();
    return this;
  }

  update(dt, elapsed) {
    for (const item of this.items) item.update?.(dt, elapsed);
  }

  dispose() {
    for (const item of this.items) item.dispose?.();
  }
}
