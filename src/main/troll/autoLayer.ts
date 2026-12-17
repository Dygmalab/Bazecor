/* Auto-layer: moving the Troll turns a keyboard layer on, and it goes off again
 * once the sleeve rests, so mouse clicks and the like can sit on that layer
 * under the other hand.
 *
 * Ported from the Auto-Mouse Layer of auto-mouse-helper by harnoldcodes
 * (https://github.com/harnoldcodes/auto-mouse-helper, MIT), crates/app/src/engine.rs:
 * motion is summed over a short window and the layer turns on once it passes a
 * threshold, so a bump of the desk does not trigger it; it turns off after an
 * idle timeout, and never while a mouse button is held, so drags aren't cut short.
 *
 * The keyboard is switched with Focus `layer.activate` / `layer.deactivate`,
 * which the Defy and Raise firmware already handle (Kaleidoscope's LayerFocus).
 * This class only decides when; the renderer sends the commands. */

export interface AutoLayerConfig {
  enabled: boolean;
  /** Layer to turn on, counted from 0 as the keyboard does (Bazecor's "Layer 1" is 0). */
  layer: number;
  /** Motion (|dx| + |dy| in sensor counts) within the window that turns the layer on. */
  threshold: number;
  /** Motion older than this no longer counts towards the threshold. */
  windowMs: number;
  /** The layer goes off after this long without motion (or a held button). */
  idleMs: number;
}

export const DEFAULT_AUTO_LAYER: AutoLayerConfig = {
  enabled: false,
  // auto-mouse-helper's default: Bazecor's Layer 9.
  layer: 8,
  threshold: 10,
  windowMs: 250,
  idleMs: 400,
};

export type AutoLayerChange = { active: boolean; layer: number };

export class AutoLayer {
  private accum = 0;

  private lastMotion = Number.NEGATIVE_INFINITY;

  private lastActivity = Number.NEGATIVE_INFINITY;

  /** The layer that was turned on, while it is on. */
  private activeLayer: number | null = null;

  constructor(
    private config: AutoLayerConfig,
    private readonly onChange: (change: AutoLayerChange) => void,
  ) {}

  get active(): boolean {
    return this.activeLayer !== null;
  }

  setConfig(config: AutoLayerConfig) {
    // A new layer number, or switching the feature off, must not leave the old layer on.
    if (this.activeLayer !== null && (!config.enabled || config.layer !== this.activeLayer)) this.stop();
    this.config = config;
  }

  /** Sleeve motion, in raw sensor counts. */
  motion(dx: number, dy: number, t: number) {
    if (!this.config.enabled) return;
    if (this.activeLayer !== null) {
      this.lastActivity = t;
      return;
    }
    if (t - this.lastMotion > this.config.windowMs) this.accum = 0;
    this.lastMotion = t;
    this.accum += Math.abs(dx) + Math.abs(dy);
    if (this.accum >= this.config.threshold) {
      this.accum = 0;
      this.lastActivity = t;
      this.activeLayer = this.config.layer;
      this.onChange({ active: true, layer: this.activeLayer });
    }
  }

  /** Called every few tens of ms; buttonDown keeps the layer on (drags, held clicks). */
  tick(t: number, buttonDown: boolean) {
    if (this.activeLayer === null) return;
    if (buttonDown) {
      this.lastActivity = t;
      return;
    }
    if (t - this.lastActivity > this.config.idleMs) this.stop();
  }

  /** Turns the layer off now (Troll stopped, settings changed). */
  stop() {
    if (this.activeLayer === null) return;
    const layer = this.activeLayer;
    this.activeLayer = null;
    this.accum = 0;
    this.onChange({ active: false, layer });
  }
}
