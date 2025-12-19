CREATE TABLE "workflow_channel" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" varchar(255) NOT NULL,
	"youtube_channel_id" varchar(255) NOT NULL,
	"title" text NOT NULL,
	"descriptor" text NOT NULL,
	"uploads_playlist_id" varchar(255),
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "workflow_channel_slug_unique_idx" UNIQUE("slug")
);
--> statement-breakpoint
CREATE INDEX "workflow_channel_youtube_idx" ON "workflow_channel" ("youtube_channel_id");
--> statement-breakpoint
CREATE TABLE "workflow_episode" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"channel_id" uuid NOT NULL,
	"channel_slug" varchar(255) NOT NULL,
	"youtube_video_id" varchar(64) NOT NULL,
	"slug" varchar(255) NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"published_at" timestamp with time zone,
	"playlist_position" integer,
	"playlist_updated_at" timestamp with time zone,
	"guest_slugs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"last_touched_at" timestamp with time zone DEFAULT now(),
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "workflow_episode_channel_id_workflow_channel_id_fk" FOREIGN KEY ("channel_id") REFERENCES "workflow_channel"("id") ON DELETE cascade,
	CONSTRAINT "workflow_episode_video_unique_idx" UNIQUE("youtube_video_id")
);
--> statement-breakpoint
CREATE INDEX "workflow_episode_channel_idx" ON "workflow_episode" ("channel_id");
--> statement-breakpoint
CREATE INDEX "workflow_episode_channel_slug_idx" ON "workflow_episode" ("channel_slug");
--> statement-breakpoint
CREATE TABLE "workflow_guest" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" varchar(255) NOT NULL,
	"name" text,
	"source_episode_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "workflow_guest_slug_unique_idx" UNIQUE("slug")
);
