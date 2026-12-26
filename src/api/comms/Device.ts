import { SerialPort } from "serialport";
import { DeviceClass, DeviceType } from "@Renderer/types/devices";
import log from "electron-log/renderer";
import { DygmaDeviceType } from "@Renderer/types/dygmaDefs";
import { VirtualType } from "@Renderer/types/virtual";
import HID from "../hid/hid";
import DeviceMap from "./deviceMap";
import { ExtHIDInterface } from "./types";
import { ExtendedPort } from "./serial/SerialAPI";
import Hardware from "../hardware";
import { addMissingVirtualCommands } from "../hardware-virtual";
import { DelimiterParser } from "@serialport/parser-delimiter";

// The battery is polled every few seconds, so its traffic would flood the logs
const isSilentCommand = (cmd?: string) => cmd?.startsWith("wireless.battery") ?? false;

export type State = {
  selected: number;
  currentDevice: Device;
  deviceList: Array<Device>;
};

/**
 * Represents a connected Dygma device, handling communication over serial, HID, or from a virtual file.
 * @implements {DeviceClass}
 */
class Device implements DeviceClass {
  type: "serial" | "hid" | "virtual";
  path: string;
  manufacturer: string;
  serialNumber: string;
  pnpId: string;
  locationId: string;
  productId: string;
  vendorId: string;
  timeout: number;
  result: string;
  callbacks: Array<(value: unknown) => void>;
  // Command of each pending callback, in the same order, so responses can be matched to what was asked
  pendingCommands: Array<string>;
  device: DygmaDeviceType | undefined;
  port?: HID | SerialPort;
  commands?: { [key: string]: unknown };
  file?: boolean;
  isClosed: boolean;
  isSending: boolean;
  memoryMap: DeviceMap;
  fileData: VirtualType;
  currentDevice: Device;

  /**
   * Creates an instance of a Device.
   * @param {Device | HID | VirtualType | ExtendedPort} parameters - The device parameters from various sources.
   * @param {"serial" | "hid" | "virtual"} type - The type of the device connection.
   */
  constructor(parameters: Device | HID | VirtualType | ExtendedPort, type: "serial" | "hid" | "virtual") {
    // constructor for Device
    this.type = type;
    this.timeout = 5000;
    this.port = undefined;
    this.callbacks = [];
    this.pendingCommands = [];
    this.result = "";
    this.commands = undefined;
    this.file = false;
    this.isClosed = true;
    this.isSending = false;
    this.memoryMap = new DeviceMap();

    // Handling differences between object types
    let params;
    if (type === "serial") {
      params = parameters as DeviceType;
      this.path = params.path;
      this.manufacturer = params.manufacturer;
      this.serialNumber = params.serialNumber;
      this.pnpId = params.pnpId;
      this.locationId = params.locationId;
      this.productId = params.productId;
      this.vendorId = params.vendorId;
      this.device = params.device;
    }
    if (type === "hid") {
      params = parameters as HID;
      this.path = "";
      this.manufacturer = "Dygma";
      this.serialNumber = params.serialNumber;
      this.pnpId = "";
      this.locationId = "";
      this.productId = String(params.connectedDevice.productId);
      this.vendorId = String(params.connectedDevice.vendorId);
      const newDevice = params.connectedDevice as ExtHIDInterface;
      // Copy: newDevice.device is the shared hardware definition, setting chipId on it would hand
      // this keyboard's chip ID to every other device of the same model
      this.device = { ...newDevice.device, chipId: params.serialNumber };
      this.port = params as HID;
    }
    if (type === "virtual") {
      params = parameters as VirtualType;
      this.isClosed = false;
      this.path = "";
      this.manufacturer = params.device.info.vendor;
      this.serialNumber = params.virtual["hardware.chip_id"].data;
      this.pnpId = "";
      this.locationId = "";
      this.productId = params.device.usb.productId.toString(16);
      this.vendorId = params.device.usb.vendorId.toString(16);
      this.device = Device.getHWFVirtual(params.device);
      this.file = true;
      // A file saved before Combos (or any later feature) existed would make
      // the editors believe the firmware lacks it.
      const added = addMissingVirtualCommands(params);
      if (added.length > 0) log.info("Virtual keyboard: added commands its file predates:", added.join(", "));
      this.fileData = params;
    }
  }

  /**
   * Gets the hardware definition for a virtual device by matching it with known hardware configurations.
   * @param {DygmaDeviceType} dev - The virtual device configuration.
   * @returns {DygmaDeviceType} The corresponding hardware device definition.
   */
  static getHWFVirtual = (dev: DygmaDeviceType): DygmaDeviceType => {
    let result: DygmaDeviceType;
    Hardware.serial.forEach(hdev => {
      if (
        hdev.info.product === dev.info.product &&
        hdev.info.vendor === dev.info.vendor &&
        hdev.info.keyboardType === dev.info.keyboardType
      ) {
        result = hdev;
      } else {
        result = dev;
      }
    });

    return result;
  };

  /**
   * Retrieves the list of available commands from a serial device.
   * @param {Device} dev - The device instance.
   * @returns {Promise<string[]>} A promise that resolves to an array of commands.
   */
  static help = async (dev: Device): Promise<string[]> => {
    const data = await dev.request("help");
    const result = data.split(/\r?\n/).filter(v => v.length > 0);
    log.debug("requesting to fill help: ", dev, result);
    return result;
  };

  /**
   * Retrieves the list of available commands from an HID device.
   * @param {Device} dev - The device instance.
   * @returns {Promise<string[]>} A promise that resolves to an array of commands.
   */
  static HIDhelp = async (dev: Device): Promise<string[]> => {
    const data = await dev.hidRequest("help");
    const result = data.split(/\r?\n/).filter(v => v.length > 0);
    log.debug("requesting to fill help: ", dev, result);
    return result;
  };

  /**
   * Attaches a serial port to the device instance, sets up data handling, and fetches available commands.
   * @param {SerialPort} serialport - The serial port to attach.
   * @returns {Promise<void>}
   */
  async addPort(serialport: SerialPort): Promise<void> {
    this.port = serialport;
    this.type = "serial";
    this.isClosed = false;
    // Port is loaded, creating message handler
    const parser = this.port.pipe(new DelimiterParser({ delimiter: "\r\n" }));
    parser.on("data", (data: Buffer) => {
      const utfData = data.toString("utf-8");
      if (!isSilentCommand(this.pendingCommands[0])) log.debug("addport: incoming data:", utfData);

      if (utfData === "." || utfData.endsWith(".")) {
        const { result } = this;
        const resolve = this.callbacks.shift();
        this.pendingCommands.shift();

        this.result = "";
        if (resolve) {
          resolve(result.trim());
        }
      } else if (this.result.length === 0) {
        this.result = utfData;
      } else {
        this.result += `\r\n${utfData}`;
      }
    });
    if (!this.device.bootloader) {
      const kbCommands = await Device.help(this);
      log.debug("these are the commands", kbCommands);
      this.commands = {
        help: kbCommands,
      };
    }
  }

  /**
   * Configures the device as an HID device and fetches its commands.
   * @returns {Promise<void>}
   */
  async addHID(): Promise<void> {
    const kbCommands = await Device.HIDhelp(this);
    this.isClosed = false;
    log.debug("these are the commands", kbCommands);
    this.commands = {
      help: kbCommands,
    };
  }

  /**
   * Closes the connection to the device and clears the memory map.
   * @returns {Promise<void>}
   */
  async close(): Promise<void> {
    try {
      if (this.type === "serial")
        await this.port?.close(err => {
          if (err) {
            log.warn("Error when closing device", err);
          }
        });
      if (this.type === "hid") await (this.port as HID).connectedDevice.close();
      this.memoryMap = new DeviceMap();
      this.isClosed = true;
      this.port = undefined;
    } catch (error) {
      log.error(error);
    }
  }

  /**
   * Sends a command to a serial device and returns the response, with a timeout.
   * @param {string} command - The command to send.
   * @param {...string} args - Arguments for the command.
   * @returns {Promise<string>} A promise that resolves with the device's response.
   */
  request(command: string, ...args: Array<string>): Promise<string> {
    if (!isSilentCommand(command)) log.debug("device.request:", command, ...args);
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Communication timeout of '${command}' command`));
      }, this.timeout);
      this.serialRequest(command, ...args)
        .then((data: string) => {
          clearTimeout(timer);
          resolve(data as string);
        })
        .catch((err: Error) => {
          log.warn("Error sending request", err);
          reject(new Error("Error sending request"));
        });
    });
  }

  /**
   * Sends a command and its arguments to the serial port.
   * @param {string} cmd - The command to send.
   * @param {...string} args - Arguments for the command.
   * @returns {Promise<string>} A promise that resolves with the device's response.
   * @throws {Error} If the device is not connected.
   */
  async serialRequest(cmd: string, ...args: string[]): Promise<string> {
    if (!isSilentCommand(cmd)) log.debug("performing request");
    if (!this.port) throw new Error("Device not connected!");

    let request = cmd;
    if (args && args.length > 0) {
      request = `${request} ${args.join(" ")}`;
    }
    request += "\n";

    return new Promise<string>(resolve => {
      this.callbacks.push(resolve);
      this.pendingCommands.push(cmd);
      (this.port as SerialPort).write(request);
    });
  }

  /**
   * Sends a command and its arguments to an HID device.
   * @param {string} cmd - The command to send.
   * @param {...string} args - Arguments for the command.
   * @returns {Promise<string>} A promise that resolves with the device's response.
   * @throws {Error} If the device is not connected.
   */
  async hidRequest(cmd: string, ...args: Array<string>): Promise<string> {
    if (this.port === undefined) throw new Error("Device not connected!");

    let request = cmd;
    if (args && args.length > 0) {
      request = `${request} ${args.join(" ")}`;
    }
    request += "\n";

    let returnValue = "";
    await (this.port as HID).sendData(
      request,
      (rxData: string) => {
        returnValue = rxData;
      },
      (err: Error) => {
        log.warn("now closing device", err);
        try {
          (this.port as HID).close();
        } catch (error) {
          log.warn("error when closing the device: ", error);
        }
      },
    );
    if (!isSilentCommand(cmd)) log.debug("device.hid.request:", cmd, ...args, "retured: ", returnValue);
    return returnValue;
  }

  /**
   * Simulates sending a command to a virtual device by reading from or writing to the virtual data object.
   * @param {string} cmd - The command to execute.
   * @param {...string} args - Arguments for the command.
   * @returns {Promise<string>} A promise that resolves with the virtual data.
   */
  async virtualRequest(cmd: string, ...args: string[]): Promise<string> {
    log.debug("performing virtual request");
    // A command the file doesn't have (another board's feature) used to throw
    // here on write; ignore the write, as a keyboard ignores a command it lacks.
    if (args.length > 0 && this.fileData.virtual[cmd]?.eraseable) {
      this.fileData.virtual[cmd].data = args.join(" ");
    }
    log.debug(`reading virtual data from ${cmd}: `, this.fileData.virtual[cmd]);
    let result = "";
    if (this.fileData.virtual[cmd] !== undefined) {
      result = this.fileData.virtual[cmd].data;
    }
    log.debug("Virtual Comms result: ", result);
    return new Promise<string>(resolve => {
      resolve(result);
    });
  }

  /**
   * Sends a command to the device, using a cache to avoid redundant requests.
   * @param {string} cmd - The command to send.
   * @param {...string} args - Arguments for the command.
   * @returns {Promise<string | undefined>} The result of the command, or undefined if the device is closed.
   */
  async command(cmd: string, ...args: Array<string>): Promise<string | undefined> {
    if (this.isClosed || (this.port === undefined && !this.file)) return undefined;

    // HashMap cache to improve performance
    if (!args || args.length === 0) {
      // if no args and it hits the cache, return the cache
      if (this.memoryMap.has(cmd)) return this.memoryMap.get(cmd);
    }
    if (args && args.length > 0) {
      // if args and no changes with cache, return cache instead of sending the command to the keyboard
      if (this.memoryMap.isUpdated(cmd, args.join(" "))) return this.memoryMap.get(cmd);
    }

    let result = "";
    this.isSending = true;
    try {
      if (this.type === "serial") result = await this.request(cmd, ...args);
      if (this.type === "hid") result = await this.hidRequest(cmd, ...args);
      if (this.type === "virtual") result = await this.virtualRequest(cmd, ...args);
    } catch (error) {
      log.warn("Error when handling request", error);
      result = error;
    }
    if (!args || args.length === 0) {
      // if no args and it hits the cache, return the cache
      this.memoryMap.set(cmd, result);
    } else {
      this.memoryMap.set(cmd, args.join(" "));
    }
    this.isSending = false;
    return result;
  }

  /**
   * Sends a command to the device, bypassing the cache.
   * @param {string} cmd - The command to send.
   * @param {...string} args - Arguments for the command.
   * @returns {Promise<string | undefined>} The result of the command, or undefined if the device is closed.
   */
  async noCacheCommand(cmd: string, ...args: Array<string>): Promise<string | undefined> {
    if (this.isClosed || (this.port === undefined && !this.file)) return undefined;

    let result = "";
    this.isSending = true;
    try {
      if (this.type === "serial") result = await this.request(cmd, ...args);
      if (this.type === "hid") result = await this.hidRequest(cmd, ...args);
      if (this.type === "virtual") result = await this.virtualRequest(cmd, ...args);
    } catch (error) {
      log.warn("Error when handling request", error);
      result = error;
    }
    if (!args || args.length === 0) {
      // if no args and it hits the cache, return the cache
      this.memoryMap.set(cmd, result);
    } else {
      this.memoryMap.set(cmd, args.join(" "));
    }
    this.isSending = false;
    return result;
  }

  /**
   * Writes an array of strings to the serial port sequentially, ensuring each part is sent before the next.
   * @param {Array<string>} parts - The array of string parts to write.
   * @param {() => void} cb - A callback to execute when all parts have been written.
   * @returns {Promise<void>}
   */
  async write_parts(parts: Array<string>, cb: () => void): Promise<void> {
    if (!parts || parts.length === 0) {
      cb();
      return;
    }

    let part = parts.shift();
    part += " ";
    (this.port as SerialPort).write(part);
    (this.port as SerialPort).drain(async () => {
      await this.write_parts(parts, cb);
    });
  }

  /**
   * A type guard to check if an object is a Device instance.
   * @param {Device | VirtualType} device - The object to check.
   * @returns {device is Device} True if the object is a Device instance.
   */
  static isDevice = (device: Device | VirtualType): device is Device => "type" in device;
}

export default Device;
