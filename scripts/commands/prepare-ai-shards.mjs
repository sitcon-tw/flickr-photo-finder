import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const defaultTempRoot = "/tmp/ai-labeling-shards";
const defaultMaxPhotosPerShard = 20;

function printUsage() {
  console.log(`Usage:
  pnpm ai:shard:prepare -- --run-dir <dir>

Options:
  --run-dir <dir>                AI run directory containing manifest.json and photos.json.
  --output-dir <dir>             Shard workspace. Default: /tmp/ai-labeling-shards/<run-id>.
  --shards <number>              Exact shard count. Default: ceil(photo count / 20).
  --max-photos-per-shard <number>
                                  Max photos per shard when --shards is not provided. Default: 20.
  --help, -h                     Show this help.

This command writes shard inputs and worker prompts to a temporary workspace.
It does not write metadata-proposals.json or modify the AI run directory.`);
}

function parseArgs(argv) {
  const args = argv.slice(2).filter((arg) => arg !== "--");
  const options = {
    help: false,
    maxPhotosPerShard: defaultMaxPhotosPerShard,
    outputDir: "",
    runDir: "",
    shards: 0,
  };

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (arg === "--run-dir") {
      options.runDir = args[index + 1] ?? "";
      index += 1;
    } else if (arg === "--output-dir") {
      options.outputDir = args[index + 1] ?? "";
      index += 1;
    } else if (arg === "--shards") {
      options.shards = Number(args[index + 1] ?? "");
      index += 1;
    } else if (arg === "--max-photos-per-shard") {
      options.maxPhotosPerShard = Number(args[index + 1] ?? "");
      index += 1;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  if (!options.help) {
    if (!options.runDir) {
      throw new Error("--run-dir requires a path");
    }
    if (options.shards !== 0 && (!Number.isInteger(options.shards) || options.shards < 1)) {
      throw new Error("--shards must be a positive integer");
    }
    if (!Number.isInteger(options.maxPhotosPerShard) || options.maxPhotosPerShard < 1) {
      throw new Error("--max-photos-per-shard must be a positive integer");
    }
  }

  return options;
}

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    throw new Error(`Could not read ${path}: ${error.message}`, { cause: error });
  }
}

function formatShardId(index) {
  return String(index).padStart(2, "0");
}

function withAbsoluteImagePath(photo, runDir) {
  if (!photo.local_image_path) {
    return {
      ...photo,
      absolute_image_path: "",
    };
  }
  return {
    ...photo,
    absolute_image_path: resolve(runDir, photo.local_image_path),
  };
}

function renderWorkerPrompt({ auditPath, inputPath, outputPath, photoArtifactDir, runDir, shardCount, shardIndex }) {
  const shardName = `shard-${formatShardId(shardIndex)}`;
  return `# 搜尋級 AI 標記分片任務：${shardName}

你正在處理大型搜尋級 AI 標記 run 的其中一個分片。請先讀取 run 目錄中的 \`ai-labeling-prompt.md\`，並遵守同一份照片判讀規則與輸出欄位限制。這些候選值會直接影響 Finder 的搜尋召回與排序；它們不是隨手草稿。

- AI run 目錄：\`${runDir}\`
- 本分片輸入：\`${inputPath}\`
- 本分片逐張 artifact 目錄：\`${photoArtifactDir}\`
- 診斷用 shard output 路徑：\`${outputPath}\`（不要作為本次交付使用）
- 診斷用視覺稽核路徑：\`${auditPath}\`（不要作為本次交付使用）
- 分片序號：${shardIndex + 1} / ${shardCount}

重要限制：

- 你不是獨自操作整個 run；其他 worker 可能同時處理不同 shard。請把本 worker 的寫入範圍限制在本分片逐張 artifact 目錄，不要修改其他 shard artifact、root \`metadata-proposals.json\`、\`photos.json\` 或 run 目錄中的 review artifacts。
- 本 worker 只擁有 \`${photoArtifactDir}\`。若看到其他 worker 已產生或正在產生的檔案，不要覆蓋、修補或移除；需要協調時回報 parent agent。
- 不可以使用既有的 \`metadata-proposals.json\`、其他 run 的 proposal 或其他分片輸出作為本次標記依據。
- 只處理本分片輸入中的 \`items\`，不要替其他照片產生 proposal。
- 仍必須逐張打開圖片。若 \`absolute_image_path\` 有值，優先使用它；否則依 run prompt 使用 \`local_image_path\` 或 \`image_download_url\`。
- 禁止使用 contact sheet、montage、image grid、HTML gallery screenshot、縮圖拼貼或任何合成大圖作為判讀依據。縮圖總覽只能用於導航，不能用來決定欄位。
- 每張照片都必須以單張原圖或單張下載圖進行判讀。若你無法確認某張照片是以單圖檢視，請不要為該 \`photo_id\` 輸出 proposal，並在最終回報中列出。
- 看完每張照片後，先把該張結果寫成 \`${photoArtifactDir}/<photo_id>.json\`，再處理下一張。未寫入 artifact 的觀察視為不存在；不要把多張照片觀察累積在對話 context，等全部看完或 context compact 後再一次整理。
- 本次 shard 的唯一交付物是 per-photo artifact。不要手寫 \`${outputPath}\`，也不要手寫 \`${auditPath}\`；parent agent 會用 \`pnpm ai:shard:merge\` 從 artifacts 合併正式 proposal、visual audit 與 artifact manifest。
- 每個逐張 artifact 格式如下：

\`\`\`json
{
  "artifact_version": 1,
  "photo_id": "...",
  "inspection": {
      "image_path": "...",
      "inspection_mode": "single-image",
      "contact_sheet_used": false,
      "visual_evidence": {
        "subject": "本張主要主體與位置",
        "people_count_basis": "人數估計依據，無人也要寫無人依據",
        "scene_basis": "scene_tags 的可見依據，或說明沒有合適 scene tag",
        "search_details": ["可搜尋物件、動作、文字或空間關係"],
        "design_basis": "留白與裁切判斷依據，沒有也要寫為何沒有"
      }
  },
  "proposal_item": {
    "photo_id": "...",
    "fields": {
      "people_count": {
        "value": 1,
        "reason": "本張照片的人數依據。"
      }
    }
  }
}
\`\`\`

artifact 不是正式 Sheets 欄位，但 review 會用它判斷 worker 是否逐張看圖。若缺少 artifact、\`contact_sheet_used\` 不是 \`false\`、\`inspection_mode\` 不是 \`single-image\`，或 artifact 數與 shard input 不一致，parent agent 應視為不可直接採用。

若你是 Codex worker，開始與完成時請更新 shard execution log，並填入實際 session、model 與 reasoning effort：

\`\`\`bash
pnpm ai:shard:log -- --run-dir ${runDir} --shard ${formatShardId(shardIndex)} --agent-name <worker-name> --model-name <model-name> --reasoning-effort <medium|xhigh|unknown> --codex-session <worker-session-id> --mark-started
pnpm ai:shard:log -- --run-dir ${runDir} --shard ${formatShardId(shardIndex)} --reasoning-effort <medium|xhigh|unknown> --codex-session <worker-session-id> --mark-completed --validate-status passed
\`\`\`
`;
}

async function prepareAiShards(options) {
  const runDir = resolve(options.runDir);
  const [manifest, photos] = await Promise.all([
    readJson(join(runDir, "manifest.json")),
    readJson(join(runDir, "photos.json")),
  ]);

  if (!manifest.run_id) {
    throw new Error("manifest.json is missing run_id");
  }
  if (!Array.isArray(photos)) {
    throw new Error("photos.json must be an array");
  }
  if (options.shards && photos.length > 0 && options.shards > photos.length) {
    throw new Error("--shards must not be greater than the photo count");
  }

  const outputDir = resolve(options.outputDir || join(defaultTempRoot, manifest.run_id));
  const inputDir = join(outputDir, "inputs");
  const promptDir = join(outputDir, "worker-prompts");
  const proposalsDir = join(outputDir, "outputs");
  const photoArtifactRoot = join(outputDir, "photo-artifacts");
  const visualAuditDir = join(outputDir, "visual-audits");
  const mergedProposalPath = join(outputDir, "metadata-proposals.json");
  const shardManifestPath = join(outputDir, "shard-manifest.json");
  const shardExecutionLogPath = join(outputDir, "shard-execution-log.json");
  const shardCount = options.shards || Math.max(1, Math.ceil(photos.length / options.maxPhotosPerShard));

  await Promise.all([
    rm(inputDir, { force: true, recursive: true }),
    rm(promptDir, { force: true, recursive: true }),
    rm(proposalsDir, { force: true, recursive: true }),
    rm(photoArtifactRoot, { force: true, recursive: true }),
    rm(visualAuditDir, { force: true, recursive: true }),
    rm(mergedProposalPath, { force: true }),
    rm(shardManifestPath, { force: true }),
    rm(shardExecutionLogPath, { force: true }),
  ]);

  await Promise.all([
    mkdir(inputDir, { recursive: true }),
    mkdir(promptDir, { recursive: true }),
    mkdir(proposalsDir, { recursive: true }),
    mkdir(photoArtifactRoot, { recursive: true }),
    mkdir(visualAuditDir, { recursive: true }),
  ]);

  const shards = [];
  for (let index = 0; index < shardCount; index += 1) {
    const start = Math.floor((index * photos.length) / shardCount);
    const end = Math.floor(((index + 1) * photos.length) / shardCount);
    const shardId = formatShardId(index);
    const inputPath = join(inputDir, `shard-${shardId}-input.json`);
    const outputPath = join(proposalsDir, `shard-${shardId}-proposals.json`);
    const visualAuditPath = join(visualAuditDir, `shard-${shardId}-visual-audit.json`);
    const photoArtifactDir = join(photoArtifactRoot, `shard-${shardId}`);
    const workerPromptPath = join(promptDir, `shard-${shardId}.md`);
    const items = photos.slice(start, end).map((photo) => withAbsoluteImagePath(photo, runDir));

    const shardInput = {
      count: items.length,
      items,
      output_path: outputPath,
      photo_artifact_dir: photoArtifactDir,
      run_dir: runDir,
      run_id: manifest.run_id,
      shard: index,
      shard_count: shardCount,
      visual_audit_path: visualAuditPath,
    };

    await Promise.all([
      mkdir(photoArtifactDir, { recursive: true }),
      writeFile(inputPath, `${JSON.stringify(shardInput, null, 2)}\n`),
      writeFile(
        workerPromptPath,
        renderWorkerPrompt({
          auditPath: visualAuditPath,
          inputPath,
          outputPath,
          photoArtifactDir,
          runDir,
          shardCount,
          shardIndex: index,
        }),
      ),
    ]);

    shards.push({
      count: items.length,
      input_path: inputPath,
      output_path: outputPath,
      photo_artifact_dir: photoArtifactDir,
      shard: index,
      visual_audit_path: visualAuditPath,
      worker_prompt_path: workerPromptPath,
    });
  }

  const shardManifest = {
    created_at: new Date().toISOString(),
    max_photos_per_shard: options.maxPhotosPerShard,
    output_dir: outputDir,
    run_dir: runDir,
    run_id: manifest.run_id,
    shard_count: shardCount,
    shards,
    source_photo_count: photos.length,
  };
  await writeFile(shardManifestPath, `${JSON.stringify(shardManifest, null, 2)}\n`);
  const shardExecutionLog = {
    version: 1,
    created_at: new Date().toISOString(),
    run_dir: runDir,
    run_id: manifest.run_id,
    shard_dir: outputDir,
    shards: shards.map((shard) => ({
      agent_name: "",
      completed_at: "",
      codex_end_snapshot: null,
      codex_home: "",
      codex_session: "",
      codex_start_snapshot: null,
      codex_usage_delta: null,
      duration_ms: null,
      input_path: shard.input_path,
      model_name: "",
      notes: "",
      output_item_count: null,
      output_path: shard.output_path,
      photo_artifact_dir: shard.photo_artifact_dir,
      output_sha256: "",
      photo_count: shard.count,
      reasoning_effort: "",
      repair_count: 0,
      retry_count: 0,
      shard: shard.shard,
      started_at: "",
      status: "pending",
      validate_status: "unknown",
      visual_audit_path: shard.visual_audit_path,
      worker_prompt_path: shard.worker_prompt_path,
    })),
    source_photo_count: photos.length,
    updated_at: new Date().toISOString(),
  };
  await writeFile(shardExecutionLogPath, `${JSON.stringify(shardExecutionLog, null, 2)}\n`);

  return {
    inputDir,
    outputDir,
    proposalsDir,
    photoArtifactRoot,
    runId: manifest.run_id,
    shardCount,
    shardExecutionLogPath,
    shardManifestPath,
    sourcePhotoCount: photos.length,
    visualAuditDir,
  };
}

async function main() {
  const options = parseArgs(process.argv);
  if (options.help) {
    printUsage();
    return;
  }

  const result = await prepareAiShards(options);
  console.log(`AI shard workspace prepared: ${result.outputDir}`);
  console.log(`- run: ${result.runId}`);
  console.log(`- photos: ${result.sourcePhotoCount}`);
  console.log(`- shards: ${result.shardCount}`);
  console.log(`- inputs: ${result.inputDir}`);
  console.log(`- diagnostic outputs: ${result.proposalsDir}`);
  console.log(`- expected photo artifacts: ${result.photoArtifactRoot}`);
  console.log(`- diagnostic visual audits: ${result.visualAuditDir}`);
  console.log(`- shard manifest: ${result.shardManifestPath}`);
  console.log(`- execution log: ${result.shardExecutionLogPath}`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main();
  } catch (error) {
    console.error(`Could not prepare AI shards: ${error.message}`);
    process.exitCode = 1;
  }
}
