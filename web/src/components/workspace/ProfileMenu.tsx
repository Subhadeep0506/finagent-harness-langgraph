import { Activity, Brain, Check, ExternalLink, Layers, Moon, Pencil, Plus, Settings2, Sun, Trash2, X } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { type NoteItem, useStore } from "@/lib/store";
import type { FilingType } from "@/lib/sim/types";
import { cn } from "@/lib/utils";

import { ConfirmDeleteDialog } from "./ConfirmDeleteDialog";
import { ContextFilePanel } from "./ContextFilePanel";

type Tab = "settings" | "memory" | "context";

const TAB_META: Record<Tab, { title: string; description: string }> = {
  settings: {
    title: "Settings",
    description: "Profile details, default filing scope, theme, and demo playback.",
  },
  memory: {
    title: "Memory",
    description: "Saved definitions and preferences applied to every research query.",
  },
  context: {
    title: "Context",
    description: "Reference files attached to this workspace. Reupload any file to update it.",
  },
};

export function ProfileMenu({ compact }: { compact?: boolean }) {
  const settings = useStore((s) => s.settings);
  const memory = useStore((s) => s.memory);
  const context = useStore((s) => s.context);
  const [open, setOpen] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<Tab>("settings");
  const initials = settings.name
    .split(" ")
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  const openTab = (tab: Tab) => {
    setOpen(false);
    setActiveTab(tab);
    setModalOpen(true);
  };

  const menuItem = (tab: Tab, icon: React.ReactNode, label: string, meta?: string) => (
    <Button
      variant="plain"
      size="plain"
      onClick={() => openTab(tab)}
      className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-accent"
    >
      {icon}
      <span className="flex-1 text-left">{label}</span>
      {meta && <span className="tnum font-mono text-[10.5px] text-muted-foreground">{meta}</span>}
    </Button>
  );

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="plain"
            size="plain"
            aria-label="Profile menu"
            className={cn(
              "flex w-full min-w-0 items-center gap-2 overflow-hidden rounded p-1.5 text-left hover:bg-accent",
              compact && "w-auto",
            )}
          >
            <div className="grid size-8 shrink-0 place-items-center rounded-full bg-secondary font-mono text-xs font-semibold">
              {initials}
            </div>
            {!compact && (
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium">{settings.name}</div>
                <div className="truncate text-[11px] text-muted-foreground">{settings.email}</div>
              </div>
            )}
          </Button>
        </PopoverTrigger>
        <PopoverContent side={compact ? "right" : "top"} align="start" className="w-60 p-1.5">
          {menuItem("settings", <Settings2 className="size-4" />, "Settings")}
          {menuItem("memory", <Brain className="size-4" />, "Memory", String(memory.length))}
          {menuItem("context", <Layers className="size-4" />, "Context", String(context.length))}
          <a
            href="/traces"
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => setOpen(false)}
            className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-accent"
          >
            <Activity className="size-4" />
            <span className="flex-1 text-left">Traceability</span>
            <ExternalLink className="size-3.5 text-muted-foreground" />
          </a>
        </PopoverContent>
      </Popover>
      <WorkspaceSettingsModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        tab={activeTab}
        onTabChange={setActiveTab}
      />
    </>
  );
}

function WorkspaceSettingsModal({
  open,
  onClose,
  tab,
  onTabChange,
}: {
  open: boolean;
  onClose: () => void;
  tab: Tab;
  onTabChange: (t: Tab) => void;
}) {
  const settings = useStore((s) => s.settings);
  const memoryCount = useStore((s) => s.memory.length);
  const contextCount = useStore((s) => s.context.length);
  const initials = settings.name
    .split(" ")
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  const meta = TAB_META[tab];

  const navItems: { id: Tab; label: string; icon: React.ReactNode; count?: number }[] = [
    { id: "settings", label: "Settings", icon: <Settings2 className="size-4" /> },
    { id: "memory", label: "Memory", icon: <Brain className="size-4" />, count: memoryCount },
    { id: "context", label: "Context", icon: <Layers className="size-4" />, count: contextCount },
  ];

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex h-[560px] max-h-[85vh] max-w-3xl flex-row gap-0 overflow-hidden p-0 sm:rounded-2xl">
        <nav
          aria-label="Workspace settings sections"
          className="m-2 mr-0 flex w-56 shrink-0 flex-col rounded-xl bg-rail p-4"
        >
          <div className="mb-5 px-2">
            <div className="mb-2.5 grid size-9 place-items-center rounded-full bg-secondary font-mono text-xs font-semibold">
              {initials}
            </div>
            <div className="truncate text-sm font-semibold text-foreground">{settings.name}</div>
            <div className="truncate text-xs text-muted-foreground">Workspace settings</div>
          </div>
          <div role="tablist" aria-orientation="vertical" className="space-y-1">
            {navItems.map((n) => {
              const active = tab === n.id;
              return (
                <button
                  key={n.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onTabChange(n.id)}
                  className={cn(
                    "flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm transition-colors",
                    active
                      ? "bg-accent font-medium text-foreground"
                      : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                  )}
                >
                  {n.icon}
                  <span className="flex-1">{n.label}</span>
                  {n.count !== undefined && (
                    <span className="tnum font-mono text-[11px] text-muted-foreground">
                      {n.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </nav>

        <div className="flex min-w-0 flex-1 flex-col bg-card">
          <div className="px-7 pt-6 pb-4 pr-12">
            <DialogTitle className="text-lg font-semibold tracking-tight">{meta.title}</DialogTitle>
            <DialogDescription className="mt-1 text-xs">{meta.description}</DialogDescription>
          </div>
          <div role="tabpanel" className="min-h-0 flex-1 overflow-y-auto px-7 pb-6">
            {tab === "settings" && <SettingsTab />}
            {tab === "memory" && <MemoryTab />}
            {tab === "context" && <ContextFilePanel />}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function SettingsTab() {
  const settings = useStore((s) => s.settings);
  const update = useStore((s) => s.updateSettings);
  const theme = useStore((s) => s.theme);
  const setTheme = useStore((s) => s.setTheme);

  return (
    <div className="divide-y divide-border">
      <div className="flex items-center justify-between gap-6 py-4 first:pt-1">
        <div className="min-w-0">
          <label htmlFor="s-name" className="text-sm font-medium text-foreground">
            Name
          </label>
          <p className="text-xs text-muted-foreground">
            Displayed in the workspace rail and session header
          </p>
        </div>
        <Input
          id="s-name"
          value={settings.name}
          onChange={(e) => update({ name: e.target.value })}
          className="h-8 w-52 shrink-0"
        />
      </div>
      <div className="flex items-center justify-between gap-6 py-4">
        <div className="min-w-0">
          <label htmlFor="s-email" className="text-sm font-medium text-foreground">
            Email
          </label>
          <p className="text-xs text-muted-foreground">
            Analyst account email shown on your profile
          </p>
        </div>
        <Input
          id="s-email"
          value={settings.email}
          onChange={(e) => update({ email: e.target.value })}
          className="h-8 w-52 shrink-0"
        />
      </div>
      <div className="flex items-center justify-between gap-6 py-4">
        <div className="min-w-0">
          <div className="text-sm font-medium text-foreground">Default filing type</div>
          <p className="text-xs text-muted-foreground">Applied when a prompt omits an SEC form</p>
        </div>
        <Select
          value={settings.defaultFiling}
          onValueChange={(v) => update({ defaultFiling: v as FilingType })}
        >
          <SelectTrigger className="h-8 w-32 shrink-0" aria-label="Default filing type">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(["10-K", "10-Q", "8-K"] as const).map((f) => (
              <SelectItem key={f} value={f}>
                {f}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex items-center justify-between gap-6 py-4">
        <div className="min-w-0">
          <div className="text-sm font-medium text-foreground">Theme</div>
          <p className="text-xs text-muted-foreground">
            Switch between light and dark workspace surfaces
          </p>
        </div>
        <div className="grid w-44 shrink-0 grid-cols-2 gap-1.5">
          {(["light", "dark"] as const).map((t) => (
            <Button
              key={t}
              variant={theme === t ? "default" : "outline"}
              size="sm"
              onClick={() => setTheme(t)}
              className="h-8 gap-1.5 capitalize"
            >
              {t === "light" ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
              {t}
            </Button>
          ))}
        </div>
      </div>
      <div className="flex items-center justify-between gap-6 py-4">
        <div className="min-w-0">
          <div className="text-sm font-medium text-foreground">Demo streaming speed</div>
          <p className="text-xs text-muted-foreground">
            Playback multiplier for simulated research runs
          </p>
        </div>
        <div className="flex w-44 shrink-0 items-center gap-3">
          <Slider
            min={0.5}
            max={3}
            step={0.5}
            value={[settings.speed]}
            onValueChange={(v) => update({ speed: v[0] ?? 1 })}
          />
          <span className="tnum w-9 text-right font-mono text-xs text-foreground">
            {settings.speed.toFixed(1)}×
          </span>
        </div>
      </div>
    </div>
  );
}

function MemoryTab() {
  const items = useStore((s) => s.memory);
  const setMemory = useStore((s) => s.setMemory);
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [deleting, setDeleting] = useState<NoteItem | null>(null);

  const commitEdit = () => {
    if (!editing || !editing.text.trim()) return;
    setMemory(items.map((x) => (x.id === editing.id ? { ...x, text: editing.text.trim() } : x)));
    setEditing(null);
  };

  const addItem = (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setMemory([...items, { id: Math.random().toString(36).slice(2), text }]);
    setDraft("");
  };

  return (
    <div className="space-y-4">
      <form className="flex gap-2" onSubmit={addItem}>
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="e.g. Define FCF as CFO − Capex"
          aria-label="New memory item"
        />
        <Button type="submit" className="shrink-0 gap-1">
          <Plus className="size-4" />
          Add
        </Button>
      </form>

      {items.length === 0 ? (
        <p className="rounded-xl border border-border bg-surface px-3.5 py-4 text-center text-xs text-muted-foreground">
          No saved memory rules yet.
        </p>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
          {items.map((it) => (
            <li key={it.id} className="flex items-center gap-2 px-3 py-2.5">
              {editing?.id === it.id ? (
                <>
                  <Input
                    autoFocus
                    value={editing.text}
                    onChange={(e) => setEditing({ id: it.id, text: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        commitEdit();
                      }
                      if (e.key === "Escape") setEditing(null);
                    }}
                    className="h-8"
                    aria-label="Update memory item"
                  />
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-7"
                    aria-label="Save"
                    onClick={commitEdit}
                    disabled={!editing.text.trim()}
                  >
                    <Check className="size-4" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-7"
                    aria-label="Cancel"
                    onClick={() => setEditing(null)}
                  >
                    <X className="size-4" />
                  </Button>
                </>
              ) : (
                <>
                  <span className="flex-1 text-sm text-foreground">{it.text}</span>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                    aria-label={`Edit ${it.text}`}
                    onClick={() => setEditing({ id: it.id, text: it.text })}
                  >
                    <Pencil className="size-3" />
                    Update
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-7 text-muted-foreground hover:text-negative"
                    aria-label={`Delete ${it.text}`}
                    onClick={() => setDeleting(it)}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      <ConfirmDeleteDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        subject="memory rule"
        itemName={deleting?.text ?? ""}
        onConfirm={() => {
          if (deleting) {
            setMemory(items.filter((x) => x.id !== deleting.id));
            if (editing?.id === deleting.id) setEditing(null);
          }
          setDeleting(null);
        }}
      />
    </div>
  );
}
