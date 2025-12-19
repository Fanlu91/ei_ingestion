export interface WikidataSearchResult {
  id: string;
  label: string | null;
  description: string | null;
  aliases: string[];
}

export interface WikidataEntity {
  id: string;
  label: string | null;
  description: string | null;
  aliases: string[];
  occupations: string[];
  youtubeChannels: string[];
  twitterHandles: string[];
  instagramHandles: string[];
  websites: string[];
  imageFileName: string | null;
  birthDate: string | null;
  deathDate: string | null;
}
