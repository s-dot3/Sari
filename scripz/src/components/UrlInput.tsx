import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ClipboardPaste, Sparkles, Loader2, FileVideo, Download } from "lucide-react";
import type { DownloadQuality } from "@/lib/download";

interface UrlInputProps {
  onSubmit: (url: string) => void;
  onDownload?: (url: string, quality: DownloadQuality) => void;
  initialUrl?: string;
  quality?: DownloadQuality;
  onUrlChange?: (url: string) => void;
  onQualityChange?: (quality: DownloadQuality) => void;
  onFile?: (file: File) => void;
  isLoading: boolean;
}

const ACCEPT = "video/*,audio/*,.mp4,.mov,.m4v,.m4a,.mp3,.wav,.webm,.ogg,.aac,.flac";

export function UrlInput({
  onSubmit,
  onDownload,
  onFile,
  isLoading,
  initialUrl = "",
  quality = "best",
  onUrlChange,
  onQualityChange,
}: UrlInputProps) {
  const [url, setUrl] = useState(initialUrl);
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const pickFile = (file: File | undefined | null) => {
    if (!file || !onFile) return;
    if (
      !/^(video|audio)\//.test(file.type) &&
      !/\.(mp4|mov|m4v|m4a|mp3|wav|webm|ogg|aac|flac)$/i.test(file.name)
    ) {
      setError("Drop a video or audio file (mp4, mov, m4a, mp3, wav, webm…)");
      return;
    }
    setError("");
    onFile(file);
  };

  const validateUrl = (input: string): boolean => {
    try {
      return /^https?:$/.test(new URL(input).protocol);
    } catch {
      return false;
    }
  };

  const pasteFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text) return;

      setUrl(text);
      onUrlChange?.(text);
      if (error) setError("");

      if (!validateUrl(text)) setError("Paste a public video link starting with https:// or http://");
    } catch {
      setError("Could not access clipboard. Try pasting directly into the field.");
    }
  };

  const handlePasteClick = () => {
    inputRef.current?.focus();
    pasteFromClipboard();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    if (!url.trim()) {
      setError("Paste a video URL first");
      return;
    }

    if (!validateUrl(url)) {
      setError("Paste a public video link starting with https:// or http://");
      return;
    }

    setError("");
    onSubmit(url);
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="mx-auto w-full max-w-4xl"
      onDragOver={(e) => {
        if (!onFile) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        if (!onFile) return;
        e.preventDefault();
        setDragging(false);
        pickFile(e.dataTransfer.files?.[0]);
      }}
    >
      <div
        className={`relative overflow-hidden rounded-[1.75rem] border bg-card/80 p-3 shadow-2xl backdrop-blur-xl transition-colors ${
          dragging ? "border-primary/60" : "border-white/10"
        }`}
      >
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,rgba(34,211,238,0.15),transparent_40%)] pointer-events-none" />

        <div className="relative z-10 flex flex-col gap-3 rounded-[1.25rem] bg-background/70 p-3 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Paste from clipboard"
              onClick={handlePasteClick}
              className="absolute left-1 top-1/2 z-10 h-12 w-12 -translate-y-1/2 rounded-xl text-muted-foreground hover:bg-secondary hover:text-foreground"
            >
              <ClipboardPaste className="h-5 w-5" />
            </Button>
            <Input
              ref={inputRef}
              type="url"
              placeholder="Paste a YouTube or public video link"
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                onUrlChange?.(e.target.value);
                if (error) setError("");
              }}
              className="h-14 rounded-2xl border-white/10 bg-secondary/80 pl-14 text-base text-foreground placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-primary"
              disabled={isLoading}
            />
          </div>

          <Button
            type="submit"
            variant="secondary"
            size="lg"
            disabled={isLoading}
            className="h-14 rounded-2xl px-6 text-base sm:w-auto w-full"
          >
            {isLoading ? (
              <>
                <Loader2 className="animate-spin" />
                Processing...
              </>
            ) : (
              <>
                <Sparkles />
                Transcribe
              </>
            )}
          </Button>
        </div>

        {onDownload && (
          <div className="relative z-10 mt-3 flex flex-col gap-3 rounded-2xl border border-white/10 bg-background/60 p-3 sm:flex-row sm:items-center">
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              Quality
              <select
                aria-label="Download quality"
                value={quality}
                onChange={(e) => onQualityChange?.(e.target.value as DownloadQuality)}
                className="rounded-lg border border-white/10 bg-secondary px-2 py-2 text-foreground"
              >
                <option value="best">Best</option>
                <option value="1080">Up to 1080p</option>
                <option value="720">Up to 720p</option>
                <option value="480">Up to 480p</option>
              </select>
            </label>
            <Button
              type="button"
              variant="gradient"
              disabled={isLoading}
              className="h-12 flex-1 rounded-xl text-base"
              onClick={() => {
                if (!url.trim() || !validateUrl(url)) {
                  setError("Paste a public video link starting with https:// or http://");
                  return;
                }
                setError("");
                onDownload(url.trim(), quality);
              }}
            >
              <Download className="h-4 w-4" />
              Download video
            </Button>
          </div>
        )}

        <div className="relative z-10 mt-3 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 px-2 text-sm text-muted-foreground">
          <span>Transcribe or download</span>
          <span className="hidden sm:inline">•</span>
          <span>Instagram, YouTube, X, Facebook</span>
          <span className="hidden sm:inline">•</span>
          <span>Direct links, embedded players and more</span>
        </div>

        {onFile && (
          <div className="relative z-10 mt-2 flex items-center justify-center gap-2 text-sm text-muted-foreground">
            <span>{dragging ? "Drop it!" : "or drop a video / audio file here"}</span>
            <input
              ref={fileRef}
              type="file"
              accept={ACCEPT}
              className="hidden"
              onChange={(e) => {
                pickFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isLoading}
              onClick={() => fileRef.current?.click()}
              className="h-8 gap-1.5 rounded-lg px-2 text-primary hover:text-primary"
            >
              <FileVideo className="h-4 w-4" />
              Choose file
            </Button>
          </div>
        )}
      </div>

      {error && <p className="mt-3 text-center text-sm text-destructive animate-fade-in">{error}</p>}
    </form>
  );
}
