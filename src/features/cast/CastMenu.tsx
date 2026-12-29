import { PlayerMenu } from "@/features/player/PlayerMenu";
import type { CastDevice } from "./bridge";
import { useCastDevices } from "./cast";

/** The player's list of Chromecasts to carry on watching on. */
export function CastMenu({ onPick, onClose }: { onPick: (device: CastDevice) => void; onClose: () => void }) {
  const devices = useCastDevices();
  return (
    <PlayerMenu
      title="Play on"
      className="pmenu--top"
      value=""
      onChange={(id) => {
        const device = devices.find((d) => d.id === id);
        if (device) onPick(device);
        else onClose();
      }}
      onClose={onClose}
      options={[{ value: "", label: "This device" }, ...devices.map((d) => ({ value: d.id, label: d.name, detail: d.model || "Google Cast" }))]}
      footer={devices.length === 0 ? <span className="pmenu__hint">Looking for Chromecasts and Google TVs on your network…</span> : undefined}
    />
  );
}
