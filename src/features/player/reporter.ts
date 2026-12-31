import { pingPlayback, reportPlaybackProgress, reportPlaybackStart, reportPlaybackStopped, stopEncoding } from "@/api/jellyfin";
import type { PlayMethod } from "./streamPlan";

const TICKS = 10_000_000;

export interface ReportState {
  positionSeconds: number;
  paused: boolean;
  muted: boolean;
  volume: number;
  playbackRate: number;
}

interface Session {
  itemId: string;
  mediaSourceId: string;
  playSessionId: string;
  method: PlayMethod;
  audioIndex?: number;
  subtitleIndex?: number;
  runtimeTicks?: number;
}

/**
 * Keeps the server's view of this playback session current: start, periodic progress
 * (which also drives resume points and "Continue Watching"), and stop. Transcodes get a
 * keep-alive ping and are torn down on stop.
 */
const pendingStops = new Map<string, Promise<void>>();

// Cleanup order between the route and its child player is not guaranteed.
export async function afterPlayback(itemId: string) {
  await Promise.resolve();
  await pendingStops.get(itemId);
}

export class PlaybackReporter {
  private generation = 0;
  private session: Session | null = null;
  private timer = 0;
  private lastSent = 0;
  private read: () => ReportState;

  constructor(read: () => ReportState) {
    this.read = read;
  }

  private body(eventName?: string) {
    const s = this.session!;
    const state = this.read();
    return {
      ItemId: s.itemId,
      MediaSourceId: s.mediaSourceId,
      PlaySessionId: s.playSessionId,
      PlayMethod: s.method,
      AudioStreamIndex: s.audioIndex,
      SubtitleStreamIndex: s.subtitleIndex ?? -1,
      PositionTicks: Math.round(state.positionSeconds * TICKS),
      IsPaused: state.paused,
      IsMuted: state.muted,
      VolumeLevel: Math.round(state.volume * 100),
      PlaybackRate: state.playbackRate,
      CanSeek: true,
      RepeatMode: "RepeatNone",
      EventName: eventName,
    };
  }

  async start(session: Session) {
    const generation = ++this.generation;
    if (this.session) await this.finish();
    if (generation !== this.generation) return;
    this.session = session;
    try {
      await reportPlaybackStart(this.body());
    } catch {
      /* reporting must never break playback */
    }
    if (generation !== this.generation || this.session !== session) return;
    window.clearInterval(this.timer);
    this.timer = window.setInterval(() => this.tick(), 10_000);
  }

  /**
   * Progress plus the transcode keep-alive, for a player outside the page that pushes
   * its state (a hidden page's own timers get throttled).
   */
  heartbeat() {
    window.clearInterval(this.timer);
    return this.tick();
  }

  private async tick() {
    const session = this.session;
    if (!session) return;
    await this.progress("TimeUpdate");
    if (session !== this.session) return;
    if (this.session?.method === "Transcode") pingPlayback(this.session.playSessionId).catch(() => {});
  }

  async progress(eventName?: string) {
    if (!this.session) return;
    this.lastSent = Date.now();
    try {
      await reportPlaybackProgress(this.body(eventName));
    } catch {
      /* ignore */
    }
  }

  /** Throttled progress for chatty events (seeks, volume). */
  nudge(eventName: string) {
    if (Date.now() - this.lastSent > 1500) this.progress(eventName);
  }

  updateStreams(audioIndex?: number, subtitleIndex?: number) {
    if (!this.session) return;
    this.session.audioIndex = audioIndex;
    this.session.subtitleIndex = subtitleIndex;
    this.progress("SubtitleTrackChange");
  }

  stop() {
    this.generation++;
    return this.finish();
  }

  private async finish() {
    window.clearInterval(this.timer);
    const s = this.session;
    if (!s) return;
    const body = this.body();
    this.session = null;
    // Start both requests under the departing account. A slow report must never
    // prevent the server from releasing a transcoder or block the next episode.
    const reported = reportPlaybackStopped(body).catch(() => {});
    if (s.method !== "DirectPlay") stopEncoding(s.playSessionId).catch(() => {});
    let timer: ReturnType<typeof setTimeout> | undefined;
    const pending = Promise.race([
      reported,
      new Promise<void>(resolve => { timer = setTimeout(resolve, 1200); }),
    ]);
    pendingStops.set(s.itemId, pending);
    await pending;
    clearTimeout(timer);
    if (pendingStops.get(s.itemId) === pending) pendingStops.delete(s.itemId);
  }
}
