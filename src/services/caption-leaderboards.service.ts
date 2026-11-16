import { supabase } from "@/utils/supabase/client";
import { applyUpdateAuditFields, getCurrentProfileId } from "@/utils/supabase/audit";

// The leaderboard reads global caption_votes through a database view. The view
// only includes public captions on public images with a URL.

export type LeaderboardCaptionDetails = {
  imageId: string | null;
  imageDescription: string | null;
  flavor: string | null;
  isFeatured: boolean;
};

export type LeaderboardRow = {
  id: string;
  content: string | null;
  imageUrl: string | null;
  totalVotes: number;
  likes: number | null;
  dislikes: number | null;
  likePercent: number | null;
  // 0 means votes are evenly split; 1 means every vote agreed.
  controversyScore: number | null;
  details: LeaderboardCaptionDetails | null;
};

export type LeaderboardPage = { rows: LeaderboardRow[]; hasMore: boolean };

export const MIN_VOTE_OPTIONS = [5, 20, 50, 100] as const;

export type LeaderboardSort = "split" | "votes" | "likes" | "dislikes";

export const SORT_OPTIONS: Array<{ value: LeaderboardSort; label: string; description: string }> = [
  {
    value: "split",
    label: "Most split",
    description: "Captions whose likes and dislikes are most evenly split.",
  },
  { value: "votes", label: "Most votes", description: "Captions with the most votes in total." },
  { value: "likes", label: "Most liked", description: "Captions with the most likes (count, not share)." },
  { value: "dislikes", label: "Most disliked", description: "Captions with the most dislikes (count, not share)." },
];

type SortColumn = "controversy_score" | "total_votes" | "likes" | "dislikes";

// Each sort ends with id ascending so ties page in a stable order.
export const SORT_ORDER: Record<LeaderboardSort, Array<{ column: SortColumn; ascending: boolean }>> = {
  split: [
    { column: "controversy_score", ascending: true },
    { column: "total_votes", ascending: false },
  ],
  votes: [
    { column: "total_votes", ascending: false },
    { column: "controversy_score", ascending: true },
  ],
  likes: [
    { column: "likes", ascending: false },
    { column: "total_votes", ascending: false },
  ],
  dislikes: [
    { column: "dislikes", ascending: false },
    { column: "total_votes", ascending: false },
  ],
};

const DETAIL_BATCH = 100;

function count(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function likePercent(likes: number | null, total: number): number | null {
  if (likes === null || total <= 0) return null;
  return (likes / total) * 100;
}

async function loadDetails(ids: string[]): Promise<Map<string, LeaderboardCaptionDetails>> {
  const details = new Map<string, LeaderboardCaptionDetails>();
  if (!supabase || !ids.length) return details;
  const unique = [...new Set(ids)];
  for (let start = 0; start < unique.length; start += DETAIL_BATCH) {
    const { data, error } = await supabase
      .from("captions")
      .select("id, is_featured, image_id, humor_flavors(slug), images(image_description)")
      .in("id", unique.slice(start, start + DETAIL_BATCH));
    if (error) throw new Error(error.message);
    for (const row of data ?? []) {
      details.set(row.id, {
        imageId: row.image_id ?? null,
        imageDescription: row.images?.image_description ?? null,
        flavor: row.humor_flavors?.slug ?? null,
        isFeatured: row.is_featured,
      });
    }
  }
  return details;
}

export class CaptionLeaderboardsService {
  static async getLeaderboard(options: {
    page: number;
    pageSize: number;
    minVotes: number;
    sort: LeaderboardSort;
  }): Promise<LeaderboardPage> {
    if (!supabase) throw new Error("Supabase is not configured.");
    const from = Math.max(0, options.page - 1) * options.pageSize;
    let query = supabase
      .from("v_caption_controversy")
      .select("id, content, image_url, total_votes, likes, dislikes, controversy_score")
      .gte("total_votes", options.minVotes);
    for (const { column, ascending } of SORT_ORDER[options.sort]) {
      query = query.order(column, { ascending, nullsFirst: false });
    }
    // Fetch one extra row to know whether a next page exists without an
    // exact count, which would aggregate every vote a second time.
    const { data, error } = await query.order("id", { ascending: true }).range(from, from + options.pageSize);
    if (error) throw new Error(error.message);
    const raw = (data ?? []).filter((row): row is typeof row & { id: string } => !!row.id);
    const pageRows = raw.slice(0, options.pageSize);
    const details = await loadDetails(pageRows.map((row) => row.id));
    return {
      hasMore: raw.length > options.pageSize,
      rows: pageRows.map((row) => {
        const total = count(row.total_votes);
        const likes = row.likes ?? null;
        return {
          id: row.id,
          content: row.content,
          imageUrl: row.image_url,
          totalVotes: total,
          likes,
          dislikes: row.dislikes ?? null,
          likePercent: likePercent(likes, total),
          controversyScore: row.controversy_score ?? null,
          details: details.get(row.id) ?? null,
        };
      }),
    };
  }

  // Returns the saved value. Throws when the update fails or matches no row,
  // e.g. when row-level security hides the caption from this user.
  static async setFeatured(captionId: string, isFeatured: boolean): Promise<boolean> {
    if (!supabase) throw new Error("Supabase is not configured.");
    const profileId = await getCurrentProfileId(supabase);
    const { data, error } = await supabase
      .from("captions")
      .update(applyUpdateAuditFields({ is_featured: isFeatured }, profileId))
      .eq("id", captionId)
      .select("is_featured")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new Error("The caption was not updated. You may not have permission to change it.");
    return data.is_featured;
  }
}
