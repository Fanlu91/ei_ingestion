import { summarizeTracker, renderSummaryLines } from "./summary";
import { loadTracker } from "./tracker";

async function main() {
  const tracker = await loadTracker();
  const summary = summarizeTracker(tracker);
  renderSummaryLines(summary).forEach((line) => console.log(line));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
