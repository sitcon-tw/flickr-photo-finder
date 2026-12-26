import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  buildAdoptionReadiness,
  buildArtifactCheckpointRows,
  buildShardFieldCoverageRows,
  buildReviewNotes,
  peopleCountSpikeRows,
  peopleCountStats,
  reasonReuseRows,
  sceneReviewPackageRows,
} from "../scripts/commands/review-ai-run.mjs";
import { mergePhotoArtifacts } from "../scripts/commands/merge-ai-photo-artifacts.mjs";
import { mergeAiShards } from "../scripts/commands/merge-ai-shards.mjs";
import { buildPlan } from "../scripts/commands/plan-ai-updates.mjs";
import { updateShardLog } from "../scripts/commands/log-ai-shard.mjs";
import { inspectBulkStatus, summarizeExecutionLog } from "../scripts/commands/status-ai-bulk-run.mjs";
import {
  designMetadataQualityWarningsForItem,
  validateAiProposals,
  visualDescriptionQualityWarningsForItem,
} from "../scripts/commands/validate-ai-proposals.mjs";
import { renderAiLabelingPrompt } from "../scripts/lib/ai/ai-labeling-prompt.mjs";
import { codexMetricsHealth } from "../scripts/lib/ai/codex-run-metrics.mjs";
import {
  buildPeopleCountPairSummary,
  peopleCountDistribution,
  runQualityStatus,
} from "../scripts/commands/build-ai-report.mjs";

function item(photoId, fields) {
  return { fields, photo_id: photoId };
}

function peopleItem(photoId, count, reason = "畫面中可見多人坐在桌邊。") {
  return item(photoId, {
    people_count: {
      reason,
      value: count,
    },
  });
}

describe("AI bulk quality guards", () => {
  it("summarizes people_count distribution and detects run-level middle-value spikes", () => {
    const items = [
      ...Array.from({ length: 40 }, (_, index) => peopleItem(`p5-${index}`, 5)),
      ...Array.from({ length: 160 }, (_, index) => peopleItem(`p1-${index}`, index % 20)),
    ];
    const rows = peopleCountSpikeRows(items, [], new Map());
    const stats = peopleCountStats(items);

    assert.equal(stats.count, 200);
    assert.equal(stats.topValues[0].value, 5);
    assert.ok(rows.some((row) => row[0] === "run" && row[3] === 5 && row[4] === 48));
  });

  it("detects album-level people_count concentration", () => {
    const items = [
      ...Array.from({ length: 18 }, (_, index) => peopleItem(`a-${index}`, 5)),
      ...Array.from({ length: 4 }, (_, index) => peopleItem(`b-${index}`, index + 1)),
    ];
    const photos = items.map((entry) => ({
      album_title: "集中相簿",
      photo_id: entry.photo_id,
    }));
    const rows = peopleCountSpikeRows(items, photos, new Map());

    assert.ok(rows.some((row) => row[0] === "album" && row[1] === "集中相簿" && row[3] === 5));
  });

  it("reports reason reuse by field", () => {
    const items = Array.from({ length: 8 }, (_, index) => peopleItem(`same-${index}`, 5, "畫面中可見約五人合照。"));
    const rows = reasonReuseRows(items);
    const peopleRow = rows.find((row) => String(row[0]).includes("people_count"));

    assert.ok(peopleRow);
    assert.equal(peopleRow[1], 8);
    assert.equal(peopleRow[2], 1);
    assert.equal(peopleRow[3], 8);
  });

  it("does not emit obsolete public status notes for child or identifiable-detail text", () => {
    const notes = buildReviewNotes([
      item("child-scene", {
        scene_tags: {
          reason: "畫面中可見小朋友在桌邊操作紙張。",
          value: ["兒童", "工作坊"],
        },
        visual_description: {
          reason: "描述本張照片中的桌面操作。",
          value: "小朋友坐在桌邊看紙張，旁邊有大人低頭協助。",
        },
      }),
    ]);
    const text = notes.join("\n");

    assert.doesNotMatch(text, /公開使用|public-use|可識別細節/);
  });

  it("builds scene review packages from scene tag co-occurrence", () => {
    const rows = sceneReviewPackageRows([
      item("speaker-screen", {
        scene_tags: {
          reason: "畫面中可見講者站在投影螢幕旁。",
          value: ["螢幕", "講者"],
        },
      }),
    ]);

    assert.deepEqual(rows[0].slice(0, 3), ["螢幕 + 講者", 1, "speaker-screen"]);
  });

  it("keeps design metadata warnings focused on layout support", () => {
    const warnings = designMetadataQualityWarningsForItem(
      item("banner", {
        has_negative_space: {
          reason: "畫面左側有大片牆面。",
          value: true,
        },
        recommended_uses: {
          reason: "畫面適合網站橫幅。",
          value: ["網站橫幅"],
        },
        visual_description: {
          reason: "描述畫面構圖。",
          value: "講者站在右側投影幕旁，左側牆面留有大片空白。",
        },
      }),
    );

    assert.ok(warnings.some((warning) => warning.kind === "website-banner-missing-layout-support"));
  });

  it("flags generic visual descriptions for review", () => {
    const warnings = visualDescriptionQualityWarningsForItem(
      item("generic-description", {
        visual_description: {
          reason: "描述畫面。",
          value: "多名參與者在活動現場互動交流，畫面呈現交流情境。",
        },
      }),
    );

    assert.ok(warnings.some((warning) => warning.kind === "generic-human-interaction"));
    assert.ok(warnings.some((warning) => warning.kind === "generic-frame-language"));
  });

  it("flags visual descriptions that put search terms in negated context", () => {
    const warnings = visualDescriptionQualityWarningsForItem(
      item("negated-description", {
        visual_description: {
          reason: "描述畫面。",
          value: "遠景人群背對鏡頭，沒有清楚人物臉部，右側牆面旁有投影幕。",
        },
      }),
    );

    assert.ok(warnings.some((warning) => warning.kind === "search-negation-risk"));
  });

  it("marks low scene_tags shard coverage as an adoption blocker", () => {
    const items = Array.from({ length: 20 }, (_, index) =>
      item(`scene-missing-${index}`, {
        visual_description: {
          reason: "描述畫面。",
          value: `桌上有筆電與投影幕文字，右側人物正在操作手機 ${index}`,
        },
      }),
    );
    const shardMap = new Map(items.map((entry) => [entry.photo_id, "shard-001"]));
    const shardFieldRows = buildShardFieldCoverageRows(items, shardMap);
    const readiness = buildAdoptionReadiness({
      items,
      metricsHealth: { message: "test", status: "attributable" },
      shardFieldCoverageRows: shardFieldRows,
    });

    assert.ok(shardFieldRows.some((row) => row[0] === "shard-001" && String(row[6]).startsWith("blocker:")));
    assert.equal(readiness.status, "blocked");
  });

  it("keeps mechanical orientation reason reuse out of high-risk reason QA", () => {
    const items = Array.from({ length: 8 }, (_, index) =>
      item(`orientation-${index}`, {
        orientation: {
          reason: "照片寬度大於高度。",
          value: "landscape",
        },
      }),
    );

    assert.equal(reasonReuseRows(items).length, 0);
  });

  it("reports Codex metric phases without token deltas as not attributable", () => {
    const health = codexMetricsHealth({
      phases: [
        {
          completed_at: "2026-05-20T00:00:00.000Z",
          usage_delta: null,
        },
      ],
    });

    assert.equal(health.status, "not-attributable");
  });

  it("summarizes shard model, effort, duration, and Codex session coverage", () => {
    const summary = summarizeExecutionLog({
      shards: [
        {
          codex_session: "worker-session",
          duration_ms: 120000,
          model_name: "gpt-5.5",
          reasoning_effort: "xhigh",
          status: "completed",
          validate_status: "passed",
        },
        {
          duration_ms: null,
          model_name: "gpt-5.5",
          reasoning_effort: "medium",
          status: "running",
          validate_status: "unknown",
        },
      ],
    });

    assert.equal(summary.codex_session_shards, 1);
    assert.equal(summary.duration_logged_shards, 1);
    assert.equal(summary.duration_ms_total, 120000);
    assert.deepEqual(summary.model_name_counts, { "gpt-5.5": 2 });
    assert.deepEqual(summary.reasoning_effort_counts, { medium: 1, xhigh: 1 });
  });

  it("treats shard inputs without manifests or artifacts as missing checkpoints", async () => {
    const root = await mkdtemp(join(tmpdir(), "ai-bulk-status-missing-artifacts-"));
    const runDir = join(root, "run");
    const shardDir = join(root, "shards");
    await mkdir(join(shardDir, "inputs"), { recursive: true });
    await mkdir(runDir, { recursive: true });
    await writeFile(join(runDir, "manifest.json"), `${JSON.stringify({ run_id: "missing-artifacts-status-test" })}\n`);
    await writeFile(
      join(runDir, "photos.json"),
      `${JSON.stringify([{ photo_id: "status-1" }, { photo_id: "status-2" }])}\n`,
    );
    await writeFile(join(shardDir, "inputs", "shard-00-input.json"), `${JSON.stringify({ count: 2, items: [] })}\n`);

    const status = await inspectBulkStatus({ runDir, shardDir });

    assert.equal(status.shard_manifest_exists, false);
    assert.equal(status.input_shards, 1);
    assert.equal(status.expected_photo_artifacts, 2);
    assert.equal(status.missing_photo_artifacts, 2);
  });

  it("writes shard reasoning effort into the execution log", async () => {
    const root = await mkdtemp(join(tmpdir(), "ai-shard-log-"));
    const runDir = join(root, "run");
    const shardDir = join(root, "shards");
    await mkdir(runDir, { recursive: true });
    await mkdir(shardDir, { recursive: true });
    await writeFile(join(runDir, "manifest.json"), `${JSON.stringify({ run_id: "test-run" })}\n`);
    await writeFile(
      join(shardDir, "shard-execution-log.json"),
      `${JSON.stringify(
        {
          run_id: "test-run",
          shards: [
            {
              agent_name: "",
              completed_at: "",
              codex_end_snapshot: null,
              codex_home: "",
              codex_session: "",
              codex_start_snapshot: null,
              codex_usage_delta: null,
              duration_ms: null,
              input_path: "",
              model_name: "",
              notes: "",
              reasoning_effort: "",
              repair_count: 0,
              retry_count: 0,
              shard: 0,
              started_at: "",
              status: "pending",
              validate_status: "unknown",
            },
          ],
        },
        null,
        2,
      )}\n`,
    );

    await updateShardLog({
      addRepair: false,
      addRetry: false,
      agentName: "worker-0",
      codexHome: "",
      codexSession: "",
      completedAt: "",
      durationMs: null,
      markCompleted: false,
      markStarted: true,
      modelName: "gpt-5.5",
      notes: null,
      reasoningEffort: "medium",
      repairCount: null,
      retryCount: null,
      runDir,
      shard: "00",
      shardDir,
      startedAt: "",
      status: "",
      validateStatus: "",
    });

    const log = JSON.parse(await readFile(join(shardDir, "shard-execution-log.json"), "utf8"));
    assert.equal(log.shards[0].reasoning_effort, "medium");
    assert.equal(log.shards[0].status, "running");
  });

  it("includes the parent Codex session placeholder in generated review commands", () => {
    const prompt = renderAiLabelingPrompt("tmp/ai-runs/example");

    assert.match(prompt, /pnpm ai:artifacts:merge -- --run-dir tmp\/ai-runs\/example/);
    assert.match(prompt, /pnpm ai:review -- --run-dir tmp\/ai-runs\/example --codex-session <parent-session-id>/);
    assert.match(prompt, /worker 輸出 shard 前必須自查本 shard 的 `scene_tags`/);
    assert.match(prompt, /避免在 `visual_description` 用否定句承載高價值搜尋詞/);
    assert.match(prompt, /`safe_crop` 和 `has_negative_space` 不是同一件事/);
  });

  it("merges per-photo artifacts and records checkpoint provenance", async () => {
    const root = await mkdtemp(join(tmpdir(), "ai-photo-artifacts-"));
    const runDir = join(root, "run");
    const artifactDir = join(runDir, "photo-artifacts");
    await mkdir(artifactDir, { recursive: true });
    const photos = [
      { photo_id: "artifact-1", recommended_uses: "活動回顧" },
      { photo_id: "artifact-2", recommended_uses: "" },
    ];
    await writeFile(
      join(runDir, "manifest.json"),
      `${JSON.stringify({ image_size: "large-1024", run_id: "artifact-test" })}\n`,
    );
    await writeFile(join(runDir, "photos.json"), `${JSON.stringify(photos)}\n`);
    for (const photo of photos) {
      await writeFile(
        join(artifactDir, `${photo.photo_id}.json`),
        `${JSON.stringify(
          {
            artifact_version: 1,
            photo_id: photo.photo_id,
            inspection: {
              contact_sheet_used: false,
              image_path: `images/${photo.photo_id}.jpg`,
              inspection_mode: "single-image",
              visual_evidence: {
                design_basis: "人物位於中央，背景沒有乾淨留白。",
                people_count_basis: "畫面中央可辨識一人。",
                scene_basis: "單人站在舞台旁，符合講者線索。",
                search_details: ["舞台", "麥克風"],
                subject: "主要主體是中央人物。",
              },
            },
            proposal_item: {
              photo_id: photo.photo_id,
              fields: {
                people_count: {
                  reason: "畫面中央可辨識一人。",
                  value: 1,
                },
                subject_type: {
                  reason: "主要主體是中央人物。",
                  value: "people",
                },
                orientation: {
                  reason: "照片為橫式構圖。",
                  value: "landscape",
                },
                has_negative_space: {
                  reason: "人物和背景元素填滿畫面，沒有乾淨可放字區。",
                  value: false,
                },
                visual_description: {
                  reason: "描述本張照片的舞台與人物線索。",
                  value: `中央人物站在舞台旁拿著麥克風，背景可見活動牆面 ${photo.photo_id}`,
                },
                curation_status: {
                  reason: "本張照片已完成單張 artifact 標記。",
                  value: "ai_labeled",
                },
              },
            },
          },
          null,
          2,
        )}\n`,
      );
    }

    const merge = await mergePhotoArtifacts({ artifactDir, runDir });
    const proposalText = await readFile(join(runDir, "metadata-proposals.json"), "utf8");
    const checkpointRows = await buildArtifactCheckpointRows({
      photos,
      proposalText,
      proposalsPath: join(runDir, "metadata-proposals.json"),
      runDir,
      shardVisualAuditRows: [],
    });

    assert.equal(merge.artifactCount, 2);
    assert.equal(checkpointRows[0][2], 2);
    assert.equal(checkpointRows[0][4], "");
  });

  it("blocks direct root proposals without per-photo checkpoint manifest", async () => {
    const root = await mkdtemp(join(tmpdir(), "ai-missing-artifact-manifest-"));
    const runDir = join(root, "run");
    await mkdir(runDir, { recursive: true });
    const photos = [{ photo_id: "missing-checkpoint" }];
    const proposalText = `${JSON.stringify({
      created_at: "2026-06-12T00:00:00.000Z",
      items: [{ fields: { people_count: { reason: "畫面中可辨識一人。", value: 1 } }, photo_id: "missing-checkpoint" }],
      producer: { name: "test", type: "ai" },
      proposal_version: 1,
      run_id: "missing-checkpoint-test",
    })}\n`;
    await writeFile(join(runDir, "manifest.json"), `${JSON.stringify({ run_id: "missing-checkpoint-test" })}\n`);
    await writeFile(join(runDir, "photos.json"), `${JSON.stringify(photos)}\n`);
    await writeFile(join(runDir, "metadata-proposals.json"), proposalText);

    const checkpointRows = await buildArtifactCheckpointRows({
      photos,
      proposalText,
      proposalsPath: join(runDir, "metadata-proposals.json"),
      runDir,
      shardVisualAuditRows: [],
    });
    const readiness = buildAdoptionReadiness({ artifactCheckpointRows: checkpointRows });

    assert.match(checkpointRows[0][4], /^blocker:/);
    assert.equal(readiness.status, "blocked");
  });

  it("blocks sharded proposals without per-photo checkpoint manifest", async () => {
    const root = await mkdtemp(join(tmpdir(), "ai-shard-missing-artifact-manifest-"));
    const runDir = join(root, "run");
    const shardDir = join(root, "shards");
    await mkdir(runDir, { recursive: true });
    await mkdir(join(shardDir, "visual-audits"), { recursive: true });
    const photos = [{ photo_id: "missing-shard-checkpoint" }];
    const proposalText = `${JSON.stringify({
      created_at: "2026-06-12T00:00:00.000Z",
      items: [
        { fields: { people_count: { reason: "畫面中可辨識一人。", value: 1 } }, photo_id: "missing-shard-checkpoint" },
      ],
      producer: { name: "test", type: "ai" },
      proposal_version: 1,
      run_id: "missing-shard-checkpoint-test",
    })}\n`;
    await writeFile(join(runDir, "manifest.json"), `${JSON.stringify({ run_id: "missing-shard-checkpoint-test" })}\n`);
    await writeFile(join(runDir, "photos.json"), `${JSON.stringify(photos)}\n`);
    await writeFile(join(shardDir, "metadata-proposals.json"), proposalText);

    const checkpointRows = await buildArtifactCheckpointRows({
      photos,
      proposalText,
      proposalsPath: join(shardDir, "metadata-proposals.json"),
      runDir,
    });
    const readiness = buildAdoptionReadiness({ artifactCheckpointRows: checkpointRows });

    assert.match(checkpointRows[0][4], /^blocker:/);
    assert.equal(readiness.status, "blocked");
  });

  it("merges sharded per-photo artifacts instead of legacy shard outputs", async () => {
    const root = await mkdtemp(join(tmpdir(), "ai-shard-photo-artifacts-"));
    const runDir = join(root, "run");
    const shardDir = join(root, "shards");
    const artifactDir = join(shardDir, "photo-artifacts", "shard-00");
    await mkdir(runDir, { recursive: true });
    await mkdir(artifactDir, { recursive: true });
    const photos = [{ photo_id: "shard-artifact-1" }];
    await writeFile(
      join(runDir, "manifest.json"),
      `${JSON.stringify({ image_size: "large-1024", run_id: "shard-artifact-test" })}\n`,
    );
    await writeFile(join(runDir, "photos.json"), `${JSON.stringify(photos)}\n`);
    await writeFile(
      join(shardDir, "shard-manifest.json"),
      `${JSON.stringify({
        run_id: "shard-artifact-test",
        shards: [
          {
            count: 1,
            input_path: join(shardDir, "inputs", "shard-00-input.json"),
            output_path: join(shardDir, "outputs", "shard-00-proposals.json"),
            photo_artifact_dir: artifactDir,
            shard: 0,
            visual_audit_path: join(shardDir, "visual-audits", "shard-00-visual-audit.json"),
          },
        ],
      })}\n`,
    );
    await writeFile(
      join(artifactDir, "shard-artifact-1.json"),
      `${JSON.stringify(
        {
          artifact_version: 1,
          photo_id: "shard-artifact-1",
          inspection: {
            contact_sheet_used: false,
            image_path: "images/shard-artifact-1.jpg",
            inspection_mode: "single-image",
            visual_evidence: {
              design_basis: "人物位於中央，沒有乾淨留白。",
              people_count_basis: "畫面中央可辨識一人。",
              scene_basis: "單人站在舞台旁，符合講者線索。",
              search_details: ["舞台", "麥克風"],
              subject: "主要主體是中央人物。",
            },
          },
          proposal_item: {
            photo_id: "shard-artifact-1",
            fields: {
              people_count: {
                reason: "畫面中央可辨識一人。",
                value: 1,
              },
              subject_type: {
                reason: "主要主體是中央人物。",
                value: "people",
              },
              orientation: {
                reason: "照片為橫式構圖。",
                value: "landscape",
              },
              has_negative_space: {
                reason: "人物和背景元素填滿畫面，沒有乾淨可放字區。",
                value: false,
              },
              visual_description: {
                reason: "描述本張照片的舞台與人物線索。",
                value: "中央人物站在舞台旁拿著麥克風，背景可見活動牆面 shard artifact",
              },
              curation_status: {
                reason: "本張照片已完成單張 artifact 標記。",
                value: "ai_labeled",
              },
            },
          },
        },
        null,
        2,
      )}\n`,
    );

    const result = await mergeAiShards({ runDir, shardDir });
    const merged = JSON.parse(await readFile(join(shardDir, "metadata-proposals.json"), "utf8"));
    const manifest = JSON.parse(await readFile(join(shardDir, "artifact-manifest.json"), "utf8"));

    assert.equal(result.artifactCount, 1);
    assert.equal(merged.items.length, 1);
    assert.equal(manifest.generated_by, "ai:artifacts:merge");
  });

  it("clears omitted optional fields in fresh relabel plans", async () => {
    const root = await mkdtemp(join(tmpdir(), "ai-fresh-relabel-plan-"));
    const runDir = join(root, "run");
    await mkdir(runDir, { recursive: true });
    const photos = [
      {
        photo_id: "fresh-1",
        photo_url: "https://www.flickr.com/photos/sitcon/fresh-1",
        recommended_uses: "活動回顧;社群貼文",
      },
    ];
    const proposals = {
      created_at: "2026-06-12T00:00:00.000Z",
      items: [
        {
          photo_id: "fresh-1",
          fields: {
            people_count: {
              reason: "畫面中可辨識一人。",
              value: 1,
            },
          },
        },
      ],
      producer: { name: "test", type: "ai" },
      proposal_version: 1,
      run_id: "fresh-relabel-test",
    };
    await writeFile(
      join(runDir, "manifest.json"),
      `${JSON.stringify({ image_size: "large-1024", run_id: "fresh-relabel-test" })}\n`,
    );
    await writeFile(join(runDir, "photos.json"), `${JSON.stringify(photos)}\n`);
    await writeFile(join(runDir, "metadata-proposals.json"), `${JSON.stringify(proposals)}\n`);

    const plan = await buildPlan({
      csvOutputPath: join(runDir, "metadata-update-plan.csv"),
      freshRelabel: true,
      includeUnchanged: false,
      jsonOutputPath: join(runDir, "metadata-update-plan.json"),
      proposalsPath: join(runDir, "metadata-proposals.json"),
      runDir,
    });

    assert.ok(plan.fresh_relabel);
    assert.ok(
      plan.updates.some(
        (update) =>
          update.photo_id === "fresh-1" &&
          update.field === "recommended_uses" &&
          update.current_value === "活動回顧;社群貼文" &&
          update.proposed_value === "",
      ),
    );
  });

  it("validates large visual_description batches without all-pairs duplicate scans", async () => {
    const root = await mkdtemp(join(tmpdir(), "ai-validate-large-descriptions-"));
    const runDir = join(root, "run");
    await mkdir(runDir, { recursive: true });
    const photos = Array.from({ length: 240 }, (_, index) => ({ photo_id: `large-desc-${index}` }));
    const proposals = {
      created_at: "2026-05-20T00:00:00.000Z",
      items: photos.map((photo, index) =>
        item(photo.photo_id, {
          visual_description: {
            reason: "描述桌面操作與投影幕文字。",
            value: `左側桌上有筆電與投影幕文字，右側人物 ${String(index).padStart(3, "0")} 正在操作手機並看向桌面`,
          },
        }),
      ),
      producer: {
        name: "test",
        type: "ai",
      },
      proposal_version: 1,
      run_id: "large-description-test",
    };
    await writeFile(join(runDir, "manifest.json"), `${JSON.stringify({ run_id: "large-description-test" })}\n`);
    await writeFile(join(runDir, "photos.json"), `${JSON.stringify(photos)}\n`);
    await writeFile(join(runDir, "metadata-proposals.json"), `${JSON.stringify(proposals)}\n`);

    const result = await validateAiProposals({ proposalsPath: join(runDir, "metadata-proposals.json"), runDir });

    assert.equal(result.itemCount, 240);
    assert.ok(result.warnings.some((warning) => warning.includes("large similar description bucket")));
  });

  it("flags people_count spike distribution for reports", () => {
    const items = [
      ...Array.from({ length: 40 }, (_, index) => peopleItem(`p5-${index}`, 5)),
      ...Array.from({ length: 160 }, (_, index) => peopleItem(`p1-${index}`, index % 20)),
    ];
    const distribution = peopleCountDistribution(items);

    assert.ok(distribution.spike_values.some((entry) => entry.value === 5));
  });

  it("summarizes paired people_count deltas across runs", () => {
    const photos = [
      {
        attempts: [{ fields: { people_count: { value: 5 } } }, { fields: { people_count: { value: 25 } } }],
        photo_id: "delta",
      },
      {
        attempts: [{ fields: { people_count: { value: 3 } } }, { fields: { people_count: { value: 3 } } }],
        photo_id: "same",
      },
    ];

    const summary = buildPeopleCountPairSummary(photos, ["first", "second"]);

    assert.equal(summary.paired_count, 2);
    assert.equal(summary.exact_match_count, 1);
    assert.equal(summary.large_delta_count, 1);
    assert.equal(summary.extreme_delta_count, 1);
    assert.equal(summary.top_deltas[0].photo_id, "delta");
  });

  it("classifies run quality status for comparison reports", () => {
    assert.equal(
      runQualityStatus({ isReviewSummaryStale: false, validation: { status: "invalid", warning_count: 0 } }),
      "invalid",
    );
    assert.equal(
      runQualityStatus({ isReviewSummaryStale: true, validation: { status: "valid", warning_count: 0 } }),
      "stale-review",
    );
    assert.equal(
      runQualityStatus({ isReviewSummaryStale: false, validation: { status: "valid", warning_count: 3 } }),
      "valid-with-warnings",
    );
    assert.equal(
      runQualityStatus({ isReviewSummaryStale: false, validation: { status: "valid", warning_count: 0 } }),
      "valid",
    );
  });
});
