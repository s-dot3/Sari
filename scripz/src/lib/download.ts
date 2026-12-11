export type DownloadQuality = "best" | "1080" | "720" | "480";

export type DownloadJob = {
  id: string;
  state: "queued" | "working" | "ready" | "error" | "cancelled";
  progress: number | null;
  detail: string;
  filename?: string;
};

export const LOCAL_SCRIPZ_ORIGIN = "http://127.0.0.1:47831";
export const DOWNLOAD_QUALITIES: DownloadQuality[] = ["best", "1080", "720", "480"];

export function parseDownloadHash(hash: string): { url: string; quality: DownloadQuality } {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const quality = params.get("quality");
  return {
    url: params.get("download") || "",
    quality: DOWNLOAD_QUALITIES.includes(quality as DownloadQuality) ? (quality as DownloadQuality) : "best",
  };
}

export function isLocalScripzHost(location: Location = window.location): boolean {
  return (
    (location.hostname === "127.0.0.1" && location.port === "47831") ||
    (location.hostname === "localhost" && location.port === "47831")
  );
}

export function downloadServiceUrl(url: string, quality: DownloadQuality): string {
  const params = new URLSearchParams({ download: url, quality });
  return `${LOCAL_SCRIPZ_ORIGIN}/Sari/#${params.toString()}`;
}

async function responseError(response: Response): Promise<Error> {
  const body = (await response.json().catch(() => null)) as { error?: string } | null;
  return new Error(body?.error || `Download service returned ${response.status}`);
}

export async function createDownloadJob(
  url: string,
  quality: DownloadQuality,
  signal?: AbortSignal,
): Promise<DownloadJob> {
  const response = await fetch("/api/jobs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url, quality }),
    signal,
  });
  if (!response.ok) throw await responseError(response);
  return response.json();
}

export async function getDownloadJob(id: string, signal?: AbortSignal): Promise<DownloadJob> {
  const response = await fetch(`/api/jobs/${encodeURIComponent(id)}`, { signal });
  if (!response.ok) throw await responseError(response);
  return response.json();
}

export async function cancelDownloadJob(id: string): Promise<void> {
  const response = await fetch(`/api/jobs/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (!response.ok) throw await responseError(response);
}

export function downloadJobFileUrl(id: string): string {
  return `/api/jobs/${encodeURIComponent(id)}/file`;
}

const PAGES = "https://s-dot3.github.io";
export const SETUP_URL =
  "https://github.com/s-dot3/Sari/tree/claude/scripz-domain-migration-nkjgg5/scripz#downloads-on-macos";

// Hand off an explicit button click without exposing the local API to cross-origin requests.
// A bare #download fragment can only prefill the form. Both windows check the other's origin.
export function openMacDownload(url: string, quality: DownloadQuality, failed: (message: string) => void) {
  const child = window.open(downloadServiceUrl(url, quality), "_blank");
  if (!child) {
    failed("Allow Scripz to open the download tab, then try again.");
    return;
  }
  const timeout = window.setTimeout(() => {
    window.removeEventListener("message", onReady);
    failed("Couldn’t reach Scripz for Mac. Open the Mac app or follow the setup instructions.");
  }, 9000);
  function onReady(e: MessageEvent) {
    if (e.source !== child || e.origin !== LOCAL_SCRIPZ_ORIGIN || e.data !== "scripz:ready") return;
    window.clearTimeout(timeout);
    window.removeEventListener("message", onReady);
    child?.postMessage({ type: "scripz:download", url, quality }, LOCAL_SCRIPZ_ORIGIN);
  }
  window.addEventListener("message", onReady);
}

export function acceptMacDownload(
  initial: { url: string; quality: DownloadQuality },
  start: (url: string, quality: DownloadQuality) => void,
) {
  if (!isLocalScripzHost() || !initial.url) return;
  history.replaceState(history.state, "", location.pathname + location.search);
  const parent = window.opener;
  if (!parent) return;
  function onRequest(e: MessageEvent) {
    if (
      e.source !== parent ||
      e.origin !== PAGES ||
      e.data?.type !== "scripz:download" ||
      e.data.url !== initial.url ||
      e.data.quality !== initial.quality
    )
      return;
    window.removeEventListener("message", onRequest);
    window.opener = null;
    start(initial.url, initial.quality);
  }
  window.addEventListener("message", onRequest);
  parent.postMessage("scripz:ready", PAGES);
  const timeout = window.setTimeout(() => window.removeEventListener("message", onRequest), 10000);
  return () => {
    window.clearTimeout(timeout);
    window.removeEventListener("message", onRequest);
  };
}
