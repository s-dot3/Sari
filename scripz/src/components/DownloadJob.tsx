import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { AlertTriangle, Download, Loader2, X } from "lucide-react";
import {
  cancelDownloadJob,
  createDownloadJob,
  downloadJobFileUrl,
  getDownloadJob,
  type DownloadJob,
  type DownloadQuality,
} from "@/lib/download";

function save(ready: DownloadJob) {
  const anchor = document.createElement("a");
  anchor.href = downloadJobFileUrl(ready.id);
  anchor.download = ready.filename || "scripz-video";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

export function useDownloadJob() {
  const [job, setJob] = useState<DownloadJob | null>(null);
  const [error, setError] = useState<string | null>(null);
  const request = useRef<{ url: string; quality: DownloadQuality } | null>(null);
  const active = useRef<{ id?: string; timer?: number; controller: AbortController } | null>(null);

  const stop = useCallback(() => {
    const task = active.current;
    active.current = null;
    if (!task) return;
    task.controller.abort();
    window.clearTimeout(task.timer);
    if (task.id) void cancelDownloadJob(task.id).catch(() => {});
  }, []);

  const start = useCallback(
    async (url: string, quality: DownloadQuality) => {
      if (active.current && request.current?.url === url && request.current.quality === quality) return;
      stop();
      request.current = { url, quality };
      const task: NonNullable<typeof active.current> = { controller: new AbortController() };
      active.current = task;
      setJob({ id: "", state: "queued", progress: null, detail: "Starting download…" });
      setError(null);
      const poll = async () => {
        try {
          const result = task.id
            ? await getDownloadJob(task.id, task.controller.signal)
            : await createDownloadJob(url, quality);
          if (task !== active.current) {
            if (!task.id) void cancelDownloadJob(result.id).catch(() => {});
            return;
          }
          task.id = result.id;
          setJob(result);
          if (result.state === "queued" || result.state === "working") {
            task.timer = window.setTimeout(poll, 1000);
          } else {
            active.current = null;
            if (result.state === "ready") save(result);
          }
        } catch (e: unknown) {
          if (task !== active.current) return;
          stop();
          setJob(null);
          setError(e instanceof Error ? e.message : "Could not reach Scripz for Mac.");
        }
      };
      await poll();
    },
    [stop],
  );

  const cancel = useCallback(() => {
    stop();
    setJob((value) => (value ? { ...value, state: "cancelled", detail: "Download cancelled" } : null));
  }, [stop]);
  const retry = useCallback(() => {
    if (request.current) void start(request.current.url, request.current.quality);
  }, [start]);
  const clear = useCallback(() => {
    stop();
    setJob(null);
    setError(null);
    request.current = null;
  }, [stop]);
  useEffect(() => stop, [stop]);
  return { job, error, start, cancel, retry, clear };
}

export function DownloadJobPanel({
  job,
  error,
  onCancel,
  onRetry,
}: {
  job: DownloadJob | null;
  error?: string | null;
  onCancel: () => void;
  onRetry: () => void;
}) {
  if (error || job?.state === "error")
    return (
      <div className="mt-4 flex items-start gap-3 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
        <span className="flex-1">{error || job?.detail || "Download failed."}</span>
        <Button variant="ghost" size="sm" onClick={onRetry}>
          Retry
        </Button>
      </div>
    );
  if (!job)
    return (
      <div className="mt-4 flex items-center gap-2 rounded-xl border border-primary/20 bg-primary/10 p-3 text-sm">
        <Loader2 className="h-4 w-4 animate-spin text-primary" />
        Starting download…
      </div>
    );
  if (job.state === "cancelled") return <p className="mt-3 text-sm text-muted-foreground">Download cancelled.</p>;
  if (job.state === "ready")
    return (
      <div role="status" className="mt-4 rounded-xl border border-primary/20 bg-primary/10 p-4 text-sm">
        <div className="font-medium text-foreground">Download ready</div>
        <div className="mt-1 break-all text-muted-foreground">{job.filename || "Your video file"}</div>
        <a
          className="mt-3 inline-flex items-center gap-2 text-primary hover:underline"
          href={downloadJobFileUrl(job.id)}
          download={job.filename}
        >
          <Download className="h-4 w-4" />
          Save again
        </a>
        <span className="ml-3 text-xs text-muted-foreground">Available for 30 minutes</span>
      </div>
    );
  const percent = job.progress == null ? null : Math.max(0, Math.min(100, job.progress));
  return (
    <div className="mt-4 rounded-xl border border-white/10 bg-background/50 p-4">
      <div className="flex items-center gap-2 text-sm">
        <Loader2 className="h-4 w-4 animate-spin text-primary" />
        <span className="flex-1">{job.detail || "Preparing your video…"}</span>
        <span className="text-muted-foreground">{percent == null ? "" : `${Math.round(percent)}%`}</span>
        <Button variant="ghost" size="icon" aria-label="Cancel download" onClick={onCancel}>
          <X className="h-4 w-4" />
        </Button>
      </div>
      {percent != null && (
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-secondary">
          <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${percent}%` }} />
        </div>
      )}
    </div>
  );
}
