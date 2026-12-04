import { UserRound } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useStore } from "@/lib/store";

export function HitlModal() {
  const pending = useStore((s) => s.pendingHitl);
  const [text, setText] = useState("");
  if (!pending) return null;
  const answer = (a: string) => { setText(""); pending.resolve(a); };
  return (
    <Dialog open onOpenChange={() => {}}>
      <DialogContent className="max-w-md [&>button]:hidden" onEscapeKeyDown={(e) => e.preventDefault()} onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <div className="mb-1 flex items-center gap-2 font-mono text-[10.5px] uppercase tracking-wider text-warn"><UserRound className="size-3.5" />Agent needs your input</div>
          <DialogTitle>{pending.request.title}</DialogTitle>
          <DialogDescription>{pending.request.question}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          {pending.request.options.map((o) => (
            <Button key={o} variant="outline" className="justify-start font-mono text-xs" onClick={() => answer(o)}>{o}</Button>
          ))}
        </div>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) answer(text.trim()); }}>
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Or type your answer…" aria-label="Your answer" />
          <Button type="submit" disabled={!text.trim()}>Reply</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
