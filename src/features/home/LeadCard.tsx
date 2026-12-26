import { Link } from "react-router";
import type { BaseItem } from "@/api/types";
import { plainImage } from "@/api/images";
import { Artwork } from "@/components/Artwork";
import { detailsPath } from "@/components/MediaCard";

/** Whether there is a wide picture to lead a row with (a series' or film's own, not its poster cropped). */
export const canLead = (item: BaseItem | undefined): item is BaseItem => Boolean(item && (item.BackdropImageTags?.length || item.ImageTags?.Thumb));

/** The first card of a "Because you watched" row: the title it's about, as tall as the posters after it. */
export function LeadCard({ item, eyebrow }: { item: BaseItem; eyebrow: string }) {
  return (
    <Link to={detailsPath(item)} className="lead-card">
      <Artwork image={plainImage(item, 640)} alt="" />
      <span className="lead-card__shade" />
      <span className="lead-card__text">
        <span className="lead-card__why">{eyebrow}</span>
        <span className="lead-card__title">{item.Name}</span>
      </span>
    </Link>
  );
}
