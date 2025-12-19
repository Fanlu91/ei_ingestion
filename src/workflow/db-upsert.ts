import { and, eq, inArray, sql } from "drizzle-orm";

import { db as createDb } from "../../src/db";
import {
  episode,
  guest,
  guestAppearance,
  guestLink,
  insight,
  insightSegment,
  insightSource,
  mention,
  podcast,
  podcastUploads,
  qaEvidence,
  qaPair,
  qaSegment,
  segment,
  segmentQuote,
  segmentTopic,
  topic,
} from "../../src/db/schema";
import type {
  EpisodePageDocument,
  EpisodePageGuestSummary,
  EpisodePageSection,
} from "./documents";

type Db = ReturnType<typeof createDb>;

export interface UpsertEpisodeInput {
  channelSlug: string;
  channelTitle: string;
  episodeSlug: string;
  youtubeVideoId: string;
  episodePage: EpisodePageDocument;
  preparedAt: string;
}

export async function upsertEpisodeToDb(payload: UpsertEpisodeInput) {
  const database = createDb();
  await database.transaction(async (tx) => {
    const pod = await ensurePodcast(tx, payload.channelSlug, payload.channelTitle);
    const epRow = await upsertEpisode(tx, pod.id, payload);
    await cleanEpisodeChildren(tx, epRow.id);

    const segments = await insertSegments(tx, epRow.id, payload.episodePage.sections);
    await insertSegmentQuotes(tx, segments, payload.episodePage.sections);
    await insertTopics(tx, segments, payload.episodePage.sections);
    await insertInsights(tx, epRow.id, segments, payload.episodePage.insights);
    await insertQas(tx, epRow.id, segments, payload.episodePage.qas);
    await insertMentions(tx, epRow.id, segments, payload.episodePage.mentions);
    await insertGuests(tx, epRow.id, payload.episodePage.guests, payload.episodePage.video.publishedAt);
    await markUploadStatus(tx, pod.id, payload.youtubeVideoId);
  });
}

async function ensurePodcast(tx: Db, slug: string, title: string) {
  const [pod] = await tx
    .insert(podcast)
    .values({ slug, title })
    .onConflictDoUpdate({
      target: podcast.slug,
      set: { title },
    })
    .returning();
  return pod;
}

async function upsertEpisode(tx: Db, podcastId: string, payload: UpsertEpisodeInput) {
  const { episodePage, youtubeVideoId } = payload;
  const video = episodePage.video;
  const [row] = await tx
    .insert(episode)
    .values({
      podcast_id: podcastId,
      slug: payload.episodeSlug,
      youtube_video_id: youtubeVideoId,
      youtube_url: video.youtubeUrl ?? `https://www.youtube.com/watch?v=${youtubeVideoId}`,
      title: video.title ?? payload.episodeSlug,
      description: video.description ?? "",
      summary_tldr: episodePage.summary?.tldr ?? "",
      summary_keywords: episodePage.summary?.keywords ?? [],
      thumbnail_url: video.thumbnailUrl ?? "",
      published_at: video.publishedAt ? new Date(video.publishedAt) : null,
      duration_seconds: video.durationSeconds ?? 0,
      channel_title: video.channelTitle ?? payload.channelTitle,
      tags: video.tags ?? [],
      language_code: episodePage.references?.transcript?.languageCode ?? null,
      prepared_at: payload.preparedAt ? new Date(payload.preparedAt) : new Date(),
    })
    .onConflictDoUpdate({
      target: episode.youtube_video_id,
      set: {
        podcast_id: podcastId,
        slug: payload.episodeSlug,
        youtube_url: video.youtubeUrl ?? `https://www.youtube.com/watch?v=${youtubeVideoId}`,
        title: video.title ?? payload.episodeSlug,
        description: video.description ?? "",
        summary_tldr: episodePage.summary?.tldr ?? "",
        summary_keywords: episodePage.summary?.keywords ?? [],
        thumbnail_url: video.thumbnailUrl ?? "",
        published_at: video.publishedAt ? new Date(video.publishedAt) : null,
        duration_seconds: video.durationSeconds ?? 0,
        channel_title: video.channelTitle ?? payload.channelTitle,
        tags: video.tags ?? [],
        language_code: episodePage.references?.transcript?.languageCode ?? null,
        prepared_at: payload.preparedAt ? new Date(payload.preparedAt) : new Date(),
        updated_at: new Date(),
      },
    })
    .returning();
  return row;
}

async function cleanEpisodeChildren(tx: Db, episodeId: string) {
  const segmentIds = (
    await tx.select({ id: segment.id }).from(segment).where(eq(segment.episode_id, episodeId))
  ).map((row) => row.id);
  if (segmentIds.length > 0) {
    await tx.delete(segmentTopic).where(inArray(segmentTopic.segment_id, segmentIds));
    await tx.delete(segmentQuote).where(inArray(segmentQuote.segment_id, segmentIds));
  }

  const insightIds = (
    await tx.select({ id: insight.id }).from(insight).where(eq(insight.episode_id, episodeId))
  ).map((row) => row.id);
  if (insightIds.length > 0) {
    await tx.delete(insightSource).where(inArray(insightSource.insight_id, insightIds));
    await tx.delete(insightSegment).where(inArray(insightSegment.insight_id, insightIds));
    await tx.delete(insight).where(inArray(insight.id, insightIds));
  }

  const qaIds = (
    await tx.select({ id: qaPair.id }).from(qaPair).where(eq(qaPair.episode_id, episodeId))
  ).map((row) => row.id);
  if (qaIds.length > 0) {
    await tx.delete(qaEvidence).where(inArray(qaEvidence.qa_id, qaIds));
    await tx.delete(qaSegment).where(inArray(qaSegment.qa_id, qaIds));
    await tx.delete(qaPair).where(inArray(qaPair.id, qaIds));
  }

  await tx.delete(mention).where(eq(mention.episode_id, episodeId));
  await tx.delete(segment).where(eq(segment.episode_id, episodeId));
  await tx.delete(guestAppearance).where(eq(guestAppearance.episode_id, episodeId));
}

async function insertSegments(tx: Db, episodeId: string, sections: EpisodePageSection[]) {
  await tx
    .insert(segment)
    .values(
      sections.map((section, idx) => ({
        episode_id: episodeId,
        slug: section.id,
        ordinal: idx,
        time_range: toRange(section.startSeconds, section.endSeconds),
        start_seconds: section.startSeconds ?? 0,
        end_seconds: section.endSeconds ?? section.startSeconds + section.durationSeconds,
        duration_seconds: section.durationSeconds ?? Math.max(section.endSeconds - section.startSeconds, 0),
        label: section.label ?? `Segment ${idx + 1}`,
        description: section.description ?? "",
        tags: section.tags ?? [],
        keywords: section.keywords ?? [],
      })),
    )
    .onConflictDoUpdate({
      target: [segment.episode_id, segment.slug],
      set: {
        ordinal: sql`excluded.ordinal`,
        time_range: sql`excluded.time_range`,
        start_seconds: sql`excluded.start_seconds`,
        end_seconds: sql`excluded.end_seconds`,
        duration_seconds: sql`excluded.duration_seconds`,
        label: sql`excluded.label`,
        description: sql`excluded.description`,
        tags: sql`excluded.tags`,
        keywords: sql`excluded.keywords`,
        updated_at: new Date(),
      },
    });

  const existing = await tx
    .select({ id: segment.id, slug: segment.slug })
    .from(segment)
    .where(eq(segment.episode_id, episodeId));
  const map: Record<string, string> = {};
  existing.forEach((row) => {
    map[row.slug] = row.id;
  });
  return map;
}

async function insertSegmentQuotes(tx: Db, segmentIdMap: Record<string, string>, sections: EpisodePageSection[]) {
  const rows = sections.flatMap((section) =>
    (section.quotes ?? []).map((quote) => ({
      segment_id: segmentIdMap[section.id],
      speaker: quote.speaker ?? "Speaker",
      text: quote.text ?? "",
      at_seconds: quote.at ?? section.startSeconds ?? 0,
      timestamp_label: quote.timestamp ?? null,
    })),
  );
  if (rows.length === 0) return;
  await tx.insert(segmentQuote).values(rows).onConflictDoNothing();
}

async function insertTopics(tx: Db, segmentIdMap: Record<string, string>, sections: EpisodePageSection[]) {
  const keywords = new Set<string>();
  sections.forEach((s) => (s.keywords ?? []).forEach((k) => keywords.add(k)));
  const keywordArray = Array.from(keywords);
  if (keywordArray.length === 0) return;

  const topicRows = await tx
    .insert(topic)
    .values(
      keywordArray.map((kw) => ({
        slug: slugify(kw),
        name: kw,
      })),
    )
    .onConflictDoUpdate({
      target: topic.slug,
      set: { name: sql`excluded.name`, updated_at: new Date() },
    })
    .returning();

  const topicBySlug = topicRows.reduce<Record<string, string>>((acc, t) => {
    acc[t.slug] = t.id;
    return acc;
  }, {});

  const segmentTopicRows: { segment_id: string; topic_id: string }[] = [];
  sections.forEach((section) => {
    const segId = segmentIdMap[section.id];
    (section.keywords ?? []).forEach((kw) => {
      const tId = topicBySlug[slugify(kw)];
      if (segId && tId) {
        segmentTopicRows.push({ segment_id: segId, topic_id: tId });
      }
    });
  });

  if (segmentTopicRows.length > 0) {
    await tx.insert(segmentTopic).values(segmentTopicRows).onConflictDoNothing();
  }
}

async function insertInsights(
  tx: Db,
  episodeId: string,
  segmentIdMap: Record<string, string>,
  insights: EpisodePageDocument["insights"],
) {
  if (!insights || insights.length === 0) return;
  const rows = await tx
    .insert(insight)
    .values(
      insights.map((ins, idx) => ({
        episode_id: episodeId,
        slug: ins.id ?? `insight-${idx}`,
        kind: ins.kind ?? "insight",
        title: ins.title ?? "",
        summary: ins.summary ?? "",
      })),
    )
    .onConflictDoUpdate({
      target: [insight.episode_id, insight.slug],
      set: {
        kind: sql`excluded.kind`,
        title: sql`excluded.title`,
        summary: sql`excluded.summary`,
        updated_at: new Date(),
      },
    })
    .returning();

  const insightIdMap = rows.reduce<Record<string, string>>((acc, row, idx) => {
    const slug = insights[idx]?.id ?? row.slug;
    acc[slug] = row.id;
    return acc;
  }, {});

  const insightSegmentRows: { insight_id: string; segment_id: string }[] = [];
  const insightSourceRows: typeof insightSource.$inferInsert[] = [];

  insights.forEach((ins) => {
    const insId = insightIdMap[ins.id];
    (ins.refs ?? []).forEach((ref) => {
      const segId = segmentIdMap[ref];
      if (insId && segId) {
        insightSegmentRows.push({ insight_id: insId, segment_id: segId });
      }
    });
    (ins.src ?? []).forEach((src) => {
      insightSourceRows.push({
        insight_id: insId,
        segment_id: undefined,
        at_seconds: src.at ?? 0,
        speaker: src.who ?? "",
        text: src.text ?? "",
      });
    });
  });

  if (insightSegmentRows.length > 0) {
    await tx.insert(insightSegment).values(insightSegmentRows).onConflictDoNothing();
  }
  if (insightSourceRows.length > 0) {
    await tx.insert(insightSource).values(insightSourceRows).onConflictDoNothing();
  }
}

async function insertQas(
  tx: Db,
  episodeId: string,
  segmentIdMap: Record<string, string>,
  qas: EpisodePageDocument["qas"],
) {
  if (!qas || qas.length === 0) return;

  const qaRows = await tx
    .insert(qaPair)
    .values(
      qas.map((qa) => ({
        episode_id: episodeId,
        question: qa.question ?? "",
        answer: qa.answer ?? "",
      })),
    )
    .returning();

  const qaSegmentRows: typeof qaSegment.$inferInsert[] = [];
  const qaEvidenceRows: typeof qaEvidence.$inferInsert[] = [];

  qas.forEach((qa, idx) => {
    const qaId = qaRows[idx].id;
    (qa.refs ?? []).forEach((ref) => {
      const segId = segmentIdMap[ref];
      if (segId) {
        qaSegmentRows.push({ qa_id: qaId, segment_id: segId });
      }
    });
    (qa.evidence ?? []).forEach((ev) => {
      qaEvidenceRows.push({
        qa_id: qaId,
        at_seconds: ev.at ?? 0,
        text: ev.text ?? "",
      });
    });
  });

  if (qaSegmentRows.length > 0) {
    await tx.insert(qaSegment).values(qaSegmentRows).onConflictDoNothing();
  }
  if (qaEvidenceRows.length > 0) {
    await tx.insert(qaEvidence).values(qaEvidenceRows).onConflictDoNothing();
  }
}

async function insertMentions(
  tx: Db,
  episodeId: string,
  segmentIdMap: Record<string, string>,
  mentions: EpisodePageDocument["mentions"],
) {
  if (!mentions || mentions.length === 0) return;
  await tx.insert(mention).values(
    mentions.map((m) => {
      const segId = (m.refs ?? [])
        .map((ref) => segmentIdMap[ref])
        .find(Boolean);
      return {
        episode_id: episodeId,
        segment_id: segId ?? null,
        name: m.name,
        kind: m.type ?? "other",
        at_seconds: m.at ?? 0,
        context: m.context ?? m.ctx ?? "",
      };
    }),
  );
}

async function insertGuests(
  tx: Db,
  episodeId: string,
  guests: EpisodePageGuestSummary[],
  publishedAt?: string | null,
) {
  if (!guests || guests.length === 0) return;
  const guestRows: typeof guest.$inferInsert[] = guests.map((g) => ({
    slug: g.slug,
    name: g.name ?? g.slug,
    display_title: g.displayTitle ?? null,
    summary: g.summary ?? "",
    occupations: g.identity?.occupations ?? [],
    known_for: g.identity?.knownFor ?? [],
    country: g.identity?.country ?? null,
    wikidata_id: g.references?.wikidataId ?? null,
    wikipedia_url: g.references?.wikipediaUrl ?? null,
    knowledge_graph_id: g.references?.knowledgeGraphId ?? null,
    knowledge_graph_title: g.references?.knowledgeGraphTitle ?? null,
    knowledge_graph_description: g.references?.knowledgeGraphDescription ?? null,
  }));

  const insertedGuests = await tx
    .insert(guest)
    .values(guestRows)
    .onConflictDoUpdate({
      target: guest.slug,
      set: {
        name: sql`excluded.name`,
        display_title: sql`excluded.display_title`,
        summary: sql`excluded.summary`,
        occupations: sql`excluded.occupations`,
        known_for: sql`excluded.known_for`,
        country: sql`excluded.country`,
        wikidata_id: sql`excluded.wikidata_id`,
        wikipedia_url: sql`excluded.wikipedia_url`,
        knowledge_graph_id: sql`excluded.knowledge_graph_id`,
        knowledge_graph_title: sql`excluded.knowledge_graph_title`,
        knowledge_graph_description: sql`excluded.knowledge_graph_description`,
        updated_at: new Date(),
      },
    })
    .returning();

  const guestIdBySlug = insertedGuests.reduce<Record<string, string>>((acc, g) => {
    acc[g.slug] = g.id;
    return acc;
  }, {});

  // Refresh guest links per guest
  for (const g of guests) {
    const guestId = guestIdBySlug[g.slug];
    if (!guestId) continue;
    await tx.delete(guestLink).where(eq(guestLink.guest_id, guestId));
    const linkRows = (g.links ?? []).map((link) => ({
      guest_id: guestId,
      kind: link.kind ?? "other",
      label: link.label ?? link.kind ?? "link",
      url: link.url ?? "",
      is_primary: link.kind === "image",
    }));
    if (linkRows.length > 0) {
      await tx.insert(guestLink).values(linkRows).onConflictDoNothing();
    }
  }

  const appearanceRows = guests.map((g, idx) => ({
    guest_id: guestIdBySlug[g.slug],
    episode_id: episodeId,
    role: "guest",
    appearance_order: idx,
    published_at: publishedAt ? new Date(publishedAt) : null,
  }));

  await tx.insert(guestAppearance).values(appearanceRows).onConflictDoNothing();
}

async function markUploadStatus(tx: Db, podcastId: string, youtubeVideoId: string) {
  await tx
    .insert(podcastUploads)
    .values({
      podcast_id: podcastId,
      youtube_video_id: youtubeVideoId,
      status: "ready",
      stage5_at: new Date(),
    })
    .onConflictDoUpdate({
      target: [podcastUploads.podcast_id, podcastUploads.youtube_video_id],
      set: {
        status: "ready",
        stage5_at: new Date(),
      },
    });
}

function toRange(start?: number, end?: number): string | null {
  if (typeof start !== "number" || typeof end !== "number") return null;
  return `[${Math.floor(start)},${Math.floor(end)})`;
}

function slugify(text: string): string {
  return text
    .toString()
    .toLowerCase()
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^\w\-]+/g, "")
    .replace(/\-\-+/g, "-");
}
