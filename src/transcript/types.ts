export interface TranscriptSnippet {
  text: string;
  start: number;
  duration: number;
}

export interface TranscriptDocument {
  video_id: string;
  fetched_at: string;
  language: string;
  language_code: string;
  requested_languages: string[];
  transcript_type_requested: string;
  transcript_type_resolved: string;
  is_generated: boolean;
  preserve_formatting: boolean;
  translated_to: string | null;
  snippets: TranscriptSnippet[];
  source: string;
  notes?: string;
}
