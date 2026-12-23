import { createFileRoute } from "@tanstack/react-router";

import { TracesPage } from "@/components/traces/TracesPage";

export const Route = createFileRoute("/traces")({
  head: () => ({
    meta: [
      { title: "Traceability — Provenance" },
      {
        name: "description",
        content: "Inspect granular execution waterfalls, token usage, costs, and tool payloads.",
      },
    ],
  }),
  component: TracesRoute,
});

function TracesRoute() {
  return <TracesPage />;
}
