import { useEffect, useRef, useState } from "react";
import type { BaseItem } from "@/api/types";
import type { EngineInput } from "./engine";
import { featuresOf, similarityOf } from "./similar";
import { rank, type RankedRows } from "./rank";

export function useRanking(library: BaseItem[] | undefined, input: EngineInput | null, evaluate: boolean) {
  const [rows, setRows] = useState<{ library: BaseItem[]; input: EngineInput; result: RankedRows }>();
  const channel = useRef<{ worker: Worker; initialized: boolean; sequence: number } | null>(null);
  useEffect(() => {
    if (!library || library.length < 500 || typeof Worker === "undefined") return;
    try {
      const worker = new Worker(new URL("./rank.worker.ts", import.meta.url), { type: "module" });
      channel.current = { worker, initialized: false, sequence: 0 };
      return () => {
        worker.terminate();
        channel.current = null;
      };
    } catch { /* restricted WebView: use the same local scorer */ }
  }, [library]);

  useEffect(() => {
    if (!input || !library) return;
    let live = true;
    // Keep provisional picks under the remote or pointer until the user moves on.
    let frame = 0;
    let pending: RankedRows | undefined;
    const release = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { if (pending) finish(pending); });
    };
    const events = ["focusout", "pointerup", "pointercancel", "lostpointercapture"];
    const unsubscribe = () => events.forEach(event => document.removeEventListener(event, release, true));
    function finish(result: RankedRows) {
      if (!live || !input || !library) return;
      if (document.querySelector(".row--ranked:focus-within, .row--ranked:active")) {
        pending = result;
        events.forEach(event => document.addEventListener(event, release, true));
        return;
      }
      pending = undefined;
      unsubscribe();
      setRows({ library, input, result });
    }
    const cleanup = () => { live = false; cancelAnimationFrame(frame); unsubscribe(); };
    const local = () => finish(rank({ ...input, similarity: similarityOf(library) }, evaluate));
    const port = channel.current;
    if (!port) {
      local();
      return cleanup;
    }
    const sequence = ++port.sequence;
    const fail = () => {
      port.worker.terminate();
      channel.current = null;
      if (live) local();
    };
    port.worker.onerror = (error) => { error.preventDefault(); fail(); };
    port.worker.onmessageerror = fail;
    port.worker.onmessage = ({ data }) => { if (data.sequence === sequence) finish(data.result); };
    try {
      // Include duplicate editions in the similarity corpus just as the local scorer does.
      const features = port.initialized ? undefined : library.map(featuresOf);
      port.worker.postMessage({ input, features, evaluate, sequence });
      port.initialized = true;
    } catch { fail(); }
    return cleanup;
  }, [input, library, evaluate]);
  // A late people lookup must not unmount the provisional row while refreshing.
  return rows && rows.library === library && input &&
    rows.input.history === input.history && rows.input.feedback === input.feedback &&
    rows.input.library === input.library ? rows : undefined;
}
