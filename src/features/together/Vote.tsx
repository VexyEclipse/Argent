import { useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/auth/AuthProvider";
import { getControllableSessions, remoteCommand, type GroupInfo } from "@/api/sessions";
import { client } from "@/api/jellyfin";
import { useLibraryIndex } from "@/api/libraryIndex";
import { normaliseTitle } from "@/api/titles";
import { Link } from "react-router";
import { useQueue } from "@/features/hub/state";
import { getTogether } from "./store";

type Ballot = { group: string; item: string; person: string; available?: string[] };
let votes: Ballot[] = [];
const listeners = new Set<() => void>();
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
export function recordVote(v: Ballot) {
  const group = getTogether().group;
  if (!group || v.group !== group.GroupId || !group.Participants.includes(v.person) || !/^[a-zA-Z0-9_-]{1,80}$/.test(v.item)) return;
  const available = (Array.isArray(v.available) ? v.available : []).filter((s) => typeof s === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(s)).slice(0, 100);
  votes = [...votes.filter((row) => row.group === v.group && row.person !== v.person), { ...v, available }];
  listeners.forEach((fn) => fn());
}
export function clearVotes() {
  votes = [];
  listeners.forEach((fn) => fn());
}
export function Vote({ group }: { group: GroupInfo }) {
  const { user } = useAuth();
  const [person, choose] = useState(user?.Name ?? "");
  const [term, search] = useState("");
  const [status, set] = useState("");
  const index = useLibraryIndex();
  const queue = useQueue();
  const all = useSyncExternalStore(subscribe, () => votes);
  const local = index.data ?? [];
  const valid = all.filter((v) => v.group === group.GroupId && group.Participants.includes(v.person));
  const options = Array.from(
    new Set([
      ...queue.ids,
      ...valid.map((v) => v.item),
      ...local
        .filter((i) => term && normaliseTitle(i.name).includes(normaliseTitle(term)))
        .slice(0, 8)
        .map((i) => i.id),
    ]),
  );
  const nominated = new Set(valid.map((v) => v.item));
  const accessible = local.filter((i) => nominated.has(i.id)).map((i) => i.id);
  const results = options
    .map((item) => {
      const voters = valid.filter((v) => v.item === item);
      const confirmed = group.Participants.filter(
        (name) => name === user?.Name || valid.some((v) => v.person === name && (v.item === item || v.available?.includes(item))),
      );
      return {
        item,
        info: local.find((i) => i.id === item),
        count: voters.length,
        confirmed: confirmed.length,
        shared: confirmed.length === group.Participants.length,
      };
    })
    .filter((v) => v.info)
    .sort((a, b) => Number(b.shared) - Number(a.shared) || b.count - a.count);
  const [sharedOnly, filter] = useState(false);
  const myVote = valid.find((v) => v.person === user?.Name);
  const devices = useQuery({ queryKey: ["group-vote", group.GroupId, group.Participants], queryFn: getControllableSessions, retry: false, enabled: !!myVote });
  const peers =
    devices.data?.filter(
      (s) => s.Client === "Argent" && s.UserName && group.Participants.includes(s.UserName) && s.DeviceId !== client().deviceId && s.UserId !== user?.Id,
    ) ?? [];
  const send = async () => {
    if (!myVote) return;
    recordVote({ ...myVote, available: accessible });
    const sent = await Promise.allSettled(
      peers.map((s) =>
        remoteCommand(s.Id, "DisplayMessage", {
          Header: "Argent group vote",
          Text: "Vote received",
          Group: myVote.group,
          Choice: myVote.item,
          Voter: myVote.person,
          Available: accessible.slice(0, 100).join(","),
        }),
      ),
    );
    set("Sent to " + sent.filter((v) => v.status === "fulfilled").length + " of " + sent.length + " connected Argent sessions");
  };
  return (
    <section>
      <h3>Vote on what to watch</h3>
      <p>
        One vote per person. Pass this screen around, or share your vote with connected group devices. Sharing also confirms which nominated titles appear in
        your library. Jellyfin checks playback access when the group starts.
      </p>
      <div className="studio-actions">
        <select className="select" aria-label="Voting as" value={person} onChange={(e) => choose(e.target.value)}>
          {group.Participants.map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
        <input placeholder="Find a movie or series" aria-label="Suggest a title" value={term} onChange={(e) => search(e.target.value)} />
      </div>
      <button className="chip" aria-pressed={sharedOnly} onClick={() => filter(!sharedOnly)}>
        {sharedOnly ? "All choices" : "Confirmed by everyone"}
      </button>
      {sharedOnly && !results.some((v) => v.shared) && <p>Waiting for everyone to confirm a title.</p>}
      {results
        .filter((v) => !sharedOnly || v.shared)
        .map(({ item, info, count, confirmed }) => (
          <div key={item} className="studio-actions">
            <button
              className={"chip" + (valid.some((v) => v.item === item && v.person === person) ? " is-active" : "")}
              onClick={() => recordVote({ group: group.GroupId, person, item })}
            >
              {count} · Vote for {info!.name}
            </button>
            {count > 0 && (
              <small>
                Confirmed · {confirmed} of {group.Participants.length}
              </small>
            )}
            {count > 0 && (
              <Link className="link-button" to={"/play/" + item}>
                Play for group
              </Link>
            )}
          </div>
        ))}
      <div className="studio-actions">
        {myVote && peers.length > 0 && (
          <button className="chip" onClick={() => void send()}>
            Share my vote with {peers.length} group devices
          </button>
        )}
        <button
          className="chip"
          onClick={() => {
            clearVotes();
            set("");
          }}
        >
          Clear local votes
        </button>
      </div>
      <p role="status">{status}</p>
    </section>
  );
}
