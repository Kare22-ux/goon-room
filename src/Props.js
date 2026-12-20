import { VapeProp } from './props/VapeProp.js';
import { CeilingFanProp } from './props/CeilingFanProp.js';
import { DeskLampProp } from './props/DeskLampProp.js';
import { WindowBlindProp } from './props/WindowBlindProp.js';
import { RadioProp } from './props/RadioProp.js';

/**
 * Collects the five reusable props. Each prop registers its own interactable
 * descriptor, listens to settings and keeps its own animation state.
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
