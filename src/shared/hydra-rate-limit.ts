/** What Hydra's API answers when a client sends too many requests. */
export const HYDRA_RATE_LIMITED_MESSAGE = "request/rate-limited";

/**
 * True for Hydra's rate-limit reply: an HTTP 429, its `request/rate-limited`
 * body, or the message the IPC bridge passes on to the renderer
 * ("Error invoking remote method 'hydraApiCall': Error: request/rate-limited").
 */
export const isHydraRateLimitError = (error: unknown): boolean => {
  if (!error || typeof error !== "object") return false;
  const { message, response } = error as {
    message?: unknown;
    response?: { status?: unknown; data?: { message?: unknown } | null };
  };
  if (response?.status === 429) return true;
  if (response?.data?.message === HYDRA_RATE_LIMITED_MESSAGE) return true;
  return (
    typeof message === "string" &&
    (message.includes(HYDRA_RATE_LIMITED_MESSAGE) ||
      /status code 429\b/.test(message))
  );
};
