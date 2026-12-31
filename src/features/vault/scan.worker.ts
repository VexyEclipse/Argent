import { applyScan } from "./logic";
self.onmessage = ({ data }: MessageEvent<Parameters<typeof applyScan>>) => {
  self.postMessage(applyScan(...data));
};
