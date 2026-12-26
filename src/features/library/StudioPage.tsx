import { useParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { getItemFull } from "@/api/jellyfin";
import { Spinner } from "@/components/States";
import { BrowseView } from "./BrowseView";

/** Everything from one studio or network. */
export default function StudioPage() {
  const { id = "" } = useParams();
  const studio = useQuery({ queryKey: ["studio", id], queryFn: () => getItemFull(id), staleTime: 30 * 60_000 });
  if (studio.isPending) return <Spinner />;
  return (
    <BrowseView
      key={id}
      title={studio.data?.Name ?? "Studio"}
      base={{ studioIds: [id], includeItemTypes: ["Movie", "Series"] }}
      sorts={["rating", "name", "added", "released", "random"]}
      defaultSort="rating"
      showGenreFilter={false}
      queryKey={["studio", id]}
    />
  );
}
