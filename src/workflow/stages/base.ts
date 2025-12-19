import type { Logger } from "../../logger";
import type { WorkflowStageKey, WorkflowTracker } from "../types";

export interface StageCommandOptions {
  stage: WorkflowStageKey;
  channels: string[];
  videos: string[];
  guests: string[];
  limit?: number;
  force: boolean;
  manualLlm: boolean;
  listOnly: boolean;
  filters: {
    after?: string;
    before?: string;
    match?: string;
  };
}

export interface StageExecutionContext {
  tracker: WorkflowTracker;
  options: StageCommandOptions;
  logger: Logger;
}

export interface StageResult {
  processed: number;
  skipped: number;
  pending: number;
  stats?: Record<string, unknown>;
}

export type StageRunner = (ctx: StageExecutionContext) => Promise<StageResult>;
