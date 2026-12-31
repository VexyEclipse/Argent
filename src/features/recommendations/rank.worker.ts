import { similarityIndex, type EngineInput, type Features, type SimilarityIndex } from "./engine";
import { rank } from "./rank";

let index: SimilarityIndex | undefined;
self.onmessage = ({ data }: MessageEvent<{ input: EngineInput; features?: Features[]; evaluate: boolean; sequence: number }>) => {
  if (data.features) index = similarityIndex(data.features);
  const result = rank({ ...data.input, similarity: index }, data.evaluate);
  self.postMessage({ result, sequence: data.sequence });
};
