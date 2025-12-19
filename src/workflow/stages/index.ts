import type { StageRunner } from "./base";
import { runChannelSetupStage } from "./channel-setup";
import { runEpisodeListStage } from "./episode-list";
import { runEpisodeBootstrapStage } from "./episode-bootstrap";
import { runGuestEnrichmentStage } from "./guest-enrichment";
import { runEpisodeEnrichmentStage } from "./episode-enrichment";
import { runPresentationStage } from "./presentation-prep";

export const STAGE_RUNNERS: Record<string, StageRunner> = {
  channelSetup: runChannelSetupStage,
  episodeList: runEpisodeListStage,
  episodeBootstrap: runEpisodeBootstrapStage,
  guestEnrichment: runGuestEnrichmentStage,
  episodeEnrichment: runEpisodeEnrichmentStage,
  presentationPrep: runPresentationStage,
};
