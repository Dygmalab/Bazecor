import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { ThemeProvider } from "styled-components";
import { describe, expect, it, vi } from "vitest";
import { i18n } from "@Renderer/i18n";
import { GitHubRateLimitError } from "@Renderer/utils/githubError";
import Dark from "../../theme/DarkTheme";
import FirmwareErrorPanel from "./FirmwareErrorPanel";

vi.mock("electron-log/renderer", () => ({
  default: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

const renderPanel = (props: React.ComponentProps<typeof FirmwareErrorPanel>) =>
  render(
    <ThemeProvider theme={Dark}>
      {/* eslint-disable-next-line react/jsx-props-no-spreading */}
      <FirmwareErrorPanel {...props} />
    </ThemeProvider>,
  );

describe("FirmwareErrorPanel", () => {
  it("shows a dedicated rate-limit message with reset time and triggers retryBlock once", () => {
    const retryBlock = vi.fn();
    const resetAt = new Date(Date.now() + 10 * 60_000);
    const errorEvent = {
      type: "xstate.error.actor.0.LoadGitHubData",
      error: new GitHubRateLimitError("API rate limit exceeded for 192.112.170.64", { status: 403, resetAt }),
    };

    renderPanel({
      retryBlock,
      error: errorEvent,
      device: { info: { product: "Raise2", keyboardType: "ANSI" } },
    });

    expect(screen.getByText(i18n.firmwareUpdate.texts.rateLimitTitle)).toBeTruthy();
    expect(screen.getByText(i18n.firmwareUpdate.texts.rateLimitDescription)).toBeTruthy();
    expect(screen.getByText(i18n.firmwareUpdate.texts.rateLimitSuggestion)).toBeTruthy();
    expect(screen.getByText(new RegExp(i18n.firmwareUpdate.texts.rateLimitResetPrefix))).toBeTruthy();
    expect(screen.getByAltText("Dygma-Chip")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: i18n.general.retry }));
    expect(retryBlock).toHaveBeenCalledTimes(1);
  });

  it("shows the offline/network error message when fetch fails", () => {
    renderPanel({
      retryBlock: vi.fn(),
      error: { type: "xstate.error.actor.0.LoadGitHubData", error: new TypeError("Failed to fetch") },
    });

    expect(screen.getByText(i18n.firmwareUpdate.texts.errorTitle)).toBeTruthy();
    expect(screen.getByText(i18n.firmwareUpdate.texts.noInternetConnection)).toBeTruthy();
  });

  it("shows the underlying error message for generic errors instead of a blank card", () => {
    renderPanel({
      retryBlock: vi.fn(),
      error: { type: "xstate.error.actor.0.LoadDeviceData", error: new Error("Device failed to respond") },
    });

    expect(screen.getByText(i18n.firmwareUpdate.texts.genericErrorTitle)).toBeTruthy();
    expect(screen.getByText("Device failed to respond")).toBeTruthy();
  });

  it("falls back to a support message when no error object is provided", () => {
    renderPanel({
      retryBlock: vi.fn(),
      error: undefined,
    });

    expect(screen.getByText(i18n.firmwareUpdate.texts.genericErrorTitle)).toBeTruthy();
    expect(screen.getByText(i18n.firmwareUpdate.texts.genericErrorFallback)).toBeTruthy();
  });
});
