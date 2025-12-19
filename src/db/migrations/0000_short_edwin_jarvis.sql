CREATE TABLE "affiliates" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "affiliates_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"user_uuid" varchar(255) NOT NULL,
	"created_at" timestamp with time zone,
	"status" varchar(50) DEFAULT '' NOT NULL,
	"invited_by" varchar(255) NOT NULL,
	"paid_order_no" varchar(255) DEFAULT '' NOT NULL,
	"paid_amount" integer DEFAULT 0 NOT NULL,
	"reward_percent" integer DEFAULT 0 NOT NULL,
	"reward_amount" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "apikeys" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "apikeys_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"api_key" varchar(255) NOT NULL,
	"title" varchar(100),
	"user_uuid" varchar(255) NOT NULL,
	"created_at" timestamp with time zone,
	"status" varchar(50),
	CONSTRAINT "apikeys_api_key_unique" UNIQUE("api_key")
);
--> statement-breakpoint
CREATE TABLE "categories" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "categories_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"uuid" varchar(255) NOT NULL,
	"name" varchar(255) NOT NULL,
	"title" varchar(255) NOT NULL,
	"description" text,
	"status" varchar(50),
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone,
	"updated_at" timestamp with time zone,
	CONSTRAINT "categories_uuid_unique" UNIQUE("uuid"),
	CONSTRAINT "categories_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "category" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" varchar(255) NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "credits" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "credits_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"trans_no" varchar(255) NOT NULL,
	"created_at" timestamp with time zone,
	"user_uuid" varchar(255) NOT NULL,
	"trans_type" varchar(50) NOT NULL,
	"credits" integer NOT NULL,
	"order_no" varchar(255),
	"expired_at" timestamp with time zone,
	CONSTRAINT "credits_trans_no_unique" UNIQUE("trans_no")
);
--> statement-breakpoint
CREATE TABLE "episode" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"podcast_id" uuid NOT NULL,
	"slug" varchar(255) NOT NULL,
	"youtube_video_id" varchar(64) NOT NULL,
	"youtube_url" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"summary_tldr" text,
	"summary_keywords" jsonb DEFAULT '[]'::jsonb,
	"thumbnail_url" text,
	"published_at" timestamp with time zone,
	"duration_seconds" integer,
	"channel_title" text,
	"tags" jsonb DEFAULT '[]'::jsonb,
	"language_code" varchar(24),
	"prepared_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "episode_slug_unique" UNIQUE("slug"),
	CONSTRAINT "episode_youtube_video_id_unique" UNIQUE("youtube_video_id")
);
--> statement-breakpoint
CREATE TABLE "feedbacks" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "feedbacks_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"created_at" timestamp with time zone,
	"status" varchar(50),
	"user_uuid" varchar(255),
	"content" text,
	"rating" integer
);
--> statement-breakpoint
CREATE TABLE "guest" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" varchar(255) NOT NULL,
	"name" text NOT NULL,
	"display_title" text,
	"summary" text,
	"occupations" jsonb DEFAULT '[]'::jsonb,
	"known_for" jsonb DEFAULT '[]'::jsonb,
	"country" varchar(255),
	"wikidata_id" varchar(255),
	"wikipedia_url" text,
	"knowledge_graph_id" varchar(255),
	"knowledge_graph_title" text,
	"knowledge_graph_description" text,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "guest_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "guest_appearance" (
	"guest_id" uuid NOT NULL,
	"episode_id" uuid NOT NULL,
	"role" varchar(64) DEFAULT 'guest',
	"appearance_order" integer DEFAULT 0,
	"published_at" timestamp with time zone,
	CONSTRAINT "guest_appearance_guest_id_episode_id_pk" PRIMARY KEY("guest_id","episode_id")
);
--> statement-breakpoint
CREATE TABLE "guest_link" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"guest_id" uuid NOT NULL,
	"kind" varchar(64) NOT NULL,
	"label" text NOT NULL,
	"url" text NOT NULL,
	"is_primary" boolean DEFAULT false
);
--> statement-breakpoint
CREATE TABLE "insight" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"episode_id" uuid NOT NULL,
	"slug" varchar(255) NOT NULL,
	"kind" varchar(64) DEFAULT 'observation',
	"title" text NOT NULL,
	"summary" text,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "insight_segment" (
	"insight_id" uuid NOT NULL,
	"segment_id" uuid NOT NULL,
	CONSTRAINT "insight_segment_insight_id_segment_id_pk" PRIMARY KEY("insight_id","segment_id")
);
--> statement-breakpoint
CREATE TABLE "insight_source" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"insight_id" uuid NOT NULL,
	"segment_id" uuid,
	"at_seconds" integer,
	"speaker" text,
	"text" text
);
--> statement-breakpoint
CREATE TABLE "mention" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"episode_id" uuid NOT NULL,
	"segment_id" uuid,
	"name" text NOT NULL,
	"kind" varchar(64) DEFAULT 'other',
	"at_seconds" integer,
	"context" text
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "orders_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"order_no" varchar(255) NOT NULL,
	"created_at" timestamp with time zone,
	"user_uuid" varchar(255) DEFAULT '' NOT NULL,
	"user_email" varchar(255) DEFAULT '' NOT NULL,
	"amount" integer NOT NULL,
	"interval" varchar(50),
	"expired_at" timestamp with time zone,
	"status" varchar(50) NOT NULL,
	"stripe_session_id" varchar(255),
	"credits" integer NOT NULL,
	"currency" varchar(50),
	"sub_id" varchar(255),
	"sub_interval_count" integer,
	"sub_cycle_anchor" integer,
	"sub_period_end" integer,
	"sub_period_start" integer,
	"sub_times" integer,
	"product_id" varchar(255),
	"product_name" varchar(255),
	"valid_months" integer,
	"order_detail" text,
	"paid_at" timestamp with time zone,
	"paid_email" varchar(255),
	"paid_detail" text,
	CONSTRAINT "orders_order_no_unique" UNIQUE("order_no")
);
--> statement-breakpoint
CREATE TABLE "podcast" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" varchar(255) NOT NULL,
	"title" text NOT NULL,
	"tagline" text,
	"description" text,
	"youtube_channel_id" varchar(255),
	"image_url" text,
	"hosts_inline" text,
	"language_code" varchar(24) DEFAULT 'en',
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "podcast_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "podcast_category" (
	"podcast_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	CONSTRAINT "podcast_category_podcast_id_category_id_pk" PRIMARY KEY("podcast_id","category_id")
);
--> statement-breakpoint
CREATE TABLE "podcast_host" (
	"podcast_id" uuid NOT NULL,
	"guest_id" uuid,
	"name" text NOT NULL,
	"role" varchar(64) DEFAULT 'host',
	"display_order" integer DEFAULT 0,
	CONSTRAINT "podcast_host_podcast_id_name_pk" PRIMARY KEY("podcast_id","name")
);
--> statement-breakpoint
CREATE TABLE "podcast_link" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"podcast_id" uuid NOT NULL,
	"kind" varchar(64) NOT NULL,
	"label" text NOT NULL,
	"url" text NOT NULL,
	"is_primary" boolean DEFAULT false,
	"display_order" integer DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE "podcast_uploads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"podcast_id" uuid NOT NULL,
	"youtube_video_id" varchar(64) NOT NULL,
	"title" text,
	"published_at" timestamp with time zone,
	"status" varchar(32) DEFAULT 'pending',
	"stage2_at" timestamp with time zone,
	"stage3_at" timestamp with time zone,
	"stage4_at" timestamp with time zone,
	"stage5_at" timestamp with time zone,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "posts" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "posts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"uuid" varchar(255) NOT NULL,
	"slug" varchar(255),
	"title" varchar(255),
	"description" text,
	"content" text,
	"created_at" timestamp with time zone,
	"updated_at" timestamp with time zone,
	"status" varchar(50),
	"cover_url" varchar(255),
	"author_name" varchar(255),
	"author_avatar_url" varchar(255),
	"locale" varchar(50),
	"category_uuid" varchar(255),
	CONSTRAINT "posts_uuid_unique" UNIQUE("uuid")
);
--> statement-breakpoint
CREATE TABLE "qa_evidence" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"qa_id" uuid NOT NULL,
	"at_seconds" integer,
	"text" text
);
--> statement-breakpoint
CREATE TABLE "qa_pair" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"episode_id" uuid NOT NULL,
	"question" text NOT NULL,
	"answer" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "qa_segment" (
	"qa_id" uuid NOT NULL,
	"segment_id" uuid NOT NULL,
	CONSTRAINT "qa_segment_qa_id_segment_id_pk" PRIMARY KEY("qa_id","segment_id")
);
--> statement-breakpoint
CREATE TABLE "segment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"episode_id" uuid NOT NULL,
	"slug" varchar(255) NOT NULL,
	"ordinal" integer DEFAULT 0 NOT NULL,
	"time_range" "int4range",
	"start_seconds" integer NOT NULL,
	"end_seconds" integer NOT NULL,
	"duration_seconds" integer NOT NULL,
	"label" text NOT NULL,
	"description" text,
	"tags" jsonb DEFAULT '[]'::jsonb,
	"keywords" jsonb DEFAULT '[]'::jsonb,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "segment_quote" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"segment_id" uuid NOT NULL,
	"speaker" text NOT NULL,
	"text" text NOT NULL,
	"at_seconds" integer NOT NULL,
	"timestamp_label" text
);
--> statement-breakpoint
CREATE TABLE "segment_topic" (
	"segment_id" uuid NOT NULL,
	"topic_id" uuid NOT NULL,
	"relevance" numeric(4, 2) DEFAULT '1',
	"origin" varchar(64) DEFAULT 'section_keyword',
	"created_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "segment_topic_segment_id_topic_id_pk" PRIMARY KEY("segment_id","topic_id")
);
--> statement-breakpoint
CREATE TABLE "topic" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" varchar(255) NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"kind" varchar(64) DEFAULT 'concept',
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "topic_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "users_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"uuid" varchar(255) NOT NULL,
	"email" varchar(255) NOT NULL,
	"created_at" timestamp with time zone,
	"nickname" varchar(255),
	"avatar_url" varchar(255),
	"locale" varchar(50),
	"signin_type" varchar(50),
	"signin_ip" varchar(255),
	"signin_provider" varchar(50),
	"signin_openid" varchar(255),
	"invite_code" varchar(255) DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone,
	"invited_by" varchar(255) DEFAULT '' NOT NULL,
	"is_affiliate" boolean DEFAULT false NOT NULL,
	CONSTRAINT "users_uuid_unique" UNIQUE("uuid")
);
--> statement-breakpoint
CREATE TABLE "workflow_status" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entity_type" varchar(32) NOT NULL,
	"entity_id" text NOT NULL,
	"stage_key" varchar(64) NOT NULL,
	"state" varchar(32) NOT NULL,
	"note" text,
	"output" jsonb,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "episode" ADD CONSTRAINT "episode_podcast_id_podcast_id_fk" FOREIGN KEY ("podcast_id") REFERENCES "public"."podcast"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guest_appearance" ADD CONSTRAINT "guest_appearance_guest_id_guest_id_fk" FOREIGN KEY ("guest_id") REFERENCES "public"."guest"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guest_appearance" ADD CONSTRAINT "guest_appearance_episode_id_episode_id_fk" FOREIGN KEY ("episode_id") REFERENCES "public"."episode"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guest_link" ADD CONSTRAINT "guest_link_guest_id_guest_id_fk" FOREIGN KEY ("guest_id") REFERENCES "public"."guest"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insight" ADD CONSTRAINT "insight_episode_id_episode_id_fk" FOREIGN KEY ("episode_id") REFERENCES "public"."episode"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insight_segment" ADD CONSTRAINT "insight_segment_insight_id_insight_id_fk" FOREIGN KEY ("insight_id") REFERENCES "public"."insight"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insight_segment" ADD CONSTRAINT "insight_segment_segment_id_segment_id_fk" FOREIGN KEY ("segment_id") REFERENCES "public"."segment"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insight_source" ADD CONSTRAINT "insight_source_insight_id_insight_id_fk" FOREIGN KEY ("insight_id") REFERENCES "public"."insight"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insight_source" ADD CONSTRAINT "insight_source_segment_id_segment_id_fk" FOREIGN KEY ("segment_id") REFERENCES "public"."segment"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mention" ADD CONSTRAINT "mention_episode_id_episode_id_fk" FOREIGN KEY ("episode_id") REFERENCES "public"."episode"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mention" ADD CONSTRAINT "mention_segment_id_segment_id_fk" FOREIGN KEY ("segment_id") REFERENCES "public"."segment"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "podcast_category" ADD CONSTRAINT "podcast_category_podcast_id_podcast_id_fk" FOREIGN KEY ("podcast_id") REFERENCES "public"."podcast"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "podcast_category" ADD CONSTRAINT "podcast_category_category_id_category_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."category"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "podcast_host" ADD CONSTRAINT "podcast_host_podcast_id_podcast_id_fk" FOREIGN KEY ("podcast_id") REFERENCES "public"."podcast"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "podcast_host" ADD CONSTRAINT "podcast_host_guest_id_guest_id_fk" FOREIGN KEY ("guest_id") REFERENCES "public"."guest"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "podcast_link" ADD CONSTRAINT "podcast_link_podcast_id_podcast_id_fk" FOREIGN KEY ("podcast_id") REFERENCES "public"."podcast"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "podcast_uploads" ADD CONSTRAINT "podcast_uploads_podcast_id_podcast_id_fk" FOREIGN KEY ("podcast_id") REFERENCES "public"."podcast"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qa_evidence" ADD CONSTRAINT "qa_evidence_qa_id_qa_pair_id_fk" FOREIGN KEY ("qa_id") REFERENCES "public"."qa_pair"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qa_pair" ADD CONSTRAINT "qa_pair_episode_id_episode_id_fk" FOREIGN KEY ("episode_id") REFERENCES "public"."episode"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qa_segment" ADD CONSTRAINT "qa_segment_qa_id_qa_pair_id_fk" FOREIGN KEY ("qa_id") REFERENCES "public"."qa_pair"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qa_segment" ADD CONSTRAINT "qa_segment_segment_id_segment_id_fk" FOREIGN KEY ("segment_id") REFERENCES "public"."segment"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "segment" ADD CONSTRAINT "segment_episode_id_episode_id_fk" FOREIGN KEY ("episode_id") REFERENCES "public"."episode"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "segment_quote" ADD CONSTRAINT "segment_quote_segment_id_segment_id_fk" FOREIGN KEY ("segment_id") REFERENCES "public"."segment"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "segment_topic" ADD CONSTRAINT "segment_topic_segment_id_segment_id_fk" FOREIGN KEY ("segment_id") REFERENCES "public"."segment"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "segment_topic" ADD CONSTRAINT "segment_topic_topic_id_topic_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."topic"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "category_slug_unique_idx" ON "category" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "episode_slug_unique_idx" ON "episode" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "episode_youtube_id_unique_idx" ON "episode" USING btree ("youtube_video_id");--> statement-breakpoint
CREATE INDEX "episode_podcast_idx" ON "episode" USING btree ("podcast_id");--> statement-breakpoint
CREATE INDEX "episode_published_at_idx" ON "episode" USING btree ("published_at");--> statement-breakpoint
CREATE UNIQUE INDEX "guest_slug_unique_idx" ON "guest" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "guest_name_idx" ON "guest" USING btree ("name");--> statement-breakpoint
CREATE INDEX "guest_appearance_published_idx" ON "guest_appearance" USING btree ("published_at");--> statement-breakpoint
CREATE UNIQUE INDEX "insight_slug_per_episode_idx" ON "insight" USING btree ("episode_id","slug");--> statement-breakpoint
CREATE INDEX "insight_episode_idx" ON "insight" USING btree ("episode_id");--> statement-breakpoint
CREATE UNIQUE INDEX "podcast_slug_unique_idx" ON "podcast" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "podcast_channel_idx" ON "podcast" USING btree ("youtube_channel_id");--> statement-breakpoint
CREATE UNIQUE INDEX "podcast_uploads_unique_video_per_podcast" ON "podcast_uploads" USING btree ("podcast_id","youtube_video_id");--> statement-breakpoint
CREATE INDEX "qa_pair_episode_idx" ON "qa_pair" USING btree ("episode_id");--> statement-breakpoint
CREATE UNIQUE INDEX "segment_slug_per_episode_idx" ON "segment" USING btree ("episode_id","slug");--> statement-breakpoint
CREATE INDEX "segment_episode_idx" ON "segment" USING btree ("episode_id");--> statement-breakpoint
CREATE UNIQUE INDEX "topic_slug_unique_idx" ON "topic" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "email_provider_unique_idx" ON "users" USING btree ("email","signin_provider");--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_status_unique_idx" ON "workflow_status" USING btree ("entity_type","entity_id","stage_key");--> statement-breakpoint
CREATE INDEX "workflow_status_entity_idx" ON "workflow_status" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "workflow_status_stage_idx" ON "workflow_status" USING btree ("stage_key","state");