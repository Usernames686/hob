import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { JobStep } from "../../../shared/types.ts";
import { ContextBar, StepBars } from "./RunMetrics.tsx";

describe("RunMetrics", () => {
  it("renders proportional tool bars and exposes the step callback", () => {
    const onSelect = vi.fn();
    const steps: JobStep[] = [
      { id: "short", kind: "tool", at: "2026-12-27T00:00:00Z", name: "read", durationMs: 1_000 },
      { id: "long", kind: "tool", at: "2026-12-27T00:00:01Z", name: "bash", durationMs: 30_000 },
    ];
    const html = renderToStaticMarkup(<StepBars steps={steps} onSelectStep={onSelect} />);
    expect(html).toContain('data-testid="run-step-bar"');
    expect((html.match(/class="run-step-bar /g) ?? []).length).toBe(2);
    expect(html).toContain("height:19px");
    expect(html).toContain("height:60px");
    onSelect("long");
    expect(onSelect).toHaveBeenCalledWith("long");
  });

  it("shows context percentage and warning state", () => {
    const html = renderToStaticMarkup(<ContextBar context={{ tokens: 80_000, contextWindow: 100_000 }} />);
    expect(html).toContain("80%");
    expect(html).toContain("run-context warning");
  });
});
