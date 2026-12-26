import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ThemeProvider } from "styled-components";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BatteryStatus from "./BatteryStatus";
import Dark from "../../theme/DarkTheme";

const mocks = vi.hoisted(() => ({
  noCacheCommand: vi.fn<(cmd: string) => Promise<string>>(),
  currentDevice: {
    isSending: false,
    device: {
      bootloader: false,
      info: { product: "Defy" },
    },
    noCacheCommand: (cmd: string) => mocks.noCacheCommand(cmd),
  },
}));

vi.mock("@Renderer/DeviceContext", () => ({
  useDevice: () => ({ state: { currentDevice: mocks.currentDevice } }),
}));
vi.mock("@Renderer/components/atoms/loader/LogoLoader", () => ({
  default: () => <div data-testid="logo-loader" />,
}));
vi.mock("@Renderer/utils/Store", () => ({
  default: { getStore: () => ({ get: (): unknown => undefined }) },
}));
vi.mock("@Renderer/i18n", () => ({
  i18n: {
    wireless: {
      batteryPreferences: {
        battery: "Battery",
      },
    },
  },
}));

function setDocumentHidden(hidden: boolean) {
  Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
}

function renderBatteryStatus(disable: boolean) {
  return render(
    <ThemeProvider theme={Dark}>
      <BatteryStatus disable={disable} />
    </ThemeProvider>,
  );
}

describe("BatteryStatus timers and hidden loader", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setDocumentHidden(false);
    mocks.currentDevice.isSending = false;
    mocks.currentDevice.device.bootloader = false;
    mocks.noCacheCommand.mockReset();
    mocks.noCacheCommand.mockImplementation(async (cmd: string) => {
      if (cmd.endsWith(".level")) return "85";
      if (cmd.endsWith(".status")) return "0";
      if (cmd.endsWith(".savingMode")) return "0";
      return "";
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    setDocumentHidden(false);
  });

  it("keeps 0 active timers and skips polling when disabled", async () => {
    renderBatteryStatus(true);

    expect(vi.getTimerCount()).toBe(0);
    expect(mocks.noCacheCommand).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });

    expect(vi.getTimerCount()).toBe(0);
    expect(mocks.noCacheCommand).not.toHaveBeenCalled();
  });

  it("runs only the 5s polling timer when idle (no permanent 1.1s interval)", async () => {
    renderBatteryStatus(false);

    await act(async () => {
      await Promise.resolve();
    });

    expect(mocks.noCacheCommand).toHaveBeenCalledTimes(5);
    expect(vi.getTimerCount()).toBe(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_999);
    });
    expect(mocks.noCacheCommand).toHaveBeenCalledTimes(5);
    expect(vi.getTimerCount()).toBe(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(mocks.noCacheCommand).toHaveBeenCalledTimes(10);
    expect(vi.getTimerCount()).toBe(1);
  });

  it("uses a one-shot 1100ms timeout for Force Read icon animation", async () => {
    const { container } = renderBatteryStatus(false);

    await act(async () => {
      await Promise.resolve();
    });

    const button = container.querySelector(".batteryUpdateStatus button");
    expect(button).not.toBeNull();
    const iconWrapper = button.querySelector("span");
    expect(iconWrapper).not.toBeNull();
    expect(iconWrapper.classList.contains("animate-spin")).toBe(false);

    await act(async () => {
      fireEvent.click(button);
      await Promise.resolve();
    });

    expect(mocks.noCacheCommand).toHaveBeenCalledWith("wireless.battery.forceRead");
    expect(iconWrapper.classList.contains("animate-spin")).toBe(true);
    expect(vi.getTimerCount()).toBe(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_099);
    });
    expect(iconWrapper.classList.contains("animate-spin")).toBe(true);
    expect(vi.getTimerCount()).toBe(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(iconWrapper.classList.contains("animate-spin")).toBe(false);
    expect(vi.getTimerCount()).toBe(1);
  });

  it("pauses polling when document.hidden becomes true and resumes on visible", async () => {
    renderBatteryStatus(false);

    await act(async () => {
      await Promise.resolve();
    });
    expect(mocks.noCacheCommand).toHaveBeenCalledTimes(5);
    expect(vi.getTimerCount()).toBe(1);

    act(() => {
      setDocumentHidden(true);
      document.dispatchEvent(new Event("visibilitychange"));
    });

    expect(vi.getTimerCount()).toBe(0);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(mocks.noCacheCommand).toHaveBeenCalledTimes(5);

    await act(async () => {
      setDocumentHidden(false);
      document.dispatchEvent(new Event("visibilitychange"));
      await Promise.resolve();
    });

    expect(mocks.noCacheCommand).toHaveBeenCalledTimes(10);
    expect(vi.getTimerCount()).toBe(1);
  });

  it("does not poll or start timers when mounted while document.hidden is true", async () => {
    setDocumentHidden(true);
    renderBatteryStatus(false);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });

    expect(vi.getTimerCount()).toBe(0);
    expect(mocks.noCacheCommand).not.toHaveBeenCalled();
  });

  it("mounts LogoLoader only while the dropdown wrapper is hovered", () => {
    const { container } = renderBatteryStatus(true);
    const wrapper = container.querySelector(".battery-indicator--wrapper");
    expect(wrapper).not.toBeNull();

    expect(screen.queryByTestId("logo-loader")).toBeNull();

    fireEvent.mouseEnter(wrapper);
    expect(screen.getByTestId("logo-loader")).not.toBeNull();

    fireEvent.mouseLeave(wrapper);
    expect(screen.queryByTestId("logo-loader")).toBeNull();
  });
});
