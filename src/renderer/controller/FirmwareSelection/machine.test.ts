import fs from "fs";
import os from "os";
import path from "path";
import { createActor, waitFor } from "xstate";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import FirmwareSelection from "./machine";

const request = vi.hoisted(() => vi.fn());
vi.mock("@octokit/core", () => ({ Octokit: vi.fn(() => ({ request })) }));
vi.mock("electron-log/renderer", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const rateLimit = new Error("API rate limit exceeded");
const release = { name: "Defy v2.2.1", body_html: "", assets: [{ name: "keyscanner.bin", browser_download_url: "" }] };

let folder: string;

beforeEach(() => {
  request.mockReset();
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "bazecor-fw-"));
  fs.writeFileSync(path.join(folder, "Wired_neuron.uf2"), "uf2");
  fs.writeFileSync(path.join(folder, "keyscanner.bin"), Buffer.from([1, 2, 3]));
});

afterEach(() => fs.rmSync(folder, { recursive: true }));

const start = (noCacheCommand: (command: string) => Promise<string>) => {
  const device = { info: { product: "Defy", keyboardType: "wired" }, bootloader: false };
  const deviceState: any = { currentDevice: { device, noCacheCommand } };
  return createActor(FirmwareSelection, { input: { allowBeta: false, deviceState } }).start();
};
const answer = async (command: string) => (command === "version" ? "v2.2.0 abc def" : "chip");

test("a local firmware can be installed while GitHub refuses requests", async () => {
  request.mockRejectedValue(rateLimit);
  const actor = start(answer);
  const { context } = await waitFor(actor, s => s.matches("selectFirmware"));
  expect(context).toMatchObject({ firmwareList: [], firmwareListFailed: true, isUpdated: false, stateblock: 3 });

  actor.send({ type: "customFW-event", selected: folder });
  actor.send({ type: "next-event" });
  const done = await waitFor(actor, s => s.matches("success") || s.matches("failure"));
  expect(done.value).toBe("success");
  expect(done.context.firmwares.fw).toEqual([path.join(folder, "Wired_neuron.uf2")]);
  expect([...done.context.firmwares.fwSides]).toEqual([1, 2, 3]);
});

test("retrying loads the list once GitHub answers", async () => {
  request.mockRejectedValueOnce(rateLimit).mockResolvedValue({ data: [release] });
  const actor = start(answer);
  await waitFor(actor, s => s.matches("selectFirmware"));
  actor.send({ type: "retry-event" });
  const { context } = await waitFor(actor, s => s.matches("selectFirmware"));
  expect(context.firmwareListFailed).toBe(false);
  expect(context.firmwareList.map(({ version }) => version)).toEqual(["v2.2.1"]);
});

test("a keyboard that does not answer is still an error, and keeps its reason", async () => {
  const actor = start(async () => {
    throw new Error("port closed");
  });
  const { context } = await waitFor(actor, s => s.matches("failure"));
  expect((context.error.error as Error).message).toContain("port closed");
  expect(request).not.toHaveBeenCalled();
});
