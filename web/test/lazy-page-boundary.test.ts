import { DOMImplementation } from "@xmldom/xmldom";
import { act, createElement, Fragment, lazy } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { LazyPageBoundary } from "../src/components/LazyPageBoundary.tsx";

afterEach(() => vi.unstubAllGlobals());

it("contains a rejected chunk, keeps the surrounding UI mounted and reloads from its button", async () => {
  const document = new DOMImplementation().createDocument("http://www.w3.org/1999/xhtml", "html", null);
  const container = document.createElement("main");
  document.documentElement.appendChild(container);
  // React delegates clicks to the root. The XML DOM provides the nodes, Node's EventTarget the listeners.
  const events = new EventTarget();
  Object.assign(container, { addEventListener: events.addEventListener.bind(events) });
  Object.assign(document, { addEventListener() {} });
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { document, HTMLIFrameElement: class {} });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const reload = vi.fn();
  vi.stubGlobal("location", { reload });

  const load = Promise.withResolvers<{ default: () => null }>();
  const Page = lazy(() => load.promise);
  const onCaughtError = vi.fn();
  const root = createRoot(container, { onCaughtError });
  try {
    await act(() => root.render(createElement(Fragment, null,
      createElement("aside", null, "sidebar"), createElement(LazyPageBoundary, { children: createElement(Page) }))));
    const sidebar = container.firstChild;
    const error = new TypeError("Failed to fetch dynamically imported module (404)");
    await act(async () => { load.reject(error); });
    expect(onCaughtError.mock.calls[0][0]).toBe(error);
    expect(container.firstChild).toBe(sidebar);
    expect(container.getElementsByTagName("div").item(0)?.getAttribute("role")).toBe("alert");
    expect(container.textContent).toContain("页面加载失败");
    const button = container.getElementsByTagName("button").item(0);
    expect(button?.textContent).toBe("刷新");
    const click = new Event("click", { bubbles: true });
    Object.defineProperty(click, "target", { value: button });
    events.dispatchEvent(click);
    expect(reload).toHaveBeenCalledOnce();
  } finally { await act(() => root.unmount()); }
});
