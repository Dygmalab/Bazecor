export const SONSEI_VENDOR_ID = 0x35ef;
export const SONSEI_PRODUCT_ID = 0x0031;

export const SONSEI_KEYS_PER_LAYER = 60;
export const SONSEI_COLOR_LAYER_SIZE = 56;
export const SONSEI_PALETTE_SIZE = 16;

/**
 * Every keyboard Lens can visualize. Centralizes the per-product bits that used
 * to be Sonsei-only constants: the USB IDs used to detect the device over raw
 * HID, how many keys/LEDs a backup layer holds, and whether the palette is RGB
 * (3 bytes) or RGBW (4 bytes, e.g. Defy). Add a row here to support a new board
 * (Raise 2 next). `productIds` lists every app-mode PID (wired + wireless).
 *
 * keysPerLayer/colorLayerSize verified against real backups:
 *   Sonsei: 60 keys, 56 LEDs, RGB.   Defy: 80 keys, 178 LEDs, RGBW.
 *   Raise2: 80 keys, 176 LEDs (69 key + 107 underglow), RGBW.
 */
export type LensProduct = "Sonsei" | "Defy" | "Raise2";

export interface LensProductSpec {
  product: LensProduct;
  vendorId: number;
  productIds: number[];
  keysPerLayer: number;
  colorLayerSize: number;
  paletteFormat: "rgb" | "rgbw";
}

export const LENS_PRODUCTS: LensProductSpec[] = [
  {
    product: "Sonsei",
    vendorId: SONSEI_VENDOR_ID,
    productIds: [0x0031],
    keysPerLayer: 60,
    colorLayerSize: 56,
    paletteFormat: "rgb",
  },
  {
    product: "Defy",
    vendorId: 0x35ef,
    productIds: [0x0010, 0x0012],
    keysPerLayer: 80,
    colorLayerSize: 178,
    paletteFormat: "rgbw",
  },
  {
    // App-mode PID is 0x0021 for both ANSI and ISO in the current hardware
    // definitions (src/api/hardware-dygma-raise2-*/index.ts); 0x0023 is the PID
    // the ISO variant's own comment says it should use. Listing both so
    // detection keeps working if that gets corrected.
    product: "Raise2",
    vendorId: 0x35ef,
    productIds: [0x0021, 0x0023],
    keysPerLayer: 80,
    colorLayerSize: 176,
    paletteFormat: "rgbw",
  },
];

/** Lookup a product's spec by its Bazecor `product` name (case-insensitive). */
export function getProductSpec(product: string): LensProductSpec | undefined {
  return LENS_PRODUCTS.find(p => p.product.toLowerCase() === product.toLowerCase());
}

/** A crop of a product's drawing canvas, in that canvas's SVG units. */
export interface LensViewBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The part of each product's canvas the overlay shows (the key positions are
 * in src/lens/renderer/geometry-*.ts). The renderer draws it as the SVG viewBox
 * and the main process locks the overlay window to its shape, so both read it
 * from here and cannot drift apart.
 *
 * Each box leaves the same margin beside the keys as above them. The canvases
 * themselves (1270 wide for Sonsei and Defy, 1222 for Raise 2) leave four to
 * six times as much on each side, which showed as a band of empty window to
 * the left and right of the keyboard.
 */
export const LENS_VIEW_BOX: Record<LensProduct, LensViewBox> = {
  // Each half is rotated 10°, which puts the keys at x≈163..1106 with their
  // topmost corners at y≈77. The bottom is 10 below the innermost thumb keys,
  // whose arcs reach y≈503.
  Sonsei: { x: 136, y: 50, width: 997, height: 462 },
  // Keys span x 105..1164 and y≈71..550.
  Defy: { x: 84, y: 50, width: 1101, height: 515 },
  // Keys span x 84..1138 and y≈35..427. ANSI and ISO share the canvas.
  Raise2: { x: 64, y: 15, width: 1094, height: 430 },
};

/** The view box for `product`. Anything unknown gets the Sonsei's, the same
 * fallback the renderer uses for its drawing. */
export function lensViewBoxFor(product: string | null | undefined): LensViewBox {
  const spec = product ? getProductSpec(product) : undefined;
  return LENS_VIEW_BOX[spec ? spec.product : "Sonsei"];
}

/** Match an enumerated HID device (VID/PID) to a supported product, or null. */
export function productForUsbIds(vendorId: number, productId: number): LensProduct | null {
  const spec = LENS_PRODUCTS.find(p => p.vendorId === vendorId && p.productIds.includes(productId));
  return spec ? spec.product : null;
}

/** True if Lens knows how to visualize this Bazecor product. */
export function isSupportedLensProduct(product: string | undefined): boolean {
  return !!product && getProductSpec(product) !== undefined;
}

export const LENS_CONFIG_PATH_SEGMENTS = [".lens", "lens-config.json"];

export const OVERLAY_MAGIC_BYTE = 0xaa;
export const OVERLAY_PACKET_SIZE = 5;

export const PACKET_TYPE_OVERLAY = 0x01; // OVERLAY_KEY (superkey)
export const PACKET_TYPE_LAYER = 0x02;
export const PACKET_TYPE_OVERLAY_TAP = 0x03; // OVERLAY_TAP key
export const PACKET_TYPE_OVERLAY_HOLD = 0x04; // OVERLAY_HOLD key

export const OVERLAY_EVENT_RELEASE = 0x00;
export const OVERLAY_EVENT_TAP = 0x01;
export const OVERLAY_EVENT_HOLD = 0x02;
export const OVERLAY_EVENT_DOUBLE_TAP = 0x03;

// HID report ID for the Raw HID / vendor interface (firmware HID_REPORTID_RAWHID).
// USB HID prepends this ID at buf[0]; BLE HID strips it.
export const SONSEI_RAW_HID_REPORT_ID = 5;

// Deep link to System Settings → Privacy & Security → Input Monitoring.
export const MACOS_INPUT_MONITORING_SETTINGS_URL = "x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent";
