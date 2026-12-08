import { describe, expect, it } from "vitest";
import {
  GitHubRateLimitError,
  extractRateLimitReset,
  formatRateLimitResetTime,
  getErrorMessage,
  isGitHubRateLimitError,
  isNetworkError,
  toGitHubRateLimitError,
} from "./githubError";

describe("githubError", () => {
  it("detects Octokit 403 primary rate limit errors and extracts reset time", () => {
    const resetSeconds = 1796756698;
    const octokitError = Object.assign(new Error("API rate limit exceeded for 192.112.170.64. (But here's the good news...)"), {
      status: 403,
      response: {
        headers: {
          "x-ratelimit-remaining": "0",
          "x-ratelimit-reset": String(resetSeconds),
        },
      },
    });

    expect(isGitHubRateLimitError(octokitError)).toBe(true);
    expect(extractRateLimitReset(octokitError)?.getTime()).toBe(resetSeconds * 1000);

    const converted = toGitHubRateLimitError(octokitError);
    expect(converted).toBeInstanceOf(GitHubRateLimitError);
    expect(converted?.status).toBe(403);
    expect(converted?.resetAt?.getTime()).toBe(resetSeconds * 1000);
  });

  it("detects 429 secondary rate limit errors with retry-after header", () => {
    const nowMs = 1_700_000_000_000;
    const secondaryError = Object.assign(new Error("You have exceeded a secondary rate limit"), {
      status: 429,
      response: {
        headers: {
          "Retry-After": "120",
        },
      },
    });

    expect(isGitHubRateLimitError(secondaryError)).toBe(true);
    expect(extractRateLimitReset(secondaryError, nowMs)?.getTime()).toBe(nowMs + 120_000);
  });

  it("unwraps XState ErrorActorEvent wrappers", () => {
    const resetAt = new Date(1796756698 * 1000);
    const rateLimitError = new GitHubRateLimitError("API rate limit exceeded", { status: 403, resetAt });
    const xstateEvent = {
      type: "xstate.error.actor.0.LoadGitHubData",
      error: rateLimitError,
    };

    expect(isGitHubRateLimitError(xstateEvent)).toBe(true);
    expect(extractRateLimitReset(xstateEvent)?.getTime()).toBe(resetAt.getTime());
    expect(getErrorMessage(xstateEvent)).toBe("API rate limit exceeded");
  });

  it("distinguishes network errors from rate-limit and generic errors", () => {
    const fetchErr = new TypeError("Failed to fetch");
    const genericErr = new Error("Something unexpected");
    const rateErr = new GitHubRateLimitError("API rate limit exceeded");

    expect(isNetworkError(fetchErr)).toBe(true);
    expect(isGitHubRateLimitError(fetchErr)).toBe(false);

    expect(isNetworkError(genericErr)).toBe(false);
    expect(isGitHubRateLimitError(genericErr)).toBe(false);
    expect(toGitHubRateLimitError(genericErr)).toBeUndefined();

    expect(isNetworkError(rateErr)).toBe(false);
  });

  it("formats future reset timestamps and ignores past timestamps", () => {
    const now = new Date(1_700_000_000_000);
    const inFiveMinutes = new Date(now.getTime() + 5 * 60_000);
    const inThirtySeconds = new Date(now.getTime() + 30_000);
    const inThePast = new Date(now.getTime() - 10_000);

    expect(formatRateLimitResetTime(inFiveMinutes, now)).toContain("in about 5 minutes");
    expect(formatRateLimitResetTime(inThirtySeconds, now)).toContain("in about 1 minute");
    expect(formatRateLimitResetTime(inThePast, now)).toBeUndefined();
    expect(formatRateLimitResetTime(undefined, now)).toBeUndefined();
  });
});
