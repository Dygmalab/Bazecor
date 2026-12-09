import { Octokit } from "@octokit/core";
import axios from "axios";
import SemVer from "semver";
import log from "electron-log/renderer";
import path from "path";
import fs from "fs";

import { ReleaseType } from "@Renderer/types/releases";
import { isFirmwareInDropdown } from "@Renderer/utils/versionRules";
import { toGitHubRateLimitError } from "@Renderer/utils/githubError";
import * as Context from "./context";

export const FocusAPIRead = async (context: Context.ContextType): Promise<Context.ContextType> => {
  try {
    if (context.deviceState === undefined) return context;
    const { currentDevice } = context.deviceState;
    context.device.bootloader = currentDevice.device?.bootloader !== undefined ? currentDevice.device.bootloader : false;
    context.device.info = currentDevice.device.info;
    context.device.sides = currentDevice.device?.sides || 2;
    if (context.device.bootloader) return context;
    log.info("CHECKING CONTEXT DEPENDENCIES: ", context.deviceState.currentDevice.device);
    const versionData = await currentDevice.noCacheCommand("version");
    // eslint-disable-next-line prefer-destructuring
    context.device.version = versionData.split(" ")[0];
    context.device.chipID = (await currentDevice.noCacheCommand("hardware.chip_id")).replace(/\s/g, "");
    if (Object.keys(context).length === 0 || Object.keys(context.device.info).length === 0) throw new Error("data is empty!");
  } catch (error) {
    log.warn("error when querying the device");
    log.error(error);
    throw new Error(error);
  }
  return context;
};

const loadAvailableFirmwareVersions = async (allowBeta: boolean) => {
  const Releases: ReleaseType[] = [];
  try {
    const octokit = new Octokit();
    const data = await octokit.request("GET /repos/{owner}/{repo}/releases", {
      owner: "Dygmalab",
      repo: "Firmware-release",
      // GitHub returns 30 releases by default, counting every product, so older versions would drop off the list
      per_page: 100,
      headers: {
        "X-GitHub-Api-Version": "2022-11-28",
      },
      mediaType: {
        format: "full",
      },
    });
    // log.info("Data from github!", JSON.stringify(data));
    data.data.forEach(release => {
      const releaseData = release.name?.split(" ");
      const name = releaseData ? releaseData[0] : "";
      const version = releaseData ? releaseData[1] : "";
      const body = release.body_html || "";
      const assets: Array<{
        name: string;
        url: string;
      }> = [];
      const newRelease: ReleaseType = { name, version, body, assets };
      if (release?.assets !== undefined) {
        release.assets.forEach(asset => {
          newRelease.assets.push({
            name: asset.name,
            url: asset.browser_download_url,
          });
          // log.info([asset.name, asset.browser_download_url]);
        });
      }
      // log.info(newRelease);
      if (newRelease.assets.length > 0 && (allowBeta || !newRelease.version?.includes("beta"))) {
        Releases.push(newRelease);
      }
    });
  } catch (error) {
    log.warn("error when querying GitHub with Octokit");
    log.error(error);
    const rateLimitError = toGitHubRateLimitError(error);
    if (rateLimitError) {
      throw rateLimitError;
    }
    throw error instanceof Error ? error : new Error(String(error));
  }
  // log.info(defyReleases);
  return Releases;
};

export const GitHubRead = async (context: Context.ContextType): Promise<Context.ContextType> => {
  const data = { ...context };
  let finalReleases: ReleaseType[];
  let isUpdated;
  let isBeta;
  try {
    const fwReleases = await loadAvailableFirmwareVersions(context.allowBeta);
    const productName = context.device.info.product;
    // Allowed FW range per product lives in src/versionRules.json
    finalReleases = fwReleases.filter(
      release => release.name === productName && isFirmwareInDropdown(productName, release.version),
    );
    finalReleases.sort((a, b) => (SemVer.lt(SemVer.clean(a.version) as string, SemVer.clean(b.version) as string) ? 1 : -1));
    if (context.device.bootloader) {
      data.firmwareList = finalReleases;
      data.isUpdated = false;
      data.isBeta = false;
      return data;
    }
    if (finalReleases.length > 0) {
      // Release names aren't consistent about the "v" prefix ("Defy v2.2.1" vs "Sonsei 1.1.0"), while the
      // firmware always reports it, so compare as semver instead of as plain strings
      const latestVersion = finalReleases[0].version;
      isUpdated =
        SemVer.valid(context.device.version) && SemVer.valid(latestVersion)
          ? SemVer.gte(context.device.version, latestVersion)
          : context.device.version === latestVersion;
      isBeta = context.device.version.includes("beta");
    } else {
      isUpdated = true;
      isBeta = false;
    }
  } catch (error) {
    log.warn("error when filtering data from GitHub", error);
    const rateLimitError = toGitHubRateLimitError(error);
    if (rateLimitError) {
      throw rateLimitError;
    }
    throw error instanceof Error ? error : new Error(String(error));
  }
  log.info("GitHub data acquired!", finalReleases);
  data.firmwareList = finalReleases;
  data.isUpdated = isUpdated;
  data.isBeta = isBeta;
  return data;
};

const obtainFWFiles = async (type: string, url: string) => {
  let response;
  let firmware: Array<string> | Uint8Array;
  log.info(`going to get ${type} FW from : ${url}`);
  try {
    if (type === "keyscanner.bin") {
      log.info("getting keyscanner.bin");
      response = await axios.request({
        method: "GET",
        url,
        responseType: "arraybuffer",
        responseEncoding: "binary",
      });
      firmware = new Uint8Array(response.data);
    }
    if (type === "Wired_neuron.uf2") {
      log.info("getting Wired_neuron.uf2");
      response = await axios.request({
        method: "GET",
        url,
        responseType: "arraybuffer",
        responseEncoding: "binary",
      });
      firmware = response.data as Array<string>;
    }
    if (type === "Wireless_neuron.hex") {
      log.info("getting Wireless_neuron.hex");
      response = await axios.request({
        method: "GET",
        url,
        responseType: "text",
        responseEncoding: "utf8",
      });
      response = response.data.replace(/(?:\r\n|\r|\n)/g, "");
      firmware = response.split(":") as Array<string>;
      firmware.splice(0, 1);
    }
    if (type === "Wireless_neuron.bin") {
      log.info("getting Wireless_neuron.bin");
      response = await axios.request({
        method: "GET",
        url,
        responseType: "arraybuffer",
        responseEncoding: "binary",
      });
      firmware = new Uint8Array(response.data);
    }
    if (type === "firmware.hex") {
      log.info("getting firmware.hex");
      response = await axios.request({
        method: "GET",
        url,
        responseType: "text",
        responseEncoding: "utf8",
      });
      response = response.data.replace(/(?:\r\n|\r|\n)/g, "");
      firmware = response.split(":") as Array<string>;
      firmware.splice(0, 1);
    }
  } catch (error) {
    log.warn("error when retrieving firmware data with Axios");
    log.error(error);
    throw new Error(error);
  }
  log.info("Got FW length: ", firmware.length);
  return firmware;
};

const obtainLocalFWFiles = (customFWPath: string) => {
  let result;
  if (customFWPath.includes(".hex")) {
    let fileData = fs.readFileSync(customFWPath, { encoding: "utf8" });
    fileData = fileData.replace(/(?:\r\n|\r|\n)/g, "");
    const lines = fileData.split(":");
    lines.splice(0, 1);
    result = lines;
  }
  if (customFWPath.includes(".bin")) {
    // Read binary file directly as Uint8Array
    const filedata = fs.readFileSync(customFWPath);
    result = new Uint8Array(filedata);
  }
  if (customFWPath.includes(".uf2")) {
    result = customFWPath;
  }
  return result;
};

export const downloadFirmware = async (
  typeSelected: string,
  info: { product: string; keyboardType: string },
  firmwareList: ReleaseType[],
  selectedFirmware: number,
  customFirmwareFolder: string,
) => {
  let filename: Array<string>;
  let filenameSides: Uint8Array;
  log.info("Data to download FW: ", typeSelected, info, firmwareList, selectedFirmware);
  try {
    const productName = info.product;
    const firmwareAssets = firmwareList[selectedFirmware]?.assets ?? [];

    if (productName === "Raise") {
      filename =
        typeSelected === "default"
          ? ((await obtainFWFiles(
              "firmware.hex",
              firmwareAssets.find((asset: { name: string }) => asset.name === "firmware.hex").url,
            )) as Array<string>)
          : (obtainLocalFWFiles(path.join(customFirmwareFolder, "firmware.hex")) as Array<string>);
    } else {
      if (info.keyboardType === "wireless" || productName === "Raise2") {
        // For Sonsei, use .bin file; for others use .hex
        const neuronFile = productName === "Sonsei" ? "Wireless_neuron.bin" : "Wireless_neuron.hex";
        filename =
          typeSelected === "default"
            ? ((await obtainFWFiles(
                neuronFile,
                firmwareAssets.find((asset: { name: string }) => asset.name === neuronFile).url,
              )) as Array<string>)
            : (obtainLocalFWFiles(path.join(customFirmwareFolder, neuronFile)) as Array<string>);
      } else {
        filename =
          typeSelected === "default"
            ? ((await obtainFWFiles(
                "Wired_neuron.uf2",
                firmwareAssets.find((asset: { name: string }) => asset.name === "Wired_neuron.uf2").url,
              )) as Array<string>)
            : [obtainLocalFWFiles(path.join(customFirmwareFolder, "Wired_neuron.uf2")) as string];
      }
      filenameSides =
        typeSelected === "default"
          ? ((await obtainFWFiles(
              "keyscanner.bin",
              firmwareAssets.find((asset: { name: string }) => asset.name === "keyscanner.bin").url,
            )) as Uint8Array)
          : new Uint8Array(obtainLocalFWFiles(path.join(customFirmwareFolder, "keyscanner.bin")) as any);
    }
  } catch (error) {
    log.warn("error when asking for FW files");
    log.error(error);
    throw new Error(error);
  }
  log.info(`obtained FW's lengths for Neuron: ${filename?.length} and Sides: ${filenameSides?.length}`);
  const result: { fw: Array<string>; fwSides: Uint8Array } = { fw: filename, fwSides: filenameSides };

  return result;
};
