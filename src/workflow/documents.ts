import type {
  EpisodeGuestIdentityProfile,
  EpisodeGuestInsight,
  EpisodeGuestLinks,
  EpisodeGuestSocialHandle,
  EpisodeLlmEvidence,
  EpisodeLlmInsight,
  EpisodeLlmMention,
  EpisodeLlmQaItem,
  EpisodeLlmStructuredData,
} from "../llm/shared";
import type { NormalizedYouTubeVideo, PlaylistEntry } from "../youtube/types";

export interface BasicEpisodeInfo {
  videoId: string;
  episodeSlug: string;
  capturedAt: string;
  channel: {
    id: string;
    title: string;
    slug: string;
  };
  playlistEntry: PlaylistEntry | null;
  video: NormalizedYouTubeVideo;
  paths: {
    videoMetadata: string;
    channelProfile: string | null;
    playlistSource: string | null;
  };
}

export interface EpisodeTranscriptRef {
  path: string;
  mergedPath?: string | null;
  languageCode?: string | null;
  snippetCount?: number | null;
}

export type EpisodeLlmInfo = EpisodeLlmStructuredData & {
  model?: string;
  generatedAt?: string;
  warnings?: string[];
  promptMetadata?: Record<string, unknown>;
};

export interface EpisodePageVideoStats {
  viewCount: number | null;
  likeCount: number | null;
  commentCount: number | null;
}

export interface EpisodePageVideoMetadata {
  title: string;
  description: string;
  youtubeUrl: string;
  thumbnailUrl: string | null;
  publishedAt: string | null;
  durationSeconds: number | null;
  channelTitle: string | null;
  tags: string[];
  stats: EpisodePageVideoStats;
}

export interface EpisodeQuoteEntry {
  speaker: string | null;
  text: string | null;
  at: number | null;
  timestamp: string | null;
  sectionId: string | null;
  sectionLabel: string | null;
}

export interface EpisodePageGuestSummary {
  slug: string;
  name: string | null;
  displayTitle: string | null;
  summary: string | null;
  identity: EpisodeGuestIdentityProfile | null;
  links: EpisodeGuestLinks | null;
  references: {
    wikipediaUrl: string | null;
    wikidataId: string | null;
    knowledgeGraphId: string | null;
  };
  appearanceCount: number;
}

export interface GuestPageSocialProfile {
  handle?: string | null;
  url: string | null;
}

export interface GuestPageAppearance {
  episodeId: string;
  episodeSlug: string | null;
  channelSlug: string | null;
  publishedAt: string | null;
}

export interface EpisodePageSection {
  id: string;
  label: string;
  description: string;
  tags: string[];
  keywords: string[];
  startSeconds: number;
  startTime: string;
  endSeconds: number | null;
  endTime: string | null;
  durationSeconds: number | null;
  quotes: EpisodeQuoteEntry[];
}

export interface EpisodePageSummary {
  tldr: string;
  keywords: string[];
}

export interface EpisodePageQa {
  question: string;
  answer: string;
  refs: string[];
  evidence: EpisodeLlmEvidence[];
}

export interface EpisodePageSourceFiles {
  basicInfo: string;
  llmInfo: string;
  transcriptRaw: string | null;
  transcriptMerged: string | null;
  guestPages: string[];
}

export interface EpisodePageReferences {
  transcript: EpisodeTranscriptRef | null;
  sourceFiles: EpisodePageSourceFiles;
}

export interface EpisodePageDocument {
  video: EpisodePageVideoMetadata;
  summary: EpisodePageSummary;
  sections: EpisodePageSection[];
  insights: EpisodeLlmInsight[];
  qas: EpisodePageQa[];
  mentions: EpisodeLlmMention[];
  guests: EpisodePageGuestSummary[];
  quotes: EpisodeQuoteEntry[];
  references: EpisodePageReferences;
}

export interface GuestLlmInfoDocument {
  slug: string;
  generatedAt: string;
  model: string;
  insight: EpisodeGuestInsight;
  warnings: string[];
  source: {
    videoId: string;
    episodeSlug: string;
    descriptionSnippet: string | null;
  };
}

export interface GuestWebInfoDocument {
  slug: string;
  query: string;
  fetchedAt: string;
  knowledgeGraph: unknown;
  wikipedia: unknown;
  sameAsDetails: unknown;
  wikidataId: string | null;
  wikidata: unknown;
}

export interface GuestPageReferences {
  wikipediaUrl: string | null;
  wikipediaTitle: string | null;
  wikipediaExtract: string | null;
  wikidataId: string | null;
  knowledgeGraphId: string | null;
  knowledgeGraphTitle: string | null;
  knowledgeGraphDescription: string | null;
  sameAs: string[];
}

export interface GuestPageDocument {
  slug: string;
  preparedAt: string;
  name: string | null;
  displayTitle: string | null;
  summary: string | null;
  identity: EpisodeGuestIdentityProfile | null;
  links: EpisodeGuestLinks;
  socials: Record<string, GuestPageSocialProfile>;
  websites: string[];
  references: GuestPageReferences;
  appearances: GuestPageAppearance[];
  appearanceCount: number;
  sources: {
    guestInfoFromLlm: string;
    webInfo: string | null;
  };
}
