import { sql } from "drizzle-orm";

import { db } from "../../src/db";
import { workflowStatus } from "../../src/db/schema";
import type { StageState } from "./types";

export type WorkflowEntityType = "channel" | "episode" | "guest";

export interface StageStatusDbInput {
  entityType: WorkflowEntityType;
  entityId: string;
  stageKey: string;
  state: StageState;
  note?: string;
  outputPath?: string | string[];
}

export async function recordStageStatus(input: StageStatusDbInput): Promise<void> {
  const database = db();
  await database
    .insert(workflowStatus)
    .values({
      entity_type: input.entityType,
      entity_id: input.entityId,
      stage_key: input.stageKey,
      state: input.state,
      note: input.note ?? null,
      output: input.outputPath ?? null,
      updated_at: new Date(),
    })
    .onConflictDoUpdate({
      target: workflowStatus.workflow_status_unique_idx,
      set: {
        state: sql`excluded.state`,
        note: sql`excluded.note`,
        output: sql`excluded.output`,
        updated_at: sql`excluded.updated_at`,
      },
    });
}

export async function recordStageStatusSafe(input: StageStatusDbInput): Promise<void> {
  try {
    await recordStageStatus(input);
  } catch {
    // Swallow DB errors to avoid breaking workflow runs; these can be retried later.
  }
}
