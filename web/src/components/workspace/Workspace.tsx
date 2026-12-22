import { useEffect } from "react";

import { TooltipProvider } from "@/components/ui/tooltip";
import { useStore } from "@/lib/store";

import { CenterCanvas } from "./CenterCanvas";
import { EvidenceDrawer } from "./EvidenceDrawer";
import { HitlModal } from "./HitlModal";
import { LeftRail } from "./LeftRail";

export function Workspace() {
  const theme = useStore((s) => s.theme);
  const bootstrapBackend = useStore((s) => s.bootstrapBackend);

  useEffect(() => {
    void useStore.persist.rehydrate();
    void bootstrapBackend();
  }, [bootstrapBackend]);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
  }, [theme]);

  return (
    <TooltipProvider delayDuration={200}>
      <div className="h-dvh overflow-x-auto overflow-y-hidden bg-rail p-2 text-foreground">
        <div className="flex h-full min-w-[1200px] gap-2 overflow-hidden">
          <LeftRail />
          <CenterCanvas />
          <EvidenceDrawer />
          <HitlModal />
        </div>
      </div>
    </TooltipProvider>
  );
}
