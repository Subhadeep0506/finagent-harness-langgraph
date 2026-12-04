import { createFileRoute } from "@tanstack/react-router";

import { Workspace } from "@/components/workspace/Workspace";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Provenance — SEC research agent" },
      { name: "description", content: "Ask questions about SEC filings and inspect the SQL rows, footnotes and math behind every number." },
      { property: "og:title", content: "Provenance — SEC research agent" },
      { property: "og:description", content: "Ask questions about SEC filings and inspect the SQL rows, footnotes and math behind every number." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function Index() {
  return <Workspace />;
}
