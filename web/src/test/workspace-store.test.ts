import { describe, expect, it } from "vitest";

import { useStore } from "@/lib/store";

describe("context file uploads and memory updates", () => {
  it("adds, reuploads in place, and deletes context files", () => {
    const initialCount = useStore.getState().context.length;
    useStore
      .getState()
      .addContextFiles([{ name: "q3-notes.pdf", size: 2048, type: "application/pdf" }]);
    const added = useStore.getState().context.at(-1);
    expect(added?.name).toBe("q3-notes.pdf");
    expect(useStore.getState().context.length).toBe(initialCount + 1);

    if (!added) throw new Error("Expected added context file");
    useStore.getState().replaceContextFile(added.id, {
      name: "q3-notes-v2.pdf",
      size: 4096,
      type: "application/pdf",
    });
    const replaced = useStore.getState().context.find((f) => f.id === added.id);
    expect(replaced?.name).toBe("q3-notes-v2.pdf");
    expect(replaced?.size).toBe(4096);
    expect(useStore.getState().context.length).toBe(initialCount + 1);

    useStore.getState().removeContextFile(added.id);
    expect(useStore.getState().context.find((f) => f.id === added.id)).toBeUndefined();
  });

  it("updates saved memory definitions in place", () => {
    const prev = useStore.getState().memory;
    useStore.getState().setMemory([{ id: "m1", text: "Net Debt = Total Debt − Cash" }]);
    const first = useStore.getState().memory[0];
    if (!first) throw new Error("Expected memory entry");
    useStore
      .getState()
      .setMemory(
        useStore
          .getState()
          .memory.map((m) => (m.id === first.id ? { ...m, text: "FCF = CFO − Capex" } : m)),
      );
    expect(useStore.getState().memory[0]?.text).toBe("FCF = CFO − Capex");
    useStore.getState().setMemory(prev);
  });
});
