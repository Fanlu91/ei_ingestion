import fs from "node:fs/promises";
import path from "node:path";

interface ValidationError {
  filePath: string;
  message: string;
}

async function readDirRecursive(dirPath: string): Promise<string[]> {
  const entries = await fs.readdir(dirPath, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await readDirRecursive(fullPath)));
      continue;
    }
    if (entry.isFile() && entry.name.endsWith(".json")) {
      files.push(fullPath);
    }
  }
  return files;
}

async function collectJsonFiles(targets: string[]): Promise<string[]> {
  const files: string[] = [];
  for (const target of targets) {
    const absolute = path.resolve(target);
    let stats;
    try {
      stats = await fs.stat(absolute);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        console.warn(`[warn] Skipping missing path: ${target}`);
        continue;
      }
      throw error;
    }
    if (stats.isDirectory()) {
      files.push(...(await readDirRecursive(absolute)));
      continue;
    }
    if (stats.isFile()) {
      if (!absolute.endsWith(".json")) {
        console.warn(`[warn] Skipping non-JSON file: ${target}`);
        continue;
      }
      files.push(absolute);
      continue;
    }
    console.warn(`[warn] Skipping unsupported entry: ${target}`);
  }
  return files;
}

async function validateJsonFile(filePath: string): Promise<ValidationError | null> {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    JSON.parse(raw);
    return null;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { filePath, message };
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const targets = args.length > 0 ? args : ["processing/channel", "processing/guest"];
  const files = await collectJsonFiles(targets);
  if (files.length === 0) {
    console.log("[validate-json] No JSON files found for validation.");
    return;
  }

  console.log(`[validate-json] Validating ${files.length} JSON files...`);
  const failures: ValidationError[] = [];
  for (const filePath of files) {
    const error = await validateJsonFile(filePath);
    if (error) {
      failures.push(error);
      console.error(`[invalid] ${path.relative(process.cwd(), error.filePath)} -> ${error.message}`);
    }
  }

  if (failures.length > 0) {
    console.error(`[validate-json] Found ${failures.length} invalid JSON file(s).`);
    process.exitCode = 1;
    return;
  }

  console.log("[validate-json] All JSON files are valid.");
}

main().catch((error) => {
  console.error("[validate-json] Unexpected error:", error);
  process.exitCode = 1;
});
