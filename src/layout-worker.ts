import { calculateLayout, type LayoutProject } from './layout.js';

self.onmessage = (event: MessageEvent<LayoutProject>) => {
  try {
    self.postMessage({ nodes: calculateLayout(event.data) });
  } catch (error) {
    self.postMessage({ error: (error as Error).message });
  }
};
