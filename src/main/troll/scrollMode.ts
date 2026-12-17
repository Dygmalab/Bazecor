/* Scroll key: while a key of the keyboard is held, rotating the sleeve scrolls
 * instead of moving the cursor sideways (Drag Scroll); a quick tap keeps it
 * scrolling until the next press (Toggle Scroll). The same behaviour as the
 * scroll key of auto-mouse-helper by harnoldcodes (MIT).
 *
 * The key is an ordinary one that types nothing (F13–F20, F20 by default, as in
 * auto-mouse-helper), put on the keyboard's mouse layer in Bazecor: the Defy
 * already sends it, and the host only has to watch whether it is held. */

export const SCROLL_KEYS = ["F13", "F14", "F15", "F16", "F17", "F18", "F19", "F20"] as const;
export type ScrollKey = (typeof SCROLL_KEYS)[number];

export interface ScrollConfig {
  key: ScrollKey;
  /** Pixels scrolled per sensor count of rotation. */
  speed: number;
  /** Reverse the direction. */
  invert: boolean;
}

export const DEFAULT_SCROLL: ScrollConfig = { key: "F20", speed: 1, invert: false };

/** A press shorter than this, with little rotation, is a tap. */
const TAP_MS = 250;
const TAP_MAX_COUNTS = 8;

export class ScrollMode {
  private down = false;

  private downAt = 0;

  private rotation = 0;

  private toggled = false;

  /** This press started while toggled on: releasing it ends Toggle Scroll, it doesn't start it again. */
  private pressEndsToggle = false;

  private remainder = 0;

  get active(): boolean {
    return this.down || this.toggled;
  }

  /** The scroll key's state, polled; returns true when active changed. */
  key(down: boolean, t: number): boolean {
    if (down === this.down) return false;
    const before = this.active;
    this.down = down;
    if (down) {
      this.downAt = t;
      this.rotation = 0;
      this.pressEndsToggle = this.toggled;
      this.toggled = false;
    } else {
      const tap = t - this.downAt <= TAP_MS && this.rotation <= TAP_MAX_COUNTS;
      if (tap && !this.pressEndsToggle) this.toggled = true;
    }
    if (!this.active) this.remainder = 0;
    return this.active !== before;
  }

  /** Rotation in sensor counts (+ = right) → whole pixels to scroll (+ = down). */
  scroll(rotate: number, config: ScrollConfig): number {
    if (this.down) this.rotation += Math.abs(rotate);
    this.remainder += rotate * config.speed * (config.invert ? -1 : 1);
    const pixels = Math.trunc(this.remainder);
    this.remainder -= pixels;
    return pixels;
  }

  /** Off now (the Troll stopped). */
  reset() {
    this.down = false;
    this.toggled = false;
    this.remainder = 0;
  }
}
