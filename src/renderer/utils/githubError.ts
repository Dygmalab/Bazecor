/* Bazecor
 * Copyright (C) 2026  Dygmalab, Inc.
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

interface OctokitLikeError {
  status?: number;
  message?: string;
  response?: {
    headers?: Record<string, string | number | undefined>;
  };
}

export class GitHubRateLimitError extends Error {
  readonly status?: number;

  readonly resetAt?: Date;

  readonly isRateLimit = true;

  constructor(message: string, options?: { status?: number; resetAt?: Date }) {
    super(message);
    this.name = "GitHubRateLimitError";
    this.status = options?.status;
    this.resetAt = options?.resetAt;
  }
}

const getHeader = (headers: Record<string, string | number | undefined> | undefined, name: string): string | undefined => {
  if (!headers) return undefined;
  const target = name.toLowerCase();
  const matchedKey = Object.keys(headers).find(key => key.toLowerCase() === target);
  if (!matchedKey) return undefined;
  const value = headers[matchedKey];
  return value !== undefined ? String(value) : undefined;
};

/**
 * Unwraps XState ErrorActorEvent wrappers (`{ error }`) or nested `{ event: { error } }`
 * objects to reach the underlying thrown error.
 */
export const unwrapError = (error: unknown): unknown => {
  let current: unknown = error;
  for (let depth = 0; depth < 4; depth += 1) {
    if (!current || typeof current !== "object") break;
    if (current instanceof Error) break;

    const record = current as Record<string, unknown>;
    if ("error" in record && record.error !== undefined) {
      current = record.error;
    } else if ("event" in record && record.event && typeof record.event === "object") {
      current = record.event;
    } else {
      break;
    }
  }
  return current;
};

export const getErrorMessage = (error: unknown): string | undefined => {
  const unwrapped = unwrapError(error);
  if (typeof unwrapped === "string") {
    return unwrapped.trim() || undefined;
  }
  if (unwrapped && typeof unwrapped === "object" && "message" in unwrapped) {
    const { message } = unwrapped as { message?: unknown };
    if (typeof message === "string" && message.trim().length > 0) {
      return message;
    }
  }
  return undefined;
};

export const extractRateLimitReset = (error: unknown, nowMs = Date.now()): Date | undefined => {
  const unwrapped = unwrapError(error);
  if (unwrapped instanceof GitHubRateLimitError) {
    return unwrapped.resetAt;
  }
  if (!unwrapped || typeof unwrapped !== "object") {
    return undefined;
  }

  const candidate = unwrapped as OctokitLikeError & { resetAt?: unknown };
  if (candidate.resetAt instanceof Date && !Number.isNaN(candidate.resetAt.getTime())) {
    return candidate.resetAt;
  }

  const headers = candidate.response?.headers;
  const resetHeader = getHeader(headers, "x-ratelimit-reset");
  if (resetHeader) {
    const resetSeconds = Number(resetHeader);
    if (Number.isFinite(resetSeconds) && resetSeconds > 0) {
      return new Date(resetSeconds * 1000);
    }
  }

  const retryAfterHeader = getHeader(headers, "retry-after");
  if (retryAfterHeader) {
    const retrySeconds = Number(retryAfterHeader);
    if (Number.isFinite(retrySeconds) && retrySeconds > 0) {
      return new Date(nowMs + retrySeconds * 1000);
    }
  }

  return undefined;
};

export const isGitHubRateLimitError = (error: unknown): boolean => {
  const unwrapped = unwrapError(error);
  if (unwrapped instanceof GitHubRateLimitError) {
    return true;
  }
  if (unwrapped && typeof unwrapped === "object") {
    const candidate = unwrapped as OctokitLikeError & { isRateLimit?: boolean };
    if (candidate.isRateLimit === true) {
      return true;
    }

    const { status } = candidate;
    const remaining = getHeader(candidate.response?.headers, "x-ratelimit-remaining");
    if ((status === 403 || status === 429) && remaining === "0") {
      return true;
    }

    const message = getErrorMessage(unwrapped);
    if (message && (status === 403 || status === 429) && /rate limit/i.test(message)) {
      return true;
    }
  }

  const message = getErrorMessage(unwrapped);
  return Boolean(message && /(api rate limit exceeded|secondary rate limit)/i.test(message));
};

export const toGitHubRateLimitError = (error: unknown, nowMs = Date.now()): GitHubRateLimitError | undefined => {
  const unwrapped = unwrapError(error);
  if (unwrapped instanceof GitHubRateLimitError) {
    return unwrapped;
  }
  if (!isGitHubRateLimitError(unwrapped)) {
    return undefined;
  }

  const candidate = unwrapped as OctokitLikeError;
  const message = getErrorMessage(unwrapped) || "GitHub API rate limit exceeded.";
  return new GitHubRateLimitError(message, {
    status: typeof candidate?.status === "number" ? candidate.status : 403,
    resetAt: extractRateLimitReset(unwrapped, nowMs),
  });
};

export const isNetworkError = (error: unknown): boolean => {
  const message = getErrorMessage(error);
  if (!message) return false;
  return /(failed to fetch|network error|err_network|enotfound|econnrefused|etimedout)/i.test(message);
};

export const formatRateLimitResetTime = (resetAt?: Date, now = new Date()): string | undefined => {
  if (!resetAt || Number.isNaN(resetAt.getTime())) {
    return undefined;
  }
  const diffMs = resetAt.getTime() - now.getTime();
  if (diffMs <= 0) {
    return undefined;
  }

  const formattedClock = resetAt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const minutes = Math.ceil(diffMs / 60000);
  const relative = minutes <= 1 ? "in about 1 minute" : `in about ${minutes} minutes`;
  return `${formattedClock} (${relative})`;
};
