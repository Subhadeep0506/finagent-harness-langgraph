import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { MarkdownContent } from "./MarkdownContent";

describe("MarkdownContent", () => {
  it("renders H5/H6 headings, bold-italic, blockquotes, and horizontal rules cleanly", () => {
    const md = [
      "##### Microsoft Corporation (MSFT) (*Fiscal Year ends June 30*)",
      "###### Sub-section",
      "***Important note***",
      "> Quoted filing commentary",
      "---",
    ].join("\n\n");

    const { container } = render(<MarkdownContent text={md} />);

    expect(container.textContent).not.toContain("#####");
    expect(container.textContent).not.toContain("######");
    expect(container.textContent).not.toContain("***");
    expect(screen.getByText(/Microsoft Corporation \(MSFT\)/)).toBeTruthy();
    expect(screen.getByText("Sub-section")).toBeTruthy();
    expect(screen.getByText("Important note")).toBeTruthy();
    expect(screen.getByText("Quoted filing commentary")).toBeTruthy();
    expect(container.querySelector("hr")).toBeTruthy();
    expect(container.querySelector("blockquote")).toBeTruthy();
  });
});
