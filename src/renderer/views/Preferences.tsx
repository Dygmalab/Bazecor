// -*- mode: js-jsx -*-
/* Bazecor -- Kaleidoscope Command Center
 * Copyright (C) 2018, 2019  Keyboardio, Inc.
 * Copyright (C) 2019, 2024  DygmaLab SE
 *
 * This program is free software: you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 3.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 */

import React, { useState, useEffect, useCallback } from "react";
import { ipcRenderer } from "electron";
import { motion } from "framer-motion";
import log from "electron-log/renderer";
import { toast } from "react-toastify";
import { i18n } from "@Renderer/i18n";
import "react-toastify/dist/ReactToastify.css";

// Custom modules imports
import { KeyboardSettings } from "@Renderer/modules/Settings/KeyboardSettings";
import BackupSettings from "@Renderer/modules/Settings/BackupSettings";
import FileBackUpHandling from "@Renderer/modules/Settings/FileBackUpHandling";
import {
  DeviceConnectedPreview,
  GeneralSettings,
  NeuronSettings,
  AdvancedSettings,
  LEDSettings,
  RFSettings,
  BatterySettings,
  EnergyManagement,
  LayerLensSettings,
  LayerLensOnboarding,
} from "@Renderer/modules/Settings";

import { PageHeader } from "@Renderer/modules/PageHeader";
import ToastMessage from "@Renderer/components/atoms/ToastMessage";
import {
  IconBattery,
  IconFlashlight,
  IconFloppyDisk,
  IconKeyboard,
  IconLogoDygma,
  IconSignal,
  IconChip,
  IconLens,
} from "@Renderer/components/atoms/icons";

import Store from "@Renderer/utils/Store";
import { supportsTrueSleep } from "@Renderer/utils/deviceCapabilities";
import { useDevice } from "@Renderer/DeviceContext";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@Renderer/components/atoms/Tabs";
import { Badge } from "@Renderer/components/atoms/Badge";
import { KBDataPref, PrefState, PreferencesProps } from "@Renderer/types/preferences";
import { WirelessInterface } from "@Renderer/types/wireless";
import LogoLoader from "@Renderer/components/atoms/loader/LogoLoader";
import { Neuron } from "@Renderer/types/neurons";
import deviceDisplayName from "@Renderer/utils/deviceDisplayName";
import Backup from "../../api/backup";
import { delay } from "../../api/flash/delay";
import { confirmBox } from "../utils/messageBox";

const store = Store.getStore();

const initialWireless = {
  battery: {
    LeftLevel: 0,
    RightLevel: 0,
    LeftState: 0,
    RightState: 0,
    savingMode: false,
  },
  energy: {
    modes: 0,
    currentMode: 0,
    disable: 0,
  },
  bluetooth: {
    infoChannel1: "",
    infoChannel2: "",
    infoChannel3: "",
    infoChannel4: "",
    infoChannel5: "",
    deviceName: "",
  },
  rf: {
    channelHop: 0,
    power: 0,
  },
  brightness: 0,
  brightnessUG: 0,
  fade: 0,
  idleleds: 0,
  true_sleep: false,
  true_sleep_time: 0,
};

const initialKBData = {
  keymap: {
    custom: new Array<number>(),
    default: new Array<number>(),
    onlyCustom: 1,
  },
  ledBrightness: 255,
  ledBrightnessUG: 255,
  defaultLayer: 126,
  ledIdleTimeLimit: 0,
  qukeysHoldTimeout: 0,
  qukeysOverlapThreshold: 0,
  qukeysMinHold: 0,
  qukeysMinPrior: 0,
  SuperTimeout: 0,
  SuperRepeat: 20,
  SuperWaitfor: 500,
  SuperHoldstart: 0,
  SuperOverlapThreshold: 0,
  autoshiftTimeout: 175,
  capswordTimeout: 5000,
  combosWindow: 10,
  combosIdleTime: 100,
  mouseSpeed: 1,
  mouseSpeedDelay: 2,
  mouseAccelSpeed: 1,
  mouseAccelDelay: 2,
  mouseWheelSpeed: 1,
  mouseWheelDelay: 100,
  mouseSpeedLimit: 1,
  showDefaults: false,
  capsLockIndicatorSupported: false,
  capsLockIndicatorEnabled: false,
  capsLockIndicatorColor: {
    r: 255,
    g: 80,
    b: 0,
  },
};

const initialPreferences = {
  devTools: false,
  advanced: false,
  verbose: store.get("settings.verbose") as boolean,
  darkMode: store.get("settings.darkMode") as string,
  neurons: store.get("neurons") as Array<Neuron>,
  selectedNeuron: 0,
  neuronID: "",
};

const Preferences = (props: PreferencesProps) => {
  const { state } = useDevice();

  const [bkp] = useState(new Backup());
  const [modified, setModified] = useState(false);
  const [localloading, setLocalLoading] = useState(true);

  // Keyboard & App Prefrerences data storage
  const [wireless, setWireless] = useState<WirelessInterface>(initialWireless);
  const [kbData, setKbData] = useState<KBDataPref>(initialKBData);
  const [preferencesState, setPreferencesState] = useState<PrefState>(initialPreferences);

  // Destructuring PROPS
  const {
    connected,
    allowBeta,
    updateAllowBetas,
    autoUpdate,
    updateAutoUpdate,
    startContext,
    cancelContext,
    toggleDarkMode,
    toggleBackup,
    setLoading,
    saveButtonRef,
    discardChangesButtonRef,
  } = props;
  const [activeTab, setActiveTab] = useState(connected ? "Keyboard" : "Application");

  // Layer Lens is available for Sonsei (fw >= 1.0.0), Defy (fw >= 2.3.0) and Raise2
  // (fw >= 1.5.0). The capability is written to the store on connect (see App.tsx
  // onKeyboardConnect). Raise (Raise1) never sets this flag, so the nav item stays
  // hidden for it whatever the firmware.
  const lensCapabilityRaw = store.get("capabilities.lens");
  const isLensAvailable =
    lensCapabilityRaw === true || lensCapabilityRaw === "true" || lensCapabilityRaw === 1 || lensCapabilityRaw === "1";

  const getNeuronData = useCallback(async () => {
    let localNeuronID = "";
    const newKbData: KBDataPref = {
      ...initialKBData,
      keymap: {
        ...initialKBData.keymap,
        custom: [],
        default: [],
      },
      capsLockIndicatorColor: {
        ...initialKBData.capsLockIndicatorColor,
      },
    };

    if (state.currentDevice) {
      await state.currentDevice.command("hardware.chip_id").then((neuronID: string) => {
        const neuronIDParsed = neuronID.replace(/\s/g, "");
        localNeuronID = neuronIDParsed;
      });

      await state.currentDevice.command("settings.defaultLayer").then((layer: string) => {
        const layerParsed = layer ? parseInt(layer, 10) : 126;
        newKbData.defaultLayer = layerParsed <= 126 ? layerParsed : 0;
      });

      await state.currentDevice.command("keymap.onlyCustom").then((onlyCustom: string) => {
        newKbData.keymap.onlyCustom = parseInt(onlyCustom, 10);
      });
      await state.currentDevice.command("led.brightness").then((brightness: string) => {
        const brightnessParsed = brightness ? parseInt(brightness, 10) : -1;
        newKbData.ledBrightness = brightnessParsed;
      });

      await state.currentDevice.command("led.brightnessUG").then((brightness: string) => {
        const brightnessParsed = brightness ? parseInt(brightness, 10) : -1;
        newKbData.ledBrightnessUG = brightnessParsed;
      });

      await state.currentDevice.command("idleleds.time_limit").then((limit: string) => {
        newKbData.ledIdleTimeLimit = limit ? parseInt(limit, 10) : -1;
      });

      const cachedHelp = state.currentDevice.commands?.help;
      const supportedCommands = Array.isArray(cachedHelp)
        ? (cachedHelp as string[])
        : (((await state.currentDevice.command("help")) as string | undefined) ?? "")
            .split(/\r?\n/)
            .filter(command => command.length > 0);
      newKbData.capsLockIndicatorSupported =
        supportedCommands.includes("led.capsLockIndicator.enabled") && supportedCommands.includes("led.capsLockIndicator.color");

      if (newKbData.capsLockIndicatorSupported) {
        await state.currentDevice.command("led.capsLockIndicator.enabled").then((enabled: string) => {
          newKbData.capsLockIndicatorEnabled = enabled ? parseInt(enabled, 10) > 0 : false;
        });

        await state.currentDevice.command("led.capsLockIndicator.color").then((color: string | undefined) => {
          const colorComponents = (color ?? "")
            .split(/\s+/)
            .slice(0, 3)
            .map(value => parseInt(value, 10));
          const [r, g, b] = colorComponents;

          if (colorComponents.length === 3 && colorComponents.every(value => Number.isFinite(value))) {
            newKbData.capsLockIndicatorColor = { r, g, b };
          }
        });
      }

      newKbData.showDefaults =
        store.get("settings.showDefaults") === undefined ? false : (store.get("settings.showDefaults") as boolean);

      // QUKEYS variables commands
      await state.currentDevice.command("qukeys.holdTimeout").then((holdTimeout: string) => {
        const holdTimeoutParsed = holdTimeout ? parseInt(holdTimeout, 10) : 250;
        newKbData.qukeysHoldTimeout = holdTimeoutParsed;
      });

      await state.currentDevice.command("qukeys.overlapThreshold").then((overlapThreshold: string) => {
        const overlapThresholdParsed = overlapThreshold ? parseInt(overlapThreshold, 10) : 80;
        // 1 is the lowest the setting goes: a keyboard still set to 0 shows 1 and is saved as 1
        newKbData.qukeysOverlapThreshold = Math.max(1, overlapThresholdParsed);
      });

      await state.currentDevice.command("qukeys.minimumHoldTime").then(async (minimumHoldTime: string) => {
        const minHoldParsed = minimumHoldTime ? parseInt(minimumHoldTime, 10) : undefined;
        let clampedMinHold = minHoldParsed;

        if (typeof minHoldParsed === "number" && minHoldParsed > 255) {
          clampedMinHold = 255;
          if (state.currentDevice) {
            await state.currentDevice.command("qukeys.minimumHoldTime", "255");
          }
        }

        newKbData.qukeysMinHold = clampedMinHold;
      });

      await state.currentDevice.command("qukeys.minimumPriorInterval").then((minimumPriorInterval: string) => {
        const minPriorParsed = minimumPriorInterval ? parseInt(minimumPriorInterval, 10) : undefined;
        newKbData.qukeysMinPrior = minPriorParsed;
      });

      // SuperKeys variables commands
      await state.currentDevice.command("superkeys.timeout").then((timeout: string) => {
        const timeoutParsed = timeout ? parseInt(timeout, 10) : 250;
        newKbData.SuperTimeout = timeoutParsed;
      });

      await state.currentDevice.command("superkeys.holdstart").then((holdstart: string) => {
        const holdstartParsed = holdstart ? parseInt(holdstart, 10) : 200;
        newKbData.SuperHoldstart = holdstartParsed;
      });

      await state.currentDevice.command("superkeys.overlap").then((overlap: string) => {
        const overlapThreshold = overlap ? parseInt(overlap, 10) : 80;
        newKbData.SuperOverlapThreshold = overlapThreshold;
      });

      /* AUTOSHIFT / CAPSWORD variables commands.
       *
       * An empty reply here means the firmware on the device does not know the
       * command at all -- i.e. it predates these features. That is the single
       * most useful thing to see in the log when a newly assigned Autoshift or
       * CapsWord key does nothing on the keyboard, so log the raw reply rather
       * than only the parsed value. */
      /* autoshift.enabled / capsword.enabled are no longer read: both features
       * are always on, so the stored value is not a setting the user can
       * disagree with. It is still written on save, to re-enable a keyboard
       * that an earlier build left switched off. */
      // Firmware older than the one that ships these features doesn't know their commands
      // (see capabilities.* in App.tsx), so they are not sent to it at all.
      if (store.get("capabilities.autoshift")) {
        await state.currentDevice.command("autoshift.timeout").then((timeout: string) => {
          log.info(`[Autoshift] focus autoshift.timeout ->`, JSON.stringify(timeout));
          newKbData.autoshiftTimeout = timeout ? parseInt(timeout, 10) : 175;
        });
      }

      if (store.get("capabilities.capsword")) {
        await state.currentDevice.command("capsword.timeout").then((timeout: string) => {
          log.info(`[CapsWord] focus capsword.timeout ->`, JSON.stringify(timeout));
          newKbData.capswordTimeout = timeout ? parseInt(timeout, 10) : 5000;
        });
      }

      if (store.get("capabilities.combos")) {
        await state.currentDevice.command("combos.window").then((window: string) => {
          log.info(`[Combos] focus combos.window ->`, JSON.stringify(window));
          if (!window) log.warn("[Combos] empty reply: this firmware does not support combos.window");
          newKbData.combosWindow = window ? parseInt(window, 10) : 10;
        });

        await state.currentDevice.command("combos.idleTime").then((idleTime: string) => {
          log.info(`[Combos] focus combos.idleTime ->`, JSON.stringify(idleTime));
          if (!idleTime) log.warn("[Combos] empty reply: this firmware does not support combos.idleTime");
          newKbData.combosIdleTime = idleTime ? parseInt(idleTime, 10) : 100;
        });
      }

      // Read here rather than at module load: it changes when the keyboard (or its firmware) does
      const sk20Raw = store.get("capabilities.sk20");
      const sk20 = sk20Raw === true || sk20Raw === "true" || sk20Raw === 1 || sk20Raw === "1";
      if (sk20) {
        const fastHold = newKbData.qukeysHoldTimeout;
        const superHold = newKbData.SuperHoldstart;

        if (typeof fastHold === "number" && typeof superHold === "number" && fastHold >= 0 && superHold >= 0) {
          const mergedHold = fastHold < superHold ? fastHold : superHold;
          newKbData.qukeysHoldTimeout = mergedHold;
          newKbData.SuperHoldstart = mergedHold;
        } else if (typeof superHold === "number" && superHold >= 0) {
          newKbData.qukeysHoldTimeout = superHold;
        } else {
          newKbData.SuperHoldstart = fastHold;
        }
      }

      // MOUSE variables commands
      await state.currentDevice.command("mouse.speed").then((speed: string) => {
        const speedParsed = speed ? parseInt(speed, 10) : 1;
        newKbData.mouseSpeed = speedParsed;
      });

      await state.currentDevice.command("mouse.accelSpeed").then((accelSpeed: string) => {
        const accelSpeedParsed = accelSpeed ? parseInt(accelSpeed, 10) : 1;
        newKbData.mouseAccelSpeed = accelSpeedParsed;
      });

      await state.currentDevice.command("mouse.wheelSpeed").then((wheelSpeed: string) => {
        const wheelSpeedParsed = wheelSpeed ? parseInt(wheelSpeed, 10) : 1;
        newKbData.mouseWheelSpeed = wheelSpeedParsed;
      });

      await state.currentDevice.command("mouse.speedLimit").then((speedLimit: string) => {
        const speedLimitParsed = speedLimit ? parseInt(speedLimit, 10) : 127;
        newKbData.mouseSpeedLimit = speedLimitParsed;
      });

      setKbData(prevKbData => ({
        ...prevKbData,
        ...newKbData,
      }));
      setPreferencesState(prevPreferencesState => ({
        ...prevPreferencesState,
        neuronID: localNeuronID,
        darkMode: store.get("settings.darkMode") as string,
        neurons: store.get("neurons") as Array<Neuron>,
      }));
    }
    return localNeuronID;
  }, [state.currentDevice]);

  const getWirelessPreferences = useCallback(async () => {
    const newWireless = { ...initialWireless };
    const hasTrueSleep = supportsTrueSleep(state.currentDevice?.device?.info?.product as string);
    setLoading(true);
    // Battery commands
    if (state.currentDevice) {
      await state.currentDevice.command("wireless.battery.left.level").then((batteryLevel: string) => {
        newWireless.battery.LeftLevel = batteryLevel ? parseInt(batteryLevel, 10) : 100;
      });
      await state.currentDevice.command("wireless.battery.right.level").then((batteryLevel: string) => {
        newWireless.battery.RightLevel = batteryLevel ? parseInt(batteryLevel, 10) : 100;
      });
      await state.currentDevice.command("wireless.battery.left.status").then((stateLeftStatus: string) => {
        newWireless.battery.LeftState = stateLeftStatus ? parseInt(stateLeftStatus, 10) : 0;
      });
      await state.currentDevice.command("wireless.battery.right.status").then((stateRightStatus: string) => {
        newWireless.battery.RightState = stateRightStatus ? parseInt(stateRightStatus, 10) : 0;
      });
      await state.currentDevice.command("wireless.battery.savingMode").then((batteryMode: string) => {
        newWireless.battery.savingMode = parseInt(batteryMode, 10) > 0;
      });

      // Energy saving commands

      await state.currentDevice.command("led.brightness.wireless").then((brightness: string) => {
        newWireless.brightness = brightness ? parseInt(brightness, 10) : 0;
      });
      await state.currentDevice.command("led.brightnessUG.wireless").then((brightnessUG: string) => {
        newWireless.brightnessUG = brightnessUG ? parseInt(brightnessUG, 10) : 0;
      });
      await state.currentDevice.command("led.fade").then((fade: string) => {
        newWireless.fade = fade ? parseInt(fade, 10) : 0;
      });
      await state.currentDevice.command("idleleds.wireless").then((idleleds: string) => {
        newWireless.idleleds = idleleds ? parseInt(idleleds, 10) : 0;
      });
      await state.currentDevice.command("idleleds.true_sleep").then((trueSleep: string) => {
        // Boards that don't expose true sleep (Sonsei) always read as off, whatever
        // the firmware reports — the card is hidden for them, so a stale "1" would
        // be a setting the user can neither see nor turn back off.
        newWireless.true_sleep = hasTrueSleep && trueSleep ? parseInt(trueSleep, 10) === 1 : false;
      });
      await state.currentDevice.command("idleleds.true_sleep_time").then((trueSleepTime: string) => {
        newWireless.true_sleep_time = trueSleepTime ? parseInt(trueSleepTime, 10) : 0;
      });

      // Bluetooth commands

      await state.currentDevice.command("wireless.bluetooth.infoChannel 1").then((infoChannel1: string) => {
        newWireless.bluetooth.infoChannel1 = infoChannel1;
      });
      await state.currentDevice.command("wireless.bluetooth.infoChannel 2").then((infoChannel2: string) => {
        newWireless.bluetooth.infoChannel2 = infoChannel2;
      });
      await state.currentDevice.command("wireless.bluetooth.infoChannel 3").then((infoChannel3: string) => {
        newWireless.bluetooth.infoChannel3 = infoChannel3;
      });
      await state.currentDevice.command("wireless.bluetooth.infoChannel 4").then((infoChannel4: string) => {
        newWireless.bluetooth.infoChannel4 = infoChannel4;
      });
      await state.currentDevice.command("wireless.bluetooth.infoChannel 5").then((infoChannel5: string) => {
        newWireless.bluetooth.infoChannel5 = infoChannel5;
      });
      await state.currentDevice.command("wireless.bluetooth.deviceName").then((bluetoothState: string) => {
        newWireless.bluetooth.deviceName = bluetoothState;
      });

      // rf commands

      await state.currentDevice.command("wireless.rf.channelHop").then((rfChannelHop: string) => {
        newWireless.rf.channelHop = rfChannelHop ? parseInt(rfChannelHop, 10) : 0;
      });
      await state.currentDevice.command("wireless.rf.power").then((rfPower: string) => {
        newWireless.rf.power = rfPower ? parseInt(rfPower, 10) : 0;
      });
    }

    setWireless(newWireless);
    setLoading(false);
  }, [setLoading, state.currentDevice]);

  const saveKeymapChanges = async () => {
    if (state.currentDevice) {
      await state.currentDevice.command("keymap.onlyCustom", kbData.keymap.onlyCustom.toString());
      await state.currentDevice.command("settings.defaultLayer", kbData.defaultLayer.toString());
      await state.currentDevice.command("led.brightness", kbData.ledBrightness.toString());
      await state.currentDevice.command("led.brightnessUG", kbData.ledBrightnessUG.toString());
      if (kbData.ledIdleTimeLimit >= 0)
        await state.currentDevice.command("idleleds.time_limit", kbData.ledIdleTimeLimit.toString());
      if (kbData.capsLockIndicatorSupported) {
        await state.currentDevice.command("led.capsLockIndicator.enabled", kbData.capsLockIndicatorEnabled ? "1" : "0");
        await state.currentDevice.command(
          "led.capsLockIndicator.color",
          kbData.capsLockIndicatorColor.r.toString(),
          kbData.capsLockIndicatorColor.g.toString(),
          kbData.capsLockIndicatorColor.b.toString(),
        );
      }
      store.set("settings.showDefaults", kbData.showDefaults);
      // QUKEYS
      await state.currentDevice.command("qukeys.holdTimeout", kbData.qukeysHoldTimeout.toString());
      await state.currentDevice.command("qukeys.overlapThreshold", kbData.qukeysOverlapThreshold.toString());

      let minHoldValueToSend = "";
      if (typeof kbData.qukeysMinHold === "number" && kbData.qukeysMinHold > 0) {
        const clamped = kbData.qukeysMinHold > 255 ? 255 : kbData.qukeysMinHold;
        minHoldValueToSend = clamped.toString();
      }
      await state.currentDevice.command("qukeys.minimumHoldTime", minHoldValueToSend);
      await state.currentDevice.command(
        "qukeys.minimumPriorInterval",
        kbData.qukeysMinPrior ? kbData.qukeysMinPrior.toString() : "",
      );
      // SUPER KEYS
      await state.currentDevice.command("superkeys.timeout", kbData.SuperTimeout.toString());
      await state.currentDevice.command("superkeys.repeat", kbData.SuperRepeat.toString());
      await state.currentDevice.command("superkeys.waitfor", kbData.SuperWaitfor.toString());
      await state.currentDevice.command("superkeys.holdstart", kbData.SuperHoldstart.toString());
      await state.currentDevice.command("superkeys.overlap", kbData.SuperOverlapThreshold.toString());
      // AUTOSHIFT -- always enabled; only the hold time is configurable.
      if (store.get("capabilities.autoshift")) {
        log.info(`[Autoshift] saving timeout=${kbData.autoshiftTimeout}`);
        await state.currentDevice.command("autoshift.enabled", "1");
        await state.currentDevice.command("autoshift.timeout", kbData.autoshiftTimeout.toString());
      }
      // CAPSWORD -- likewise.
      if (store.get("capabilities.capsword")) {
        log.info(`[CapsWord] saving timeout=${kbData.capswordTimeout}`);
        await state.currentDevice.command("capsword.enabled", "1");
        await state.currentDevice.command("capsword.timeout", kbData.capswordTimeout.toString());
      }
      // COMBOS
      if (store.get("capabilities.combos")) {
        log.info(`[Combos] saving window=${kbData.combosWindow} idleTime=${kbData.combosIdleTime}`);
        await state.currentDevice.command("combos.window", kbData.combosWindow.toString());
        await state.currentDevice.command("combos.idleTime", kbData.combosIdleTime.toString());
      }
      // MOUSE KEYS
      await state.currentDevice.command("mouse.speed", kbData.mouseSpeed.toString());
      await state.currentDevice.command("mouse.speedDelay", kbData.mouseSpeedDelay.toString());
      await state.currentDevice.command("mouse.accelSpeed", kbData.mouseAccelSpeed.toString());
      await state.currentDevice.command("mouse.accelDelay", kbData.mouseAccelDelay.toString());
      await state.currentDevice.command("mouse.wheelSpeed", kbData.mouseWheelSpeed.toString());
      await state.currentDevice.command("mouse.wheelDelay", kbData.mouseWheelDelay.toString());
      await state.currentDevice.command("mouse.speedLimit", kbData.mouseSpeedLimit.toString());
    }
  };

  const saveWirelessChanges = async () => {
    if (state.currentDevice) {
      const hasTrueSleep = supportsTrueSleep(state.currentDevice.device.info.product as string);
      // Commands to be sent to the keyboard
      await state.currentDevice.command("wireless.battery.savingMode", wireless.battery.savingMode ? "1" : "0");
      await state.currentDevice.command("wireless.bluetooth.deviceName", wireless.bluetooth.deviceName);
      await state.currentDevice.command("wireless.rf.channelHop", wireless.rf.channelHop.toString());
      await state.currentDevice.command("wireless.rf.power", wireless.rf.power.toString());

      await state.currentDevice.command("led.brightness.wireless", wireless.brightness.toString());
      await state.currentDevice.command("led.brightnessUG.wireless", wireless.brightnessUG.toString());
      await state.currentDevice.command("led.fade", wireless.fade.toString());
      await state.currentDevice.command("idleleds.wireless", wireless.idleleds.toString());

      await state.currentDevice.command("led.brightness.wireless", wireless.brightness.toString());
      await state.currentDevice.command("led.brightnessUG.wireless", wireless.brightnessUG.toString());
      await state.currentDevice.command("led.fade", wireless.fade.toString());
      await state.currentDevice.command("idleleds.wireless", wireless.idleleds.toString());
      await state.currentDevice.command("idleleds.true_sleep", hasTrueSleep && wireless.true_sleep ? "1" : "0");
      await state.currentDevice.command("idleleds.true_sleep_time", wireless.true_sleep_time.toString());
    }
  };

  const destroyContext = async () => {
    setPreferencesState(initialPreferences);
    setKbData(initialKBData);
    await getNeuronData();
    if (state.currentDevice.device.info.keyboardType === "wireless" || state.currentDevice.device.wireless) {
      log.info("setting wireless");
      setWireless(initialWireless);
      await getWirelessPreferences();
    }
    setModified(false);
    cancelContext();
  };

  const saveContext = async () => {
    setLoading(true);
    await delay(250);

    try {
      await saveKeymapChanges();
      await saveWirelessChanges();

      const commands = await Backup.Commands(state.currentDevice);
      const backup = await bkp.DoBackup(commands, preferencesState.neuronID, state.currentDevice);
      Backup.SaveBackup(backup, state.currentDevice);

      toast.success(<ToastMessage title={i18n.success.preferencesSaved} icon={<IconFloppyDisk />} />, {
        position: "top-right",
        autoClose: 5000,
        hideProgressBar: false,
        closeOnClick: true,
        pauseOnHover: true,
        draggable: true,
        progress: undefined,
        icon: "",
      });
    } catch (error) {
      log.error(error);
      toast.error(
        <ToastMessage
          title={i18n.errors.preferenceFailOnSave}
          content={i18n.errors.preferenceFailOnSaveBody}
          icon={<IconFloppyDisk />}
        />,
        {
          position: "top-right",
          autoClose: 5000,
          hideProgressBar: false,
          closeOnClick: true,
          pauseOnHover: true,
          draggable: true,
          progress: undefined,
          icon: "",
        },
      );
    }
    await destroyContext();
    setLoading(false);
  };

  const updateKBData = (newKbData: KBDataPref) => {
    if (modified === false) {
      startContext();
      setKbData(newKbData);
      setModified(true);
    } else {
      setKbData(newKbData);
    }
  };

  const selectDefaultLayer = (value: string) => {
    const newKBData = { ...kbData, defaultLayer: parseInt(value, 10) };
    updateKBData(newKBData);
  };

  const onChangeOnlyCustomLayers = (checked: boolean) => {
    const newKBData = { ...kbData };
    newKBData.keymap.onlyCustom = checked ? 1 : 0;
    updateKBData(newKBData);
  };

  // NON-KEYBOARD PREFERENCES FUNCTIONS

  const onChangeDevTools = async (checked: boolean) => {
    try {
      await ipcRenderer.invoke("manage-devtools", checked);
      setPreferencesState(prevState => ({
        ...prevState,
        devTools: checked,
      }));
    } catch (error) {
      log.error("error when opening devTools");
    }
  };

  const selectDarkMode = (key: string) => {
    toggleDarkMode(key);
    setPreferencesState(prevState => ({
      ...prevState,
      darkMode: key,
    }));
  };

  const onChangeVerbose = () => {
    setPreferencesState(prevState => {
      log.transports.console.level = !prevState.verbose ? "verbose" : "info";
      store.set("settings.verbose", !prevState.verbose);
      return {
        ...prevState,
        verbose: !prevState.verbose,
      };
    });
  };

  const openDevTool = useCallback(() => {
    setPreferencesState(prefState => ({ ...prefState, devTools: true }));
  }, []);

  const closeDevTool = useCallback(() => {
    setPreferencesState(prefState => ({ ...prefState, devTools: false }));
  }, []);

  // NEURON FUNCTIONS
  const selectNeuron = (value: string) => {
    setPreferencesState(prevState => ({
      ...prevState,
      selectedNeuron: parseInt(value, 10),
    }));
  };

  const applyNeurons = (neurons: Neuron[]) => {
    store.set("neurons", neurons);
  };

  const updateNeuronName = (data: string) => {
    const neuronsToChangeName = preferencesState.neurons;
    neuronsToChangeName[preferencesState.selectedNeuron].name = data;
    setPreferencesState(prevState => ({
      ...prevState,
      neurons: neuronsToChangeName,
    }));
    applyNeurons(neuronsToChangeName);
  };

  const deleteNeuron = async (toDelete: number) => {
    const result = await confirmBox(i18n.keyboardSettings.neuronManager.deleteNeuron);
    if (result) {
      const newNeurons = JSON.parse(JSON.stringify(preferencesState.neurons));
      newNeurons.splice(toDelete, 1);
      setPreferencesState(prevState => ({
        ...prevState,
        neurons: newNeurons,
        selectedNeuron: newNeurons.length - 1 > toDelete ? toDelete : newNeurons.length - 1,
      }));
      applyNeurons(newNeurons);
    }
  };

  const handleTabChange = (value: string) => {
    setActiveTab(value);
  };

  // WIRELESS PREFERENCES FUNCTIONS

  const updateWireless = (wless: WirelessInterface) => {
    setWireless(wless);
    if (!modified) {
      setModified(true);
      startContext();
    }
  };

  const sendRePairCommand = async () => {
    if (state.currentDevice) {
      try {
        const result = await state.currentDevice.command("wireless.rf.syncPairing");
        log.info("command returned", result);
        toast.success(<ToastMessage title={`${i18n.success.pairedSuccesfully}`} icon={<IconChip />} />, {
          position: "top-right",
          autoClose: 2000,
          hideProgressBar: false,
          closeOnClick: true,
          pauseOnHover: false,
          draggable: false,
          progress: undefined,
          icon: "",
        });
      } catch (error) {
        log.error(error);
      }
    }
  };

  // USE EFFECTS!!!

  useEffect(() => {
    const init = async () => {
      setLoading(true);
      updateAutoUpdate(undefined);
      const NID = await getNeuronData();
      if (connected && (state.currentDevice.device.info.keyboardType === "wireless" || state.currentDevice.device.wireless))
        await getWirelessPreferences();
      const devTools = await ipcRenderer.invoke("is-devtools-opened");
      let darkMode = store.get("settings.darkMode") as string;
      if (!darkMode) {
        darkMode = "system";
      }
      const verbose = store.get("settings.verbose") as boolean;
      setPreferencesState(prevPreferencesState => ({
        ...prevPreferencesState,
        devTools,
        darkMode,
        verbose,
        selectedNeuron: prevPreferencesState.neurons.indexOf(prevPreferencesState.neurons.find((x: Neuron) => x.id === NID)),
      }));

      ipcRenderer.on("opened-devtool", openDevTool);
      ipcRenderer.on("closed-devtool", closeDevTool);
      setLocalLoading(false);
      setModified(false);
      setLoading(false);
    };
    init();
    return () => {
      ipcRenderer.off("opened-devtool", openDevTool);
      ipcRenderer.off("close-devtool", closeDevTool);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Render variables
  const tabVariants = {
    hidden: { opacity: 0 },
    visible: { opacity: 1, transition: { duration: 0.5 } },
  };

  const { neurons, selectedNeuron, darkMode, neuronID, devTools, verbose } = preferencesState;
  const { defaultLayer } = kbData;

  if (localloading)
    return (
      <div className="flex place-content-center h-full">
        <div className="my-auto">
          <LogoLoader />
        </div>
      </div>
    );

  return (
    <div className="px-3">
      <PageHeader
        text={i18n.preferences.title}
        showSaving
        contentSelector={false}
        saveContext={saveContext}
        destroyContext={destroyContext}
        inContext={modified}
        isSaving={localloading}
        styles="pageHeaderFlatBottom"
        saveButtonRef={saveButtonRef}
        discardChangesButtonRef={discardChangesButtonRef}
      />
      <div className="flex w-full mx-auto mt-4">
        <Tabs
          defaultValue="Application"
          orientation="vertical"
          className="w-full"
          value={activeTab}
          onValueChange={handleTabChange}
        >
          <div className="flex gap-3 w-full pb-4">
            <TabsList className="sticky top-20 flex flex-col self-start gap-1 px-5 py-4 text-left min-w-64 rounded-xl bg-tabMenu dark:bg-tabMenuDark">
              {connected && state.currentDevice ? (
                <>
                  <DeviceConnectedPreview
                    deviceName={neurons.find(x => x.id === neuronID) ? neurons.find(x => x.id === neuronID).name : ""}
                    deviceDisplayName={deviceDisplayName(state.currentDevice.device.info.displayName)}
                    nameChange={updateNeuronName}
                  />
                  <h4 className="uppercase text-xs dark:text-gray-300 pb-2 mb-1 mt-3 border-solid border-b border-gray-300/30 dark:border-gray-300/30">
                    Device settings
                  </h4>
                  <TabsTrigger value="Keyboard" variant="tab">
                    <IconKeyboard /> Keys and Layers
                  </TabsTrigger>
                  <TabsTrigger value="LED" variant="tab">
                    <IconFlashlight /> LED
                  </TabsTrigger>
                  {(state.currentDevice.device.info.keyboardType === "wireless" || state.currentDevice.device.wireless) && (
                    <>
                      <TabsTrigger value="Battery" variant="tab">
                        <IconBattery /> Battery
                      </TabsTrigger>
                      {/* <TabsTrigger value="Bluetooth" variant="tab">
                        <IconBluetooth /> Bluetooth Settings
                      </TabsTrigger> */}
                      {state.currentDevice.device.hasRF && (
                        <TabsTrigger value="RF" variant="tab">
                          <IconSignal /> RF Settings
                        </TabsTrigger>
                      )}
                    </>
                  )}
                </>
              ) : null}
              <h4
                className={`uppercase text-xs dark:text-gray-300 pb-2 mb-1 border-solid border-b border-gray-300/30 dark:border-gray-300/30 ${
                  connected ? "mt-3" : ""
                }`}
              >
                Global settings
              </h4>
              <TabsTrigger value="Application" variant="tab">
                <IconLogoDygma /> Application
              </TabsTrigger>
              {isLensAvailable && (
                <TabsTrigger value="LayerLens" variant="tab">
                  <IconLens /> Layer Lens
                  <Badge variant="subtle" size="xs">
                    Beta
                  </Badge>
                </TabsTrigger>
              )}
              <TabsTrigger value="Backups" variant="tab">
                <IconFloppyDisk /> Backups
              </TabsTrigger>
              {/* {connected && state.currentDevice ? (
                <TabsTrigger value="NeuronManager" variant="tab">
                  <IconNeuronManager /> Neuron Manager
                </TabsTrigger>
              ) : (
                ""
              )} */}
            </TabsList>
            <div className="rounded-xl bg-gray-25/50 dark:bg-gray-400/15 px-4 py-3 w-full">
              {connected && state.currentDevice ? (
                <>
                  <TabsContent value="Keyboard" className="w-full">
                    <motion.div initial="hidden" animate="visible" variants={tabVariants}>
                      <KeyboardSettings kbData={kbData} setKbData={updateKBData} connected={connected} />
                      <AdvancedSettings
                        connected={connected}
                        defaultLayer={defaultLayer}
                        selectDefaultLayer={selectDefaultLayer}
                        keyboardType={state.currentDevice.device.info.product as string}
                        neurons={neurons}
                        neuronID={neuronID}
                        selectedNeuron={selectedNeuron}
                        updateTab={handleTabChange}
                        onlyCustomLayers={kbData.keymap.onlyCustom.toString()}
                        onChangeOnlyCustomLayers={onChangeOnlyCustomLayers}
                        toggleBackup={toggleBackup}
                      />
                    </motion.div>
                  </TabsContent>
                  <TabsContent value="LED">
                    <motion.div initial="hidden" animate="visible" variants={tabVariants}>
                      <LEDSettings
                        kbData={kbData}
                        wireless={wireless}
                        setKbData={updateKBData}
                        setWireless={updateWireless}
                        connected={connected}
                        isWireless={
                          state.currentDevice.device.info.keyboardType === "wireless" || state.currentDevice.device.wireless
                        }
                        hasUnderglow={
                          (state.currentDevice.device.keyboardUnderglow?.ledsLeft?.length || 0) > 0 ||
                          (state.currentDevice.device.keyboardUnderglow?.ledsRight?.length || 0) > 0
                        }
                      />
                    </motion.div>
                  </TabsContent>
                  {(state.currentDevice.device.info.keyboardType === "wireless" || state.currentDevice.device.wireless) && (
                    <>
                      <TabsContent value="Battery">
                        <motion.div initial="hidden" animate="visible" variants={tabVariants}>
                          <BatterySettings
                            wireless={wireless}
                            changeWireless={updateWireless}
                            isCharging={false}
                            deviceType={state.currentDevice.device.info.product as string}
                          />
                          <EnergyManagement
                            wireless={wireless}
                            changeWireless={updateWireless}
                            updateTab={handleTabChange}
                            deviceType={state.currentDevice.device.info.product as string}
                          />
                        </motion.div>
                      </TabsContent>
                      {/* <TabsContent value="Bluetooth">
                        <motion.div initial="hidden" animate="visible" variants={tabVariants}>
                          Bluetooth Settings
                        </motion.div>
                      </TabsContent> */}
                      {state.currentDevice.device.hasRF && (
                        <TabsContent value="RF">
                          <motion.div initial="hidden" animate="visible" variants={tabVariants}>
                            <RFSettings wireless={wireless} changeWireless={updateWireless} sendRePair={sendRePairCommand} />
                          </motion.div>
                        </TabsContent>
                      )}
                    </>
                  )}
                </>
              ) : null}
              <TabsContent value="Application">
                <motion.div initial="hidden" animate="visible" variants={tabVariants}>
                  <GeneralSettings
                    selectDarkMode={selectDarkMode}
                    darkMode={darkMode}
                    neurons={neurons}
                    selectedNeuron={selectedNeuron}
                    devTools={devTools}
                    onChangeDevTools={onChangeDevTools}
                    verbose={verbose}
                    onChangeVerbose={onChangeVerbose}
                    allowBeta={allowBeta}
                    onChangeAllowBetas={updateAllowBetas}
                    autoUpdate={autoUpdate}
                    onChangeAutoUpdate={updateAutoUpdate}
                  />
                </motion.div>
              </TabsContent>
              {isLensAvailable && (
                <TabsContent value="LayerLens">
                  <motion.div initial="hidden" animate="visible" variants={tabVariants}>
                    <LayerLensOnboarding />
                    <LayerLensSettings />
                  </motion.div>
                </TabsContent>
              )}
              <TabsContent value="Backups">
                <motion.div initial="hidden" animate="visible" variants={tabVariants}>
                  <FileBackUpHandling />
                  {connected && state.currentDevice ? (
                    <BackupSettings
                      connected={connected}
                      neurons={neurons}
                      neuronID={neuronID}
                      toggleBackup={toggleBackup}
                      destroyContext={destroyContext}
                      enabled={!!(connected && state.currentDevice && state.currentDevice.type !== "hid")}
                    />
                  ) : (
                    ""
                  )}
                </motion.div>
              </TabsContent>
              {connected && state.currentDevice ? (
                <TabsContent value="NeuronManager">
                  <motion.div initial="hidden" animate="visible" variants={tabVariants}>
                    <NeuronSettings
                      neurons={neurons}
                      selectedNeuron={selectedNeuron}
                      selectNeuron={selectNeuron}
                      applyNeurons={applyNeurons}
                      updateNeuronName={updateNeuronName}
                      deleteNeuron={deleteNeuron}
                    />
                  </motion.div>
                </TabsContent>
              ) : (
                ""
              )}
            </div>
          </div>
        </Tabs>
      </div>
    </div>
  );
};

export default Preferences;
