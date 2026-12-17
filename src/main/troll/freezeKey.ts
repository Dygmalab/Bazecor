/* Freeze key: while a key of the keyboard is held, the sleeve doesn't move the
 * cursor at all, so it can be put somewhere more comfortable (like lifting a
 * mouse). On release the cursor carries on from where it was left.
 *
 * Like the scroll key, it is an ordinary key that types nothing (F13–F20). */

import type { ScrollKey } from "./scrollMode";

export interface FreezeConfig {
  key: ScrollKey;
}

export const DEFAULT_FREEZE: FreezeConfig = { key: "F19" };
