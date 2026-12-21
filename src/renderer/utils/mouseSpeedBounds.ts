/* Cursor speed bounds of the mouse keys rework settings, in px/s. The firmware (MouseKeysDygma) stores the
 * speeds in steps of 20 px/s, up to 5100. */
const MOUSE_SPEED_STEP = 20;
const MOUSE_SPEED_MAX = 5100;

/**
 * macOS moves the cursor much less per count than Windows and Linux, so it gets the whole range of the
 * firmware. The others get half of it, rounded down to a speed the firmware can store.
 */
export default function mouseSpeedBounds(platform: NodeJS.Platform = process.platform) {
  const max = platform === "darwin" ? MOUSE_SPEED_MAX : Math.floor(MOUSE_SPEED_MAX / 2 / MOUSE_SPEED_STEP) * MOUSE_SPEED_STEP;

  return { min: MOUSE_SPEED_STEP, max, step: MOUSE_SPEED_STEP };
}
