import log from "electron-log/renderer";
import { DygmaDeviceType } from "@Renderer/types/dygmaDefs";
import { ExtHIDInterface } from "../comms/types";
import Hardware from "../hardware";

const DygmavendorID = 13807;
const DygmaproductID = [18, 33];
const HIDReportID = 5;
const DygmaUsage = 1;
const DygmaUsagePage = 65280;

type ReceiverHandler = (dataReceived: string) => void;
type ErrorHandler = (err: Error) => void;

/**
 * Custom error class for HID-related errors.
 */
class HIDError extends Error {
  /**
   * @param {string} message - The error message.
   */
  constructor(message: string) {
    super(message);
    this.name = "HIDError";
  }
}

/**
 * Manages communication with Dygma HID devices.
 */
class HID {
  connectedDevice: HIDDevice;
  private devices: Array<HIDDevice>;
  private dataReceived: string;
  private static encoder: TextEncoder;
  private static decoder: TextDecoder;
  serialNumber: string;

  /**
   * Initializes a new instance of the HID class.
   */
  constructor() {
    this.connectedDevice = null;
    this.devices = [];
    this.dataReceived = "";
    this.serialNumber = "";
    if (!HID.encoder || !HID.decoder) {
      HID.encoder = new TextEncoder();
      HID.decoder = new TextDecoder();
    }
  }

  /**
   * Retrieves a list of connected Dygma HID devices.
   * @returns {Promise<HIDDevice[]>} A promise that resolves with an array of HID devices.
   */
  static getDevices = async (): Promise<HIDDevice[]> => {
    const grantedDevices = await navigator.hid.getDevices();
    const filteredDevices = grantedDevices.filter(
      dev => dev.vendorId === DygmavendorID && DygmaproductID.includes(dev.productId),
    );
    const foundDevices: ExtHIDInterface[] = [];

    filteredDevices.forEach(device => {
      let name;
      let wireless = true;
      let layout = "ANSI";
      if (device.productName.includes("Raise2")) {
        const [nme, wless, ly] = device.productName.split(" ")[0].split("-");
        name = nme;
        wireless = wless.includes("Wless");
        layout = ly.includes("I") ? "ISO" : "ANSI";
        log.info("Raise2 Data", name, wireless, layout);
      }
      for (const Hdevice of Hardware.serial) {
        if (device.productId === Hdevice.usb.productId && device.vendorId === Hdevice.usb.vendorId) {
          if (device.productId === 33) {
            if (Hdevice.info.keyboardType === layout) {
              const newHID: ExtHIDInterface = device;
              newHID.device = Hdevice as DygmaDeviceType;
              foundDevices.push(newHID);
            }
          } else {
            const newHID: ExtHIDInterface = device;
            newHID.device = Hdevice as DygmaDeviceType;
            foundDevices.push(newHID);
          }
        }
      }
    });
    log.info("Usable found devices:", foundDevices);
    return foundDevices;
  };

  /**
   * Connects to a specific HID device by its index.
   * @param {number} index - The index of the device to connect to.
   * @returns {Promise<HIDDevice>} A promise that resolves with the connected device.
   * @throws {HIDError} If the device is already connected, no device is found, or the connection fails.
   */
  connectDevice = async (index: number): Promise<HIDDevice> => {
    // if we are already connected, we do not care and connect again
    log.info("Trying to connect HID");
    if (this.connectedDevice) {
      throw new HIDError("Device already connected");
    }

    const timeoutPromise = new Promise((_, reject) => {
      setTimeout(() => {
        reject(new Error("Timeout exceeded while waiting for device."));
      }, 500);
    });

    const connectPromise = Promise.race([
      navigator.hid.requestDevice({
        filters: [
          {
            vendorId: DygmavendorID,
            productId: DygmaproductID[0],
            usage: DygmaUsage,
            usagePage: DygmaUsagePage,
          },
          {
            vendorId: DygmavendorID,
            productId: DygmaproductID[1],
            usage: DygmaUsage,
            usagePage: DygmaUsagePage,
          },
        ],
      }),
      timeoutPromise,
    ]);
    try {
      const devices = (await connectPromise) as HIDDevice[];
      log.info("list of devices: ", devices);
      if (devices.length > 0) {
        const connectedDevice = devices[index];
        this.connectedDevice = connectedDevice;
        return connectedDevice;
      }
      throw new HIDError("No HID Devices to connect");
    } catch (err) {
      log.error(err);
      throw new HIDError("HID Device could not be connected");
    }
  };

  /**
   * Checks if a device at a given index is connected.
   * @param {number} index - The index of the device to check.
   * @returns {boolean} True if the device is connected, false otherwise.
   */
  isDeviceConnected = (index: number): boolean => {
    // if (process.platform !== "linux") return true;
    // try {
    //   fs.accessSync(device.path, fs.constants.R_OK | fs.constants.W_OK);
    // } catch (e) {
    //   return false;
    // }
    log.info("checking if device is connected: ", index, this.isConnected());
    return true;
  };

  /**
   * Checks if a device is supported by attempting to connect and retrieve its chip ID.
   * @param {number} index - The index of the device to check.
   * @returns {Promise<boolean>} A promise that resolves with true if the device is supported, false otherwise.
   */
  isDeviceSupported = async (index: number): Promise<boolean> => {
    // if (!device.device.isDeviceSupported) {
    log.info("checking if device is supported: ", index);
    let openedHere = false;
    try {
      await this.connectDevice(index);
      openedHere = !this.isOpen();
      await this.open();
      let chipid = "";
      await this.sendData(
        "hardware.chip_id\n",
        rxData => {
          chipid = rxData;
        },
        err => {
          log.info(err);
        },
      );
      // A keyboard that doesn't answer over HID (e.g. it is already being used over serial) can't be
      // identified, so it can't be matched with the instance already listed: it would show up twice
      if (!chipid.trim()) throw new HIDError("No chip ID received");
      this.serialNumber = chipid;
    } catch (error) {
      log.warn("Error when checking support: ", error);
      // Only release a handle this check opened, never one already in use
      if (openedHere && this.isOpen()) await this.connectedDevice.close().catch(() => {});
      return false;
    }
    return true;
  };

  /**
   * Opens a connection to the device.
   * @returns {Promise<void>}
   */
  connect = async (): Promise<void> => {
    try {
      await this.open();
    } catch (error) {
      log.info("Not able to connect to device", error);
    }
  };

  /**
   * Opens the connected HID device.
   * @returns {Promise<void>}
   * @throws {HIDError} If no device is connected.
   */
  open = async (): Promise<void> => {
    if (this.isConnected() && !this.isOpen()) {
      await this.connectedDevice.open();
      log.info("Device open");
      log.info(this.connectedDevice);
      return;
    }
    if (!this.isConnected()) {
      throw new HIDError("No connected device to open");
    }
  };

  /**
   * Closes the connection to the HID device.
   * @returns {Promise<void>}
   * @throws {HIDError} If the device is not open.
   */
  close = async (): Promise<void> => {
    if (this.isOpen()) {
      await this.connectedDevice.close();
    } else {
      throw new HIDError("Device is not open, no need to close");
    }
  };

  /**
   * Checks if a device is connected.
   * @returns {boolean} True if a device is connected, false otherwise.
   */
  isConnected = (): boolean => {
    if (this.connectedDevice) {
      return true;
    }
    return false;
  };

  /**
   * Checks if the connected device is open.
   * @returns {boolean} True if the device is open, false otherwise.
   */
  isOpen = (): boolean => this.isConnected() && this.connectedDevice.opened;

  /**
   * Removes null characters and trailing whitespace from a string.
   * @param {string} str - The string to purge.
   * @returns {string} The purged string.
   */
  static purgeUselessCharsEnd = (str: string): string => {
    // we remove null char and whitespaces from the end of the data received
    const nullCharacterRegex = new RegExp("\u0000", "g");
    const strWithoutNull = str.replace(nullCharacterRegex, "").trimEnd();
    const dataArray = strWithoutNull.split(" ");
    const lastItem = dataArray[dataArray.length - 1];
    const lastItemChar = lastItem.charCodeAt(0);
    if (lastItemChar === 0 || Number.isNaN(lastItemChar)) {
      dataArray.pop();
    }
    const rejoined = dataArray.join(" ");
    return rejoined;
  };

  /**
   * Sends data to the HID device and handles the response.
   * @param {string} dataToSend - The data to send.
   * @param {ReceiverHandler} receiverHandler - The callback to handle the received data.
   * @param {ErrorHandler} errorHandler - The callback to handle errors.
   * @returns {Promise<void>}
   * @throws {HIDError} If the device is not open.
   */
  sendData = async (dataToSend: string, receiverHandler: ReceiverHandler, errorHandler: ErrorHandler): Promise<void> => {
    const maxData = 200;
    this.dataReceived = "";
    const encodedData = HID.encoder.encode(dataToSend);
    const chunks = Math.ceil(encodedData.length / maxData);
    let startIndex;
    let endIndex;
    if (!this.isOpen()) {
      throw new HIDError("No open device");
    }
    // we declare the handler here so we can use it when we resolve the promise
    let receiveDataHandler: (event: HIDInputReportEvent) => void;
    let timeout: ReturnType<typeof setTimeout>;
    const allDataReceived = new Promise((resolve, reject) => {
      timeout = setTimeout(() => {
        if (this.connectedDevice) {
          this.connectedDevice.removeEventListener("inputreport", receiveDataHandler);
        }
        reject(new HIDError("HID send data took too much time"));
      }, 8000);
      receiveDataHandler = (event: HIDInputReportEvent) => {
        // we cannot differentiate if the user has several defys
        const { data, device, reportId } = event;

        if (!DygmaproductID.includes(device.productId) && reportId !== HIDReportID) return;

        const decodedData = HID.decoder.decode(data);
        if (decodedData.includes("\r\n.\r\n")) {
          const lastChunk = decodedData.replace("\r\n.\r\n", "");
          this.dataReceived += lastChunk;
          this.dataReceived = HID.purgeUselessCharsEnd(this.dataReceived);
          clearTimeout(timeout);
          resolve(this.dataReceived);
        } else {
          this.dataReceived += decodedData;
        }
      };
      this.connectedDevice.addEventListener("inputreport", receiveDataHandler);
    });
    const buffer = new ArrayBuffer(maxData);
    let bufferView;
    try {
      for (let i = 0; i < chunks; i += 1) {
        startIndex = maxData * i;
        endIndex = maxData * i + maxData;
        bufferView = new Uint8Array(buffer);
        bufferView.fill(0);
        bufferView.set(encodedData.slice(startIndex, endIndex), 0);
        // eslint-disable-next-line no-await-in-loop
        await this.sendChunkData(bufferView);
      }
    } catch (err) {
      // e.g. NotAllowedError when the OS refuses the write (the keyboard is busy over serial). Report it
      // through errorHandler like any other failure instead of leaving an unhandled rejection
      clearTimeout(timeout);
      this.connectedDevice.removeEventListener("inputreport", receiveDataHandler);
      allDataReceived.catch(() => {});
      errorHandler(err);
      return undefined;
    }
    return allDataReceived
      .then((totalDataReceived: string) => {
        this.connectedDevice.removeEventListener("inputreport", receiveDataHandler);
        receiverHandler(totalDataReceived);
      })
      .catch(err => errorHandler(err));
  };

  /**
   * Sends a chunk of data to the HID device.
   * @param {Uint8Array} data - The data chunk to send.
   * @returns {Promise<void>}
   * @private
   */
  private sendChunkData = async (data: Uint8Array): Promise<void> => {
    await this.connectedDevice.sendReport(HIDReportID, data);
  };
}

export default HID;
