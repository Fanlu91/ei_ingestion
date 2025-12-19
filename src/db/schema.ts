import {
  pgTable,
  serial,
  varchar,
  text,
  boolean,
  integer,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  bigint,
  jsonb,
  numeric,
  index,
  primaryKey,
  customType,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

// Users table
export const users = pgTable(
  "users",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    uuid: varchar({ length: 255 }).notNull().unique(),
    email: varchar({ length: 255 }).notNull(),
    created_at: timestamp({ withTimezone: true }),
    nickname: varchar({ length: 255 }),
    avatar_url: varchar({ length: 255 }),
    locale: varchar({ length: 50 }),
    signin_type: varchar({ length: 50 }),
    signin_ip: varchar({ length: 255 }),
    signin_provider: varchar({ length: 50 }),
    signin_openid: varchar({ length: 255 }),
    invite_code: varchar({ length: 255 }).notNull().default(""),
    updated_at: timestamp({ withTimezone: true }),
    invited_by: varchar({ length: 255 }).notNull().default(""),
    is_affiliate: boolean().notNull().default(false),
  },
  (table) => [
    uniqueIndex("email_provider_unique_idx").on(
      table.email,
      table.signin_provider
    ),
  ]
);

// Orders table
export const orders = pgTable("orders", {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  order_no: varchar({ length: 255 }).notNull().unique(),
  created_at: timestamp({ withTimezone: true }),
  user_uuid: varchar({ length: 255 }).notNull().default(""),
  user_email: varchar({ length: 255 }).notNull().default(""),
  amount: integer().notNull(),
  interval: varchar({ length: 50 }),
  expired_at: timestamp({ withTimezone: true }),
  status: varchar({ length: 50 }).notNull(),
  stripe_session_id: varchar({ length: 255 }),
  credits: integer().notNull(),
  currency: varchar({ length: 50 }),
  sub_id: varchar({ length: 255 }),
  sub_interval_count: integer(),
  sub_cycle_anchor: integer(),
  sub_period_end: integer(),
  sub_period_start: integer(),
  sub_times: integer(),
  product_id: varchar({ length: 255 }),
  product_name: varchar({ length: 255 }),
  valid_months: integer(),
  order_detail: text(),
  paid_at: timestamp({ withTimezone: true }),
  paid_email: varchar({ length: 255 }),
  paid_detail: text(),
});

// API Keys table
export const apikeys = pgTable("apikeys", {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  api_key: varchar({ length: 255 }).notNull().unique(),
  title: varchar({ length: 100 }),
  user_uuid: varchar({ length: 255 }).notNull(),
  created_at: timestamp({ withTimezone: true }),
  status: varchar({ length: 50 }),
});

// Credits table
export const credits = pgTable("credits", {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  trans_no: varchar({ length: 255 }).notNull().unique(),
  created_at: timestamp({ withTimezone: true }),
  user_uuid: varchar({ length: 255 }).notNull(),
  trans_type: varchar({ length: 50 }).notNull(),
  credits: integer().notNull(),
  order_no: varchar({ length: 255 }),
  expired_at: timestamp({ withTimezone: true }),
});

// Categories table
export const categories = pgTable("categories", {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  uuid: varchar({ length: 255 }).notNull().unique(),
  name: varchar({ length: 255 }).notNull().unique(),
  title: varchar({ length: 255 }).notNull(),
  description: text(),
  status: varchar({ length: 50 }),
  sort: integer().notNull().default(0),
  created_at: timestamp({ withTimezone: true }),
  updated_at: timestamp({ withTimezone: true }),
});

// Posts table
export const posts = pgTable("posts", {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  uuid: varchar({ length: 255 }).notNull().unique(),
  slug: varchar({ length: 255 }),
  title: varchar({ length: 255 }),
  description: text(),
  content: text(),
  created_at: timestamp({ withTimezone: true }),
  updated_at: timestamp({ withTimezone: true }),
  status: varchar({ length: 50 }),
  cover_url: varchar({ length: 255 }),
  author_name: varchar({ length: 255 }),
  author_avatar_url: varchar({ length: 255 }),
  locale: varchar({ length: 50 }),
  category_uuid: varchar({ length: 255 }),
});

// Affiliates table
export const affiliates = pgTable("affiliates", {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  user_uuid: varchar({ length: 255 }).notNull(),
  created_at: timestamp({ withTimezone: true }),
  status: varchar({ length: 50 }).notNull().default(""),
  invited_by: varchar({ length: 255 }).notNull(),
  paid_order_no: varchar({ length: 255 }).notNull().default(""),
  paid_amount: integer().notNull().default(0),
  reward_percent: integer().notNull().default(0),
  reward_amount: integer().notNull().default(0),
});

// Feedbacks table
export const feedbacks = pgTable("feedbacks", {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  created_at: timestamp({ withTimezone: true }),
  status: varchar({ length: 50 }),
  user_uuid: varchar({ length: 255 }),
  content: text(),
  rating: integer(),
});

// ---------------------------------------------------------------------------
// EpisodeIndex core schema (segment-first, singular table names)
// ---------------------------------------------------------------------------

const int4range = customType<{ data: string; driverData: string }>({
  dataType() {
    return "int4range";
  },
});

export const podcast = pgTable(
  "podcast",
  {
    id: uuid().primaryKey().defaultRandom(),
    slug: varchar({ length: 255 }).notNull().unique(),
    title: text().notNull(),
    tagline: text(),
    description: text(),
    youtube_channel_id: varchar({ length: 255 }),
    image_url: text(),
    hosts_inline: text(), // optional serialized host list for quick display
    language_code: varchar({ length: 24 }).default("en"),
    created_at: timestamp({ withTimezone: true }).defaultNow(),
    updated_at: timestamp({ withTimezone: true }).defaultNow(),
  },
  (table) => [
    uniqueIndex("podcast_slug_unique_idx").on(table.slug),
    index("podcast_channel_idx").on(table.youtube_channel_id),
  ],
);

export const podcastLink = pgTable("podcast_link", {
  id: uuid().primaryKey().defaultRandom(),
  podcast_id: uuid()
    .notNull()
    .references(() => podcast.id, { onDelete: "cascade" }),
  kind: varchar({ length: 64 }).notNull(),
  label: text().notNull(),
  url: text().notNull(),
  is_primary: boolean().default(false),
  display_order: integer().default(0),
});

export const category = pgTable(
  "category",
  {
    id: uuid().primaryKey().defaultRandom(),
    slug: varchar({ length: 255 }).notNull(),
    name: text().notNull(),
  },
  (table) => [uniqueIndex("category_slug_unique_idx").on(table.slug)],
);

export const podcastCategory = pgTable(
  "podcast_category",
  {
    podcast_id: uuid()
      .notNull()
      .references(() => podcast.id, { onDelete: "cascade" }),
    category_id: uuid()
      .notNull()
      .references(() => category.id, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.podcast_id, table.category_id] })],
);

export const guest = pgTable(
  "guest",
  {
    id: uuid().primaryKey().defaultRandom(),
    slug: varchar({ length: 255 }).notNull().unique(),
    name: text().notNull(),
    display_title: text(),
    summary: text(),
    occupations: jsonb().$type<string[]>().default(sql`'[]'::jsonb`),
    known_for: jsonb().$type<string[]>().default(sql`'[]'::jsonb`),
    country: varchar({ length: 255 }),
    wikidata_id: varchar({ length: 255 }),
    wikipedia_url: text(),
    knowledge_graph_id: varchar({ length: 255 }),
    knowledge_graph_title: text(),
    knowledge_graph_description: text(),
    created_at: timestamp({ withTimezone: true }).defaultNow(),
    updated_at: timestamp({ withTimezone: true }).defaultNow(),
  },
  (table) => [
    uniqueIndex("guest_slug_unique_idx").on(table.slug),
    index("guest_name_idx").on(table.name),
  ],
);

export const podcastHost = pgTable(
  "podcast_host",
  {
    podcast_id: uuid()
      .notNull()
      .references(() => podcast.id, { onDelete: "cascade" }),
    guest_id: uuid().references(() => guest.id, { onDelete: "set null" }),
    name: text().notNull(),
    role: varchar({ length: 64 }).default("host"),
    display_order: integer().default(0),
  },
  (table) => [primaryKey({ columns: [table.podcast_id, table.name] })],
);

export const guestLink = pgTable("guest_link", {
  id: uuid().primaryKey().defaultRandom(),
  guest_id: uuid()
    .notNull()
    .references(() => guest.id, { onDelete: "cascade" }),
  kind: varchar({ length: 64 }).notNull(),
  label: text().notNull(),
  url: text().notNull(),
  is_primary: boolean().default(false),
});

export const episode = pgTable(
  "episode",
  {
    id: uuid().primaryKey().defaultRandom(),
    podcast_id: uuid()
      .notNull()
      .references(() => podcast.id, { onDelete: "cascade" }),
    slug: varchar({ length: 255 }).notNull().unique(),
    youtube_video_id: varchar({ length: 64 }).notNull().unique(),
    youtube_url: text().notNull(),
    title: text().notNull(),
    description: text(),
    summary_tldr: text(),
    summary_keywords: jsonb().$type<string[]>().default(sql`'[]'::jsonb`),
    thumbnail_url: text(),
    published_at: timestamp({ withTimezone: true }),
    duration_seconds: integer(),
    channel_title: text(),
    tags: jsonb().$type<string[]>().default(sql`'[]'::jsonb`),
    language_code: varchar({ length: 24 }),
    prepared_at: timestamp({ withTimezone: true }),
    created_at: timestamp({ withTimezone: true }).defaultNow(),
    updated_at: timestamp({ withTimezone: true }).defaultNow(),
  },
  (table) => [
    uniqueIndex("episode_slug_unique_idx").on(table.slug),
    uniqueIndex("episode_youtube_id_unique_idx").on(table.youtube_video_id),
    index("episode_podcast_idx").on(table.podcast_id),
    index("episode_published_at_idx").on(table.published_at),
  ],
);

export const podcastUploads = pgTable(
  "podcast_uploads",
  {
    id: uuid().primaryKey().defaultRandom(),
    podcast_id: uuid()
      .notNull()
      .references(() => podcast.id, { onDelete: "cascade" }),
    youtube_video_id: varchar({ length: 64 }).notNull(),
    title: text(),
    published_at: timestamp({ withTimezone: true }),
    status: varchar({ length: 32 }).default("pending"),
    stage2_at: timestamp({ withTimezone: true }),
    stage3_at: timestamp({ withTimezone: true }),
    stage4_at: timestamp({ withTimezone: true }),
    stage5_at: timestamp({ withTimezone: true }),
    note: text(),
    created_at: timestamp({ withTimezone: true }).defaultNow(),
    updated_at: timestamp({ withTimezone: true }).defaultNow(),
  },
  (table) => [
    uniqueIndex("podcast_uploads_unique_video_per_podcast").on(
      table.podcast_id,
      table.youtube_video_id,
    ),
  ],
);

export const segment = pgTable(
  "segment",
  {
    id: uuid().primaryKey().defaultRandom(),
    episode_id: uuid()
      .notNull()
      .references(() => episode.id, { onDelete: "cascade" }),
    slug: varchar({ length: 255 }).notNull(),
    ordinal: integer().notNull().default(0),
    time_range: int4range("time_range"),
    start_seconds: integer().notNull(),
    end_seconds: integer().notNull(),
    duration_seconds: integer().notNull(),
    label: text().notNull(),
    description: text(),
    tags: jsonb().$type<string[]>().default(sql`'[]'::jsonb`),
    keywords: jsonb().$type<string[]>().default(sql`'[]'::jsonb`),
    created_at: timestamp({ withTimezone: true }).defaultNow(),
    updated_at: timestamp({ withTimezone: true }).defaultNow(),
  },
  (table) => [
    uniqueIndex("segment_slug_per_episode_idx").on(table.episode_id, table.slug),
    index("segment_episode_idx").on(table.episode_id),
  ],
);

export const segmentQuote = pgTable("segment_quote", {
  id: uuid().primaryKey().defaultRandom(),
  segment_id: uuid()
    .notNull()
    .references(() => segment.id, { onDelete: "cascade" }),
  speaker: text().notNull(),
  text: text().notNull(),
  at_seconds: integer().notNull(),
  timestamp_label: text(),
});

export const topic = pgTable(
  "topic",
  {
    id: uuid().primaryKey().defaultRandom(),
    slug: varchar({ length: 255 }).notNull().unique(),
    name: text().notNull(),
    description: text(),
    kind: varchar({ length: 64 }).default("concept"),
    created_at: timestamp({ withTimezone: true }).defaultNow(),
    updated_at: timestamp({ withTimezone: true }).defaultNow(),
  },
  (table) => [uniqueIndex("topic_slug_unique_idx").on(table.slug)],
);

export const segmentTopic = pgTable(
  "segment_topic",
  {
    segment_id: uuid()
      .notNull()
      .references(() => segment.id, { onDelete: "cascade" }),
    topic_id: uuid()
      .notNull()
      .references(() => topic.id, { onDelete: "cascade" }),
    relevance: numeric({ precision: 4, scale: 2 }).default("1"),
    origin: varchar({ length: 64 }).default("section_keyword"),
    created_at: timestamp({ withTimezone: true }).defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.segment_id, table.topic_id] })],
);

export const guestAppearance = pgTable(
  "guest_appearance",
  {
    guest_id: uuid()
      .notNull()
      .references(() => guest.id, { onDelete: "cascade" }),
    episode_id: uuid()
      .notNull()
      .references(() => episode.id, { onDelete: "cascade" }),
    role: varchar({ length: 64 }).default("guest"),
    appearance_order: integer().default(0),
    published_at: timestamp({ withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.guest_id, table.episode_id] }),
    index("guest_appearance_published_idx").on(table.published_at),
  ],
);

export const insight = pgTable(
  "insight",
  {
    id: uuid().primaryKey().defaultRandom(),
    episode_id: uuid()
      .notNull()
      .references(() => episode.id, { onDelete: "cascade" }),
    slug: varchar({ length: 255 }).notNull(),
    kind: varchar({ length: 64 }).default("observation"),
    title: text().notNull(),
    summary: text(),
    created_at: timestamp({ withTimezone: true }).defaultNow(),
    updated_at: timestamp({ withTimezone: true }).defaultNow(),
  },
  (table) => [
    uniqueIndex("insight_slug_per_episode_idx").on(table.episode_id, table.slug),
    index("insight_episode_idx").on(table.episode_id),
  ],
);

export const insightSegment = pgTable(
  "insight_segment",
  {
    insight_id: uuid()
      .notNull()
      .references(() => insight.id, { onDelete: "cascade" }),
    segment_id: uuid()
      .notNull()
      .references(() => segment.id, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.insight_id, table.segment_id] })],
);

export const insightSource = pgTable("insight_source", {
  id: uuid().primaryKey().defaultRandom(),
  insight_id: uuid()
    .notNull()
    .references(() => insight.id, { onDelete: "cascade" }),
  segment_id: uuid().references(() => segment.id, { onDelete: "set null" }),
  at_seconds: integer(),
  speaker: text(),
  text: text(),
});

export const qaPair = pgTable(
  "qa_pair",
  {
    id: uuid().primaryKey().defaultRandom(),
    episode_id: uuid()
      .notNull()
      .references(() => episode.id, { onDelete: "cascade" }),
    question: text().notNull(),
    answer: text().notNull(),
    created_at: timestamp({ withTimezone: true }).defaultNow(),
    updated_at: timestamp({ withTimezone: true }).defaultNow(),
  },
  (table) => [index("qa_pair_episode_idx").on(table.episode_id)],
);

export const qaSegment = pgTable(
  "qa_segment",
  {
    qa_id: uuid()
      .notNull()
      .references(() => qaPair.id, { onDelete: "cascade" }),
    segment_id: uuid()
      .notNull()
      .references(() => segment.id, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.qa_id, table.segment_id] })],
);

export const qaEvidence = pgTable("qa_evidence", {
  id: uuid().primaryKey().defaultRandom(),
  qa_id: uuid()
    .notNull()
    .references(() => qaPair.id, { onDelete: "cascade" }),
  at_seconds: integer(),
  text: text(),
});

export const mention = pgTable("mention", {
  id: uuid().primaryKey().defaultRandom(),
  episode_id: uuid()
    .notNull()
    .references(() => episode.id, { onDelete: "cascade" }),
  segment_id: uuid().references(() => segment.id, { onDelete: "set null" }),
  name: text().notNull(),
  kind: varchar({ length: 64 }).default("other"),
  at_seconds: integer(),
  context: text(),
});

// Workflow status tracking (DB-backed)
export const workflowStatus = pgTable(
  "workflow_status",
  {
    id: uuid().primaryKey().defaultRandom(),
    entity_type: varchar({ length: 32 }).notNull(), // channel | episode | guest
    entity_id: text().notNull(), // channel slug, youtube_video_id, or guest slug
    stage_key: varchar({ length: 64 }).notNull(),
    state: varchar({ length: 32 }).notNull(), // pending | in-progress | completed | skipped | failed
    note: text(),
    output: jsonb(),
    created_at: timestamp({ withTimezone: true }).defaultNow(),
    updated_at: timestamp({ withTimezone: true }).defaultNow(),
  },
  (table) => [
    uniqueIndex("workflow_status_unique_idx").on(table.entity_type, table.entity_id, table.stage_key),
    index("workflow_status_entity_idx").on(table.entity_type, table.entity_id),
    index("workflow_status_stage_idx").on(table.stage_key, table.state),
  ],
);

export const workflowChannel = pgTable(
  "workflow_channel",
  {
    id: uuid().primaryKey().defaultRandom(),
    slug: varchar({ length: 255 }).notNull().unique(),
    youtube_channel_id: varchar({ length: 255 }).notNull(),
    title: text().notNull(),
    descriptor: text().notNull(),
    uploads_playlist_id: varchar({ length: 255 }),
    created_at: timestamp({ withTimezone: true }).defaultNow(),
    updated_at: timestamp({ withTimezone: true }).defaultNow(),
  },
  (table) => [
    uniqueIndex("workflow_channel_slug_unique_idx").on(table.slug),
    index("workflow_channel_youtube_idx").on(table.youtube_channel_id),
  ],
);

export const workflowEpisode = pgTable(
  "workflow_episode",
  {
    id: uuid().primaryKey().defaultRandom(),
    channel_id: uuid()
      .notNull()
      .references(() => workflowChannel.id, { onDelete: "cascade" }),
    channel_slug: varchar({ length: 255 }).notNull(),
    youtube_video_id: varchar({ length: 64 }).notNull(),
    slug: varchar({ length: 255 }).notNull(),
    title: text().notNull(),
    description: text(),
    published_at: timestamp({ withTimezone: true }),
    playlist_position: integer(),
    playlist_updated_at: timestamp({ withTimezone: true }),
    guest_slugs: jsonb().$type<string[]>().default(sql`'[]'::jsonb`),
    last_touched_at: timestamp({ withTimezone: true }).defaultNow(),
    created_at: timestamp({ withTimezone: true }).defaultNow(),
    updated_at: timestamp({ withTimezone: true }).defaultNow(),
  },
  (table) => [
    uniqueIndex("workflow_episode_video_unique_idx").on(table.youtube_video_id),
    index("workflow_episode_channel_idx").on(table.channel_id),
    index("workflow_episode_channel_slug_idx").on(table.channel_slug),
  ],
);

export const workflowGuest = pgTable(
  "workflow_guest",
  {
    id: uuid().primaryKey().defaultRandom(),
    slug: varchar({ length: 255 }).notNull().unique(),
    name: text(),
    source_episode_ids: jsonb().$type<string[]>().default(sql`'[]'::jsonb`),
    created_at: timestamp({ withTimezone: true }).defaultNow(),
    updated_at: timestamp({ withTimezone: true }).defaultNow(),
  },
  (table) => [uniqueIndex("workflow_guest_slug_unique_idx").on(table.slug)],
);
