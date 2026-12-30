import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";

/** Just enough of a page for react-dom to run a tree that draws nothing. */
const page = { addEventListener() {}, removeEventListener() {} };

/**
 * Runs real components with their effects, which `renderToString` skips. The
 * tree must not draw host elements: stand in for those with components.
 * Wrap whatever changes state in React's `act`, and unmount before the test ends.
 */
export async function mount(tree: ReactNode) {
  // Only while mounted: libraries look for a window to see where they run.
  Object.assign(globalThis, {
    window: { HTMLIFrameElement: class {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const root = createRoot({
    ...page,
    nodeType: 1,
    tagName: "DIV",
    ownerDocument: page,
  } as unknown as Element);
  await act(async () => root.render(tree));
  return {
    render: (next: ReactNode) => act(async () => root.render(next)),
    unmount: async () => {
      await act(async () => root.unmount());
      Reflect.deleteProperty(globalThis, "window");
      Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
    },
  };
}
