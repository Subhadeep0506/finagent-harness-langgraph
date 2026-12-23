import { File, FileSpreadsheet, FileText, RefreshCw, Trash2, UploadCloud } from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { type ContextFile, useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

import { ConfirmDeleteDialog } from "./ConfirmDeleteDialog";

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10_240 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fileExt(name: string) {
  const idx = name.lastIndexOf(".");
  return idx > 0
    ? name
        .slice(idx + 1)
        .toUpperCase()
        .slice(0, 5)
    : "FILE";
}

function formatUpdated(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Updated";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function FileKindIcon({ name }: { name: string }) {
  const ext = fileExt(name);
  if (ext === "CSV" || ext === "XLS" || ext === "XLSX")
    return <FileSpreadsheet className="size-4 shrink-0 text-hit" />;
  if (ext === "PDF" || ext === "DOC" || ext === "DOCX" || ext === "TXT" || ext === "MD") {
    return <FileText className="size-4 shrink-0 text-brand" />;
  }
  return <File className="size-4 shrink-0 text-muted-foreground" />;
}

function toMeta(f: File): Omit<ContextFile, "id" | "updatedAt"> {
  return { name: f.name, size: f.size, type: f.type || "application/octet-stream" };
}

export function ContextFilePanel() {
  const files = useStore((s) => s.context);
  const addFiles = useStore((s) => s.addContextFiles);
  const replaceFile = useStore((s) => s.replaceContextFile);
  const removeFile = useStore((s) => s.removeContextFile);

  const uploadRef = useRef<HTMLInputElement>(null);
  const replaceRef = useRef<HTMLInputElement>(null);
  const [replacingId, setReplacingId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<ContextFile | null>(null);
  const [dragging, setDragging] = useState(false);

  const ingest = (list: FileList | null) => {
    if (!list || list.length === 0) return;
    addFiles(Array.from(list).map(toMeta));
  };

  const handleReplace = (list: FileList | null) => {
    const next = list?.[0];
    if (next && replacingId) replaceFile(replacingId, toMeta(next));
    setReplacingId(null);
  };

  return (
    <div className="space-y-4">
      <input
        ref={uploadRef}
        type="file"
        multiple
        className="sr-only"
        aria-label="Upload context files"
        onChange={(e) => {
          ingest(e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={replaceRef}
        type="file"
        className="sr-only"
        aria-label="Reupload context file"
        onChange={(e) => {
          handleReplace(e.target.files);
          e.target.value = "";
        }}
      />

      <div
        role="button"
        tabIndex={0}
        onClick={() => uploadRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            uploadRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          ingest(e.dataTransfer.files);
        }}
        className={cn(
          "flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed px-4 py-6 text-center transition-colors",
          dragging
            ? "border-brand bg-accent/70"
            : "border-border bg-surface hover:border-brand/60 hover:bg-accent/40",
        )}
      >
        <div className="mb-2.5 grid size-10 place-items-center rounded-full border border-border bg-card">
          <UploadCloud className="size-5 text-brand" />
        </div>
        <div className="text-sm font-medium text-foreground">
          Drop files here or click to upload
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          PDF, CSV, XLSX, DOCX, TXT, or Markdown filings and notes
        </p>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-muted-foreground">Uploaded context files</span>
          <span className="tnum font-mono text-[11px] text-muted-foreground">{files.length}</span>
        </div>
        {files.length === 0 ? (
          <p className="rounded-lg border border-border bg-surface px-3.5 py-4 text-center text-xs text-muted-foreground">
            No context files uploaded yet.
          </p>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface">
            {files.map((file) => (
              <li key={file.id} className="flex items-center gap-3 px-3 py-2.5">
                <FileKindIcon name={file.name} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium text-foreground">
                      {file.name}
                    </span>
                    <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                      {fileExt(file.name)}
                    </span>
                  </div>
                  <div className="tnum mt-0.5 font-mono text-[11px] text-muted-foreground">
                    {formatBytes(file.size)} · Updated {formatUpdated(file.updatedAt)}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground"
                    aria-label={`Reupload ${file.name}`}
                    onClick={() => {
                      setReplacingId(file.id);
                      replaceRef.current?.click();
                    }}
                  >
                    <RefreshCw className="size-3.5" />
                    Reupload
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-7 text-muted-foreground hover:text-negative"
                    aria-label={`Delete ${file.name}`}
                    onClick={() => setDeleting(file)}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <ConfirmDeleteDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        subject="context file"
        itemName={deleting?.name ?? ""}
        onConfirm={() => {
          if (deleting) removeFile(deleting.id);
          setDeleting(null);
        }}
      />
    </div>
  );
}
