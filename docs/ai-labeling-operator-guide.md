# 搜尋級 AI 標記操作指南

這份文件給執行 `prepare -> review -> report -> dry-run` 流程的人類操作者、技術志工與 repo 維護 agent 使用。它補足 `docs/ai-labeling-contract.md` 沒有寫的操作層細節。

第一次接手專案時，請先讀 `docs/README.md` 的「先建立共同語言」與「整體資料生命週期」。本文件只展開其中的 AI 標記操作段落；Flickr 相片同步、正式 Sheets 初始化與 Apps Script 維護請回到 `docs/README.md` 選入口。

不要把本文件整份交給只負責照片標記的模型。模型真正需要的任務入口是 run 目錄中的 `ai-labeling-prompt.md`，再搭配 `docs/ai-labeling-contract.md`、schema、taxonomy、sponsorship items、`photos.json` 與圖片。

合約文件回答「模型輸入輸出格式是什麼」；本文件回答「操作者接手後應該怎麼準備工作包、檢查結果、看報表、處理錯誤與安排回寫前 dry-run」。

## 流程總覽

AI 標記流程先建立工作包，再由模型產生搜尋級候選 metadata；後續檢查、報表、搜尋評估與 Sheets dry-run 都是人類採用前的輔助。這些候選值尚未等於人工 `reviewed` 或公開 `approved`，但會直接影響 Finder 的社群宣傳、設計取圖、網站視覺、贊助證明、新聞稿、活動回顧與志工招募搜尋，因此不能用低承諾的「草稿」心態處理。若本次目標是 prompt 或 schema 決策，請在 review/report/search 後進入 `eval:prompt-review`，不要直接修改 prompt 或回寫 Sheets。

```mermaid
flowchart TD
  A["sheets:export 更新工作快取"] --> B["ai:prepare 或 eval:sample 建立 run"]
  B --> C["模型輸出 metadata-proposals.json 與 visual audit"]
  C --> D["ai:review 驗證並產生 summary / diff / plan"]
  D --> E["ai:report 逐張檢視或比較 attempts"]
  D --> F["eval:search 檢查 visual_description 找圖增益"]
  D --> H["sheets:apply-ai-updates dry-run"]
  E --> G["人工判斷採用範圍"]
  F --> G
  H --> G
  G --> J["核對授權後 sheets:apply-ai-updates --write"]
  G --> I["eval:prompt-review 決策包"]
```

## 操作流程

### 1. 取得正式 Sheets 工作快取

```bash
pnpm sheets:export
```

這會把正式 Google Sheets 固定 tabs 匯出到 `tmp/sheets-export/`。AI 標記不應直接讀 repo fixture 當正式資料來源。

### 2. 建立 AI run

```bash
pnpm ai:prepare -- --limit 50 --image-size large-1024
```

若要指定特定照片：

```bash
pnpm ai:prepare -- --photo-ids 55200405673,55200257281 --image-size large-1024
```

若要準備整本相簿中尚未整理的照片：

```bash
pnpm ai:prepare -- --album ALBUM_ID --limit all --image-size large-1024
```

若要整本相簿所有整理狀態都放進工作包：

```bash
pnpm ai:prepare -- --album ALBUM_ID --limit all --status all --image-size large-1024
```

若要建立橫跨多本相簿的大型工作包：

```bash
pnpm ai:prepare -- --albums ALBUM_ID_1,ALBUM_ID_2 --limit all --status all --image-size large-1024 --download-concurrency 8
```

`--album` 可重複使用，`--albums` 則接受逗號分隔清單；兩者可以混用。下載圖片通常是大型工作包的主要瓶頸，`ai:prepare` 預設以 8 路平行下載或解析圖片 URL。若 Flickr 或所在網路出現限速、逾時或大量失敗，先降低 `--download-concurrency`，不要改成手動分批複製圖片。

若圖片下載或 URL 解析失敗，`ai:prepare` 會停止建立完整工作包，並在 run 目錄寫入 `image-input-errors.json` 保存全部照片 ID 與錯誤。終端只顯示失敗總數、artifact 路徑與前 5 筆範例；請先檢查 artifact，再依錯誤類型調整網路環境、圖片尺寸或 `--download-concurrency`。使用相同 run ID 重跑時，工具會先移除較早的失敗 artifact；成功完成的 run 不應保留這個檔案。

若照片需要細節判讀，可少量使用：

```bash
pnpm ai:prepare -- --photo-ids PHOTO_ID --image-size original
```

若要補強設計用途欄位，例如 `safe_crop`、`has_negative_space` 與網站橫幅候選，可用設計 metadata 焦點抽樣：

```bash
pnpm ai:prepare -- --focus design-metadata --limit 50 --image-size large-1024
```

這個 profile 會從 `tmp/sheets-export/photos.csv` 選出尚未有 `safe_crop`、且看起來可能有設計用途的照片；包含橫式照片、`has_negative_space = true`、既有用途或場景有網站/社群/講者/新聞/簡報線索，或 `visual_description` 有留白、牆面、背板、舞台、投影幕等版面詞彙的照片。若未指定 `--status`，此 profile 預設包含所有 `curation_status`，因為這類補強常發生在已 AI 標記但設計欄位不足的照片上。

`--limit all` 代表不設上限；若不指定，預設最多準備 50 張。`ai:prepare` 會輸出 `tmp/ai-runs/<run-id>/`，並在同一個目錄寫入 `ai-labeling-prompt.md`。正式輸入與最終輸出應以這個 run 目錄為準；若照片量很大，分片中間檔可以依下方大型 run 流程放在 `/tmp`。

若這次目的不是整理某一本相簿，而是回頭驗證欄位、taxonomy 或 prompt 是否能跨活動場景成立，請改用跨活動抽樣：

```bash
pnpm eval:sample
```

這會讀取 `data/ai-cross-activity-sample-plan.json`，從多本 SITCON Flickr 相簿依相簿順序等距抽樣，產生 `tmp/ai-samples/<run-id>/photos.csv`、`tmp/ai-samples/<run-id>/summary.json`、`tmp/ai-runs/<run-id>/selection-manifest.json` 與 `tmp/ai-runs/<run-id>/`。這份資料集只用於本機 AI 標記測試，不代表正式 Sheets 資料，也不會寫入 Google Sheets。`selection-manifest.json` 會保存 selection rule、plan hash、sample profile、seed/algorithm 與相簿分布，讓後續比較能知道樣本是 challenge sample 還是隨機代表樣本。

跨活動抽樣預設只用 `fixtures/photos.csv` 重用少量已知 metadata，其他照片 metadata 會即時從 Flickr 取得。若要刻意沿用正式 Sheets 匯出中的既有欄位值，可以加上 `--photos tmp/sheets-export/photos.csv`，但該檔案必須先和目前 schema 同步。

### 3. 多模型或多輪比較時建立 attempt

若要把同一批輸入交給不同模型，或同一模型重跑第二輪，請從既有 run 建立 attempt，不要手動複製整個資料夾：

```bash
pnpm eval:attempt -- --from tmp/ai-runs/<run-id> --model claude --round 1
pnpm eval:attempt -- --from tmp/ai-runs/<run-id> --model claude --round 2 --label visual-description
pnpm eval:attempt -- --from tmp/ai-runs/<run-id> --model gpt --round 1
```

attempt 目錄仍包含 `photos.json`、`manifest.json`、`ai-labeling-prompt.md` 與 `images/`。請先把 `ai-labeling-prompt.md` 與工作包交給模型產生 `metadata-proposals.json`；模型完成後，再由操作者執行 `pnpm ai:review -- --run-dir <attempt-dir>`。圖片預設用 symlink 或 hardlink 共用；若環境不支援連結，可加上 `--copy-images`。

### 4. 交給模型前先確認工作包

操作者或 agent 應確認：

- `manifest.json` 存在且 `selected_photo_count` 符合預期。
- `manifest.json` 的 `prompt_template_sha256` 在同一批多模型或多輪比較中一致；若不一致，代表模型可能使用了不同版 prompt，結果不應直接視為公平比較。
- `photos.json` 存在且每筆都有 `photo_id`。
- `ai-labeling-prompt.md` 存在，可直接交給模型或 agent。
- 若是 attempt，`attempt.json` 存在且 `model`、`round`、`base_run_id` 符合預期。
- 若要讀本機圖片，`local_image_path` 有值且指向 `images/` 下的圖片。
- 若 `local_image_path` 為空，模型需要使用 `image_download_url`，或重新執行有下載圖片的 `ai:prepare`。

### 5. 將 prompt 與工作包交給模型

模型應使用 run 目錄中的 `ai-labeling-prompt.md` 作為任務提示。這份檔案會引用本次 run 目錄，並包含 `prompts/ai-labeling.md` 的通用提示內容。交給模型的最小必要輸入是：

- `data/photo-schema.json`
- `data/tag-taxonomy.json`
- `data/sponsorship-items.json`
- `tmp/ai-runs/<run-id>/manifest.json`
- `tmp/ai-runs/<run-id>/photos.json`
- `tmp/ai-runs/<run-id>/images/`

若模型或 agent 需要確認完整輸入/輸出格式，再補讀 `docs/ai-labeling-contract.md`。不需要把本文件、評估筆記或 Sheets 回寫文件整份交給只負責標記的模型。

小型 direct run 的模型應先輸出逐張 artifacts：

```text
tmp/ai-runs/<run-id>/photo-artifacts/<photo_id>.json
```

每張照片看完後要立即寫出自己的 artifact，再處理下一張。`photo-artifacts/<photo_id>.json` 必須包含 `proposal_item` 與 `inspection`，其中 `inspection_mode = single-image`、`contact_sheet_used = false`，以及本張照片的主體、人數依據、場景依據、可搜尋細節與設計判斷依據。無論照片數量多小，都不得先建立 contact sheet、montage、縮圖牆或多圖截圖來判斷欄位。

模型完成逐張 artifacts 後，由工具合併正式輸出：

```bash
pnpm ai:artifacts:merge -- --run-dir tmp/ai-runs/<run-id>
```

這會產生 `metadata-proposals.json`、`visual-inspection-audit.json` 與 `artifact-manifest.json`。`ai:review` 會檢查 artifact manifest 是否涵蓋所有輸入照片、是否由 merge 工具產生、root proposal hash 是否和 manifest 一致。缺少 direct-run artifact manifest 會成為 adoption blocker，避免把 compact 後一次性整理出的 root proposal 誤認為可靠逐張成果。

若本次超過約 200 張照片，建議不要要求單一 agent 直接在 run 目錄中手動建立大量暫存檔。先準備 shard workspace：

```bash
pnpm ai:shard:prepare -- --run-dir tmp/ai-runs/<run-id>
```

`ai:shard:prepare` 預設每個 shard 只有 20 張照片，這是品質優先的保守預設；只有在已確認模型、介面與人工抽查都能承受時，才提高 `--max-photos-per-shard`。worker 不得把照片合成 contact sheet、montage、縮圖牆、HTML gallery screenshot 或多圖截圖後批量判讀；縮圖總覽只能用於導航或確認檔案存在，不能用來決定任何照片欄位。

這會在 `/tmp/ai-labeling-shards/<run-id>/` 產生：

- `inputs/shard-XX-input.json`: 每個 agent 的照片清單與圖片路徑。
- `worker-prompts/shard-XX.md`: 可交給該 agent 的分片任務提示。
- `photo-artifacts/shard-XX/<photo_id>.json`: 該 agent 應逐張寫入的唯一交付物。
- `outputs/shard-XX-proposals.json`、`visual-audits/shard-XX-visual-audit.json`: 診斷路徑；不能取代 per-photo artifacts，也不能單獨採用。
- `shard-execution-log.json`: 每個 shard 的執行紀錄，初始包含 shard id、input/output path、photo count 與 pending 狀態。

`ai:shard:prepare` 會清掉該 workspace 中前一次產生的 inputs、worker prompts、photo artifacts、outputs、visual audits、execution log 與暫存 merged proposal，避免誤用舊分片結果。

若要比較平行化成效，worker 開始或完成時可更新 execution log：

```bash
pnpm ai:shard:log -- --run-dir tmp/ai-runs/<run-id> --shard 03 --agent-name codex-worker-03 --model-name gpt-5.5 --reasoning-effort <medium|xhigh|unknown> --mark-started
pnpm ai:shard:log -- --run-dir tmp/ai-runs/<run-id> --shard 03 --reasoning-effort <medium|xhigh|unknown> --mark-completed --validate-status passed --add-repair
```

這個紀錄描述操作歷程。`ai:shard:merge` 會記錄各分片的逐張 artifact 數量，以及合併後的 proposal、visual audit 與 artifact manifest 的 SHA-256。驗證時請使用紀錄中的檔案路徑，預設都在 shard 工作目錄。`--write-run` 會改寫 run 根目錄那份 manifest 的輸出路徑，因此兩份 manifest 的雜湊值可能不同。

#### Codex eval / bulk labeling 紀錄 checklist

若標記是由 Codex 操作者或 Codex worker 執行，請把 Codex session 視為可觀測但不乾淨的操作紀錄；重點是主動建立邊界，而不是事後把整串 token usage 當成本次 run 成本。

開始前：

- 儘量一個 eval / bulk labeling run 使用一條獨立 Codex session。
- 若無法避免混用，在開始前先用 `ai:codex:meter --mark-start` 留下 parent phase 邊界。
- 大型 shard run 先確認 `ai:shard:prepare` 已建立 execution log。
- 記錄本次要採用的成本口徑：`labeling worker only`、`parent orchestration`、或 `total run estimate`。

執行中：

- 每個 Codex worker 開始 shard 時，用 `ai:shard:log --codex-session ... --reasoning-effort ... --mark-started`。
- worker 完成 shard photo artifacts 後，用 `ai:shard:log --codex-session ... --reasoning-effort ... --mark-completed`。
- parent session 負責分片、合併、validate、review、修補時，視需要用不同 `--phase` 標出 `orchestration`、`validate`、`review` 或 `repair`。

完成時：

- proposals 完成、validate 完成、review 完成應分開記錄時間邊界。
- `ai:validate` 和 `ai:review` 可加上 `--codex-session <parent-session-id>`，自動在 `codex-execution-metrics.json` 記錄 runtime phase、狀態與可取得的 token snapshot。
- 事後檢討、文件撰寫、PR review 或分析討論不應併入 labeling 成本；若必須在同一 session 繼續做，先用 `ai:codex:meter --mark-end` 結束本次 run phase。

工具化打點範例：

```bash
pnpm ai:codex:meter -- --run-dir tmp/ai-runs/<run-id> --session <parent-session-id> --phase orchestration --label "parent orchestration" --mark-start
pnpm ai:shard:log -- --run-dir tmp/ai-runs/<run-id> --shard 03 --codex-session <worker-session-id> --reasoning-effort <medium|xhigh|unknown> --mark-started
pnpm ai:shard:log -- --run-dir tmp/ai-runs/<run-id> --shard 03 --codex-session <worker-session-id> --reasoning-effort <medium|xhigh|unknown> --mark-completed --validate-status passed
pnpm ai:validate -- --run-dir tmp/ai-runs/<run-id> --codex-session <parent-session-id>
pnpm ai:review -- --run-dir tmp/ai-runs/<run-id> --codex-session <parent-session-id>
pnpm ai:codex:meter -- --run-dir tmp/ai-runs/<run-id> --session <parent-session-id> --phase orchestration --mark-end
```

`ai:codex:meter` 會在 run 目錄寫入 `codex-execution-metrics.json`，`ai:shard:log --codex-session` 則把 worker token delta 寫入 shard execution log。兩者都只記錄操作成本，不代表 proposal 品質，也不會修改 `metadata-proposals.json`。Codex JSONL 的 raw `input_tokens` 包含 cached input；工具顯示與彙總的 shown tokens 使用 `input_tokens - cached_input_tokens + output_tokens`，並另外保留 cached input。

`ai:validate --codex-session` 與 `ai:review --codex-session` 主要用來補完整流程狀態與牆鐘時間。由於 Codex 會在工具呼叫完成後才把下一筆 `token_count` 寫回 session JSONL，這兩個指令不應被視為單獨精準 token 計量；精準 token 邊界仍應使用 `ai:codex:meter --mark-start/--mark-end` 在 phase 前後打點。

`ai:codex:meter --summary`、`ai:bulk:status` 與 `ai:review` 的 artifact provenance 會顯示 token attribution health。若 completed phase 沒有 start / end token delta，工具會標示 token cost is not attributable；這代表本輪操作成本不能從目前 metrics 精準歸因，不代表 proposal 品質失敗。

若沒有事前打點，也可以用 `--started-at` / `--completed-at` 做事後估算；這種結果應視為 approximate，因為同一條 Codex 對話可能混有其他任務：

```bash
pnpm ai:codex:meter -- --run-dir tmp/ai-runs/<run-id> --session <session-id> --phase orchestration --started-at 2026-05-14T10:00:00+08:00 --completed-at 2026-05-14T11:00:00+08:00
pnpm ai:codex:meter -- --run-dir tmp/ai-runs/<run-id> --summary
```

大型 run 中途可隨時查狀態：

```bash
pnpm ai:bulk:status -- --run-dir tmp/ai-runs/<run-id>
```

它會檢查 root run、shard manifest、shard execution log、分片輸入、分片輸出、逐張視覺稽核、暫存合併 proposal、正式 root proposal 與 review summary 是否過期，並提示下一個低階指令。這個狀態檢查不修改檔案。

分工前先挑 2 張照片走 smoke test：產生小 proposal、用 `pnpm ai:validate -- --run-dir <run-dir> --proposals <path>` 驗證、再用 `pnpm ai:review -- --run-dir <run-dir> --proposals <path> --output-dir <tmp-dir>` 確認 review artifacts 不會寫入正式 run 目錄。確認後再平行處理全部 shard。

若操作者交給的是可建立 sub-agents、worker agents 或 parallel agent work 的 repo agent，smoke test 通過後應明確要求 parent agent 建立 worker batch，而不是讓 parent agent 繼續單線逐 shard 標記。建議第一批啟動 4 到 6 個 worker，依平台 thread/agent 上限調整；完成一個 worker 就補下一個 pending shard。不要一次啟動所有 shard，避免遇到 agent thread limit 後讓後續 shard 沒有被分派。

每個 worker 的任務邊界應直接使用 `worker-prompts/shard-XX.md`：只讀取自己的 `inputs/shard-XX-input.json`，只寫自己的 `photo-artifacts/shard-XX/<photo_id>.json`，不修改 root `metadata-proposals.json`、其他 shard artifact、`photos.json` 或 review artifacts。parent agent 保留分配、狀態檢查、artifact 合併、validate、review 與修補責任。若 agent 平台不支援建立 worker，parent agent 應回報這個限制，再由人類決定是否改成較小批次或單線處理。

全部 shard 完成後合併：

```bash
pnpm ai:shard:merge -- --run-dir tmp/ai-runs/<run-id>
```

合併結果預設寫在 `/tmp/ai-labeling-shards/<run-id>/metadata-proposals.json`，不會立刻改 run 目錄。先驗證與暫存 review：

```bash
pnpm ai:validate -- --run-dir tmp/ai-runs/<run-id> --proposals /tmp/ai-labeling-shards/<run-id>/metadata-proposals.json
pnpm ai:review -- --run-dir tmp/ai-runs/<run-id> --proposals /tmp/ai-labeling-shards/<run-id>/metadata-proposals.json --output-dir /tmp/ai-review-runs/<run-id> --codex-session <parent-session-id>
```

人類確認可採用後，再集中一次寫回正式 run：

```bash
pnpm ai:shard:merge -- --run-dir tmp/ai-runs/<run-id> --write-run
pnpm ai:review -- --run-dir tmp/ai-runs/<run-id> --codex-session <parent-session-id>
```

### 6. 檢查模型輸出

```bash
pnpm ai:review -- --run-dir tmp/ai-runs/<run-id>
```

這個指令會一次完成：

- 驗證 `metadata-proposals.json`。
- 產生 `metadata-diff.md`，供人類逐欄看原值、建議值、信心與 reason。
- 產生 `metadata-update-plan.json` 與 `metadata-update-plan.csv`，列出後續可能回寫的欄位值。
- 產生 `metadata-review-summary.md`，整理欄位覆蓋率、常見值分布、批次層級警訊、優先抽查照片與下一步指令。

`ai:review` summary 會顯示 `Adoption Readiness`、`Artifact Provenance`、`Layer Coverage`、`Scene QA`、`Visual Inspection Audit QA`、`Scene Review Packages`、`Balanced Review Sample` 與 `Confidence By Field`；大型或分片 run 另會顯示 `Shard Field Coverage QA`。`Adoption Readiness` 會把採用狀態分成 `blocked`、`needs-review` 與 `ready-with-warnings`；它不會讓 `ai:review` 直接失敗，而是讓操作者先看到回寫前是否有 blocker。`Artifact Provenance` 用來確認 final proposals 來源、hash、圖片連結模式、shard artifacts、execution log 摘要與 token attribution health；`Layer Coverage` 用 schema 分層看 baseline、recall、optional 覆蓋率；`Scene QA` 用整體、相簿與分片層級檢查 `scene_tags` 是否低召回、過度集中或平均過密；`Shard Field Coverage QA` 會針對 `scene_tags`、`mood_tags`、`recommended_uses`、`safe_crop` 與 `confidence` 找出 shard outlier；`Visual Inspection Audit QA` 會擋下缺少逐張稽核、稽核 item 沒涵蓋輸入照片、宣告使用 contact sheet 或 `inspection_mode` 不是 `single-image` 的 direct run 或 shard；`Scene Review Packages` 會把常見共現組合整理成抽查入口；`Balanced Review Sample` 會混合 review focus、shard 抽樣、主體邊界、主觀 optional 欄位與 deterministic random，避免只看工具已知警訊；`Confidence By Field` 用來檢查信心分數是否只集中在少數欄位。

若本次是「完全重新標記」而不是補欄位，review 時加上 `--fresh-relabel`：

```bash
pnpm ai:review -- --run-dir tmp/ai-runs/<run-id> --fresh-relabel
```

fresh relabel 會在 update plan 中清空本輪 proposal 未提出的既有 AI optional 欄位，例如 `recommended_uses`、贊助欄位、`public_use_status`、`priority_level` 與 `collections`。這避免舊用途或贊助判斷殘留在正式 Sheets。

每次 `ai:review` 都會顯示 `People Count QA` 與 `Reason Reuse QA`，不只限於大型 run。`People Count QA` 的分布摘要會列出 `people_count` 的平均、中位數、分位數與 top values；警訊列則只在達到門檻時產生：整批至少 200 張且 `3..10` 任一中段人數值佔比達 15%，或相簿 / shard 至少 20 張且最常見的 `3..10` 中段人數值佔比達 50%。只有這些警訊列會進入 Review Notes 與 Review Focus。這類警訊不代表該人數一定錯，而是提示模型可能把常見小組人數當成 fallback，應從 Review Focus 抽查。`Reason Reuse QA` 會列出各欄位 unique reason 數、最大 reason 重複群與最大 value+reason 重複群；若最大群偏大，代表可能有模板化或 archetype 套用，需要確認 reason 是否真的描述每張照片的可見證據。

照片量很大時，不預期每一張 `ai_labeled` 照片都會被人工 review 完畢。大型 run 的 review 目標是先建立可追溯的候選資料、找出批次品質風險，並產生足夠好的抽查入口；不要把「未全量 review」視為流程失敗。若未來新增 AI proposal outcome 報表，必須分開呈現三類指標：

- Coverage：整批 proposal 的欄位覆蓋、缺漏與值分布。
- Sample quality：`Review Focus`、`Balanced Review Sample`、高互動照片或人工挑選樣本中的錯誤、混淆與風險。
- Adoption outcome：只有已被人類套用、修改、拒絕，或已在 Sheets 中推進到 `reviewed` 的 subset，才能計算接受、修改或拒絕比例。

缺少 adoption outcome 只代表該照片尚未被人工處理，不代表 proposal 被拒絕，也不代表整個 AI run 尚未完成。報表文案應避免把 subset 的接受率說成整批 AI 標記品質。

`ai:review` 終端輸出的 `Next:` 與 `metadata-review-summary.md` 的 `## Next Commands` 是這段流程的主要交接提示。若新增報表、比較、搜尋實驗或回寫前檢查工具，應同步更新這兩個地方。

`metadata-review-summary.md` 頂部會列出本次使用的 prompt template path 與短 hash。舊 run 若顯示 `unknown`，代表當時尚未記錄 prompt 版本；比較結果時應把 prompt 版本視為未知因素。若 run 使用的 prompt hash 與目前 repo prompt 不同，`Review Notes` 會提示重新建立 run 或 attempt，避免把較早 prompt 產物當成目前 repo prompt 的評估結果。

`scene_tags` 是 AI 高召回欄位，也是人工 `reviewed` 的完成門檻。`ai:review` 會顯示整批、相簿與分片層級的 `scene_tags` 覆蓋率；低覆蓋代表可能影響找圖召回，應進入抽查或重跑低覆蓋 shard，但不代表 proposal 格式失敗。若某個至少 20 張的 shard 的 `scene_tags` 覆蓋率低於 25%，`Adoption Readiness` 會標成 `blocked`，表示回寫前應先補標或重跑該 shard。

大型 run 的正式判讀來源是 run 目錄中的 root `metadata-proposals.json`。`/tmp/ai-labeling-shards/<run-id>/` 或 run 內 `proposal-shards/` 只作為分工與診斷 artifact；若 shard output 與 root proposal 不一致，回寫與 review 應以 root proposal 為準，避免重新 merge 倒退已修正結果。

若失敗，請根據錯誤訊息修正 `metadata-proposals.json`，不要改 `photos.json` 或正式 Sheets。

若通過但輸出 review warnings，代表格式與責任邊界可接受，但仍有批次品質疑慮需要人工判斷；例如相同 `public_use_status` reason 在多張照片重複，可能是模型套模板，也可能是同一活動情境下合理的共同限制。`metadata-review-summary.md` 的 `Review Focus` 會依 warning 挑出第一批建議抽查的照片，`Balanced Review Sample` 則補上非 warning 的抽查入口。操作者應先看這兩段，再決定是否需要打開完整 diff、HTML report 或 update CSV。

常見錯誤：

| 錯誤 | 原因 | 修正 |
| --- | --- | --- |
| `value must be an array of non-empty strings` | 多值欄位用了分號字串。 | 改成 JSON array，例如 `["合照", "舞台"]`。 |
| `unknown taxonomy value` | 使用了 taxonomy 以外的值。 | 改用 `data/tag-taxonomy.json` 中既有值；若真的不足，先省略並另行回報。 |
| `AI proposals must not set approved` | AI 把 `public_use_status` 設成 `approved`。 | 改成 `needs_review`、`avoid`，或省略此欄。 |
| `AI proposals may only set ai_labeled` | AI 把 `curation_status` 設成 `reviewed`。 | 改成 `ai_labeled`，或省略此欄。 |
| `field is human-only and not allowed in AI proposals` | AI 嘗試改 Flickr 基本欄位、攝影師、授權、活動脈絡或人工備註。 | 移除該欄位 proposal。 |
| `field is not allowed in AI proposals` | AI 嘗試輸出 schema 未列入 AI layer 的欄位。 | 移除該欄位 proposal；若確實需要，先討論 schema 與工具邊界。 |

### 7. 檢視單次結果或比較多模型/多輪結果

日常操作建議使用 `pnpm workflow -- --task ai-report` 或 `pnpm eval -- --task report`，從 `tmp/ai-runs/` 互動式選擇單一 run / attempt，或多選產生比較報表。下方低階指令仍保留給自動化、文件交接與精確重跑。

若要閱讀單次 AI 標記結果：

```bash
pnpm ai:report -- --run tmp/ai-runs/<attempt-or-run>
```

若要比較多個模型或多輪結果：

```bash
pnpm ai:report -- --runs tmp/ai-runs/<attempt-a> tmp/ai-runs/<attempt-b> tmp/ai-runs/<attempt-c>
```

這會產生 `tmp/ai-reports/<timestamp>/index.html`。報表是唯讀靜態 HTML；單一 run 會以每張照片為單位呈現縮圖、欄位覆蓋率與各 proposal 細節，多個 run 會並排顯示 value、reason、confidence、validator 狀態與差異。它不修改 proposal，也不寫入 Sheets。

若 `ai:review` 已產生 `Review Focus`，HTML report 會讀取該抽查清單，並在摘要顯示需抽查項數，也可用狀態篩選切到「需優先抽查」。這是人工檢視 warning 的主要入口；不需要先手動從 summary 複製 photo_id 搜尋。報表也能依相簿、shard、AI field layer、欄位與 focus issue 篩選，適合大型分片 run 檢查某個 agent 或某一層欄位是否系統性漏標。多 run/attempt 報表會額外列出 `people_count` 大差距、達門檻的 run-level `people_count` 尖峰、`subject_type` 不一致、majority/outlier、`safe_crop` / `recommended_uses` / `public_use_status` 高分歧，以及由人數極端分歧、全模型主體不同或描述 outlier 組成的「疑似錯圖」弱訊號。這些訊號不能判定誰對，只是把值得人工對圖的照片往前排。若 `metadata-review-summary.md` 比 `metadata-proposals.json` 舊，report 會提示先重新執行 `pnpm ai:review`，避免使用過期抽查清單。多 run/attempt 報表也會檢查 `prompt_template_sha256` 是否一致，以及是否和目前 repo prompt 相同；若不一致或缺少紀錄，應先釐清 prompt 版本差異再解讀模型比較。

若這次要驗證 `visual_description` 對自然語言找圖是否真的有幫助，可在寫回 Sheets 前跑離線搜尋比較：

```bash
pnpm eval:search -- --run-dir tmp/ai-runs/<attempt-or-run>
pnpm eval:search -- --run-dir tmp/ai-runs/<attempt-or-run> --query "有留白的橫式講者照片" --top 10
pnpm eval:search -- --photos tmp/sheets-export/photos.csv --scoring idf --query "網站橫幅可放字的講者照片"
```

這個 prototype 不呼叫 LLM、不抓圖片，也不寫入 Sheets；它只比較 taxonomy-only baseline 與 taxonomy + `visual_description` 的排序差異。`--scoring idf` 會用資料集中的詞頻降低高頻泛詞影響，並在 `visual_description` 中額外降權 `畫面`、`可見`、`呈現`、`有人`、`人物`、`參與者`、`互動`、`交流` 等低資訊詞。調整搜尋端前，建議先用這個模式確認哪些 query 的排序確實改善。

若這次目標是統整 prompt、schema、workflow 與人工審核成本的多角色 review 意見，不要直接改 `prompts/ai-labeling.md`。先建立 prompt review 決策包：

```bash
pnpm eval:prompt-review -- --mode prepare --runs tmp/ai-runs/<attempt-a> tmp/ai-runs/<attempt-b> --output tmp/prompt-reviews/<review-id>
```

若已準備工作情境查詢檔，也可在 prepare 階段一起保存搜尋評估輸出：

```bash
pnpm eval:prompt-review -- --mode prepare --runs tmp/ai-runs/<attempt-or-run> --queries <queries-file> --scoring idf
```

`prepare` 會產生 `input-manifest.json`、`expert-prompts/`、空的 `expert-reviews/`、`report-links.json`，以及可選的 `search-results/`。它不會自動呼叫外部 LLM，也不會自動分派 agent。若需要獨立審查意見，操作者必須明確把 `expert-prompts/` 分派給不同 agent 或不同可追溯執行 session，收到回覆後放回 `expert-reviews/`，再彙整：

```bash
pnpm eval:prompt-review -- --mode compile --review-dir tmp/prompt-reviews/<review-id>
```

接手維護時請先完成這個 checklist：

- 若 owner 需要獨立審查，先主動要求或安排不同 agent / 不同可追溯執行 session，不要讓同一 agent 直接補完四個角色。
- 若只能由同一 agent 整理多個角度，必須在 review 中標成 `same-agent synthesis`。
- 每份 `expert-reviews/` 都必須填 review provenance；缺 provenance 的 review 不應被視為獨立審查意見。

`expert-reviews/` 應記錄 review provenance：`reviewer_type`（`independent-agent` 或 `same-agent`）、`reviewer_id`、`session_id`、是否獨立閱讀 evidence，以及是否與其他 review 共用同一個 agent context。由同一 agent 依多個角色撰寫的 review，或無法確認獨立性的多角色輸出，只能視為 `same-agent synthesis`，不應標示為獨立審查共識。

`compile` 只讀取本機 review artifact，輸出 `decision-package.md` 與 `decision-package.json`。這個流程不呼叫外部 LLM、不修改 prompt、不修改 schema，也不寫入 Google Sheets；owner 接受決策包後，才進入 prompt 或 schema 變更切片。互動式入口可用 `pnpm eval -- --task prompt-review`。

### 8. 進階：只執行單一步驟

```bash
pnpm ai:validate -- --run-dir tmp/ai-runs/<run-id>
pnpm ai:diff -- --run-dir tmp/ai-runs/<run-id>
pnpm ai:plan -- --run-dir tmp/ai-runs/<run-id>
```

`ai:plan` 和 `sheets:apply-ai-updates` 可用 `--layers baseline,recall,optional` 限制更新範圍。例如先只回寫基礎讀圖欄位，暫緩 scene recall 或用途欄位：

```bash
pnpm ai:plan -- --run-dir tmp/ai-runs/<run-id> --layers baseline
pnpm sheets:apply-ai-updates -- --run-dir tmp/ai-runs/<run-id> --layers baseline
```

日常檢視請優先使用 `pnpm ai:review`。上述低階指令保留給自動化、除錯或只想重建其中一份產物的情境。

### 9. dry-run Sheets 更新

`sheets:apply-ai-updates` 會讀正式 Google Sheets；執行它的 shell、agent process 或 CI job 必須先設定 `GOOGLE_APPLICATION_CREDENTIALS`，並使用對目標 Sheets 有讀取權限的 service account。

```bash
pnpm sheets:apply-ai-updates -- --run-dir tmp/ai-runs/<run-id>
```

這一步只檢查會更新哪些 cells，預設不寫入。若正式 Sheets 中已有其他志工修改同一欄，工具會因 current value 不一致而阻擋，避免覆蓋人工整理結果。

若人類已明確決定以這次 AI 更新計畫覆蓋既有 AI 標記值，可在 dry-run 和 write 都加上 `--allow-current-mismatch`。大型批次建議同時加 `--summary-only`，避免終端輸出數萬筆 cell 明細：

```bash
pnpm sheets:apply-ai-updates -- --run-dir tmp/ai-runs/<run-id> --allow-current-mismatch --summary-only
pnpm sheets:apply-ai-updates -- --run-dir tmp/ai-runs/<run-id> --allow-current-mismatch --summary-only --write
```

這個覆蓋選項只應用在已確認要重跑或覆蓋 AI metadata 的批次；若可能覆蓋人工 review 結果，應先停下來人工判斷。

## 判斷校準

### 人數

- `people_count` 是可辨識人數的估計值，不需要精確到每個模糊背景人影。
- 主體群像可估算整體人數；若人數過多且難以精準，可給接近值並在 `reason` 說明是估計。
- 無人照片可填 `0`。
- 無法判斷時省略，不要填負數或文字。

### 場景、氛圍、用途

- `subject_type` 是大量照片初篩用的主要視覺主體粗分類，只能單選 `people`、`object`、`food`、`text_signage`、`screen` 或 `space`；不要拿它描述人數規模、活動場景或用途。
- `scene_tags` 寫畫面事實，例如 `合照`、`舞台`、`背板`。
- `scene_tags` 採召回優先：有合理可見依據就應標。`場佈` 是佈置、撤場、搬運、器材架設或物資整理；`錄音` 是 Podcast、訪談、廣播、錄音室或明確音訊製作；`導覽` 是有人帶領人群參觀或解說場地。不要把一般講者麥克風、走廊移動或完成後背板照硬套成這些值。
- `mood_tags` 寫照片帶來的感受，例如 `儀式感`、`成就感`、`青春感`。
- `recommended_uses` 寫可能工作用途，例如 `社群貼文`、`活動回顧`、`新聞稿`。
- `mood_tags` 不應被當成品質分數；品質好但情緒中性的照片可以沒有 mood。相反地，只要照片有可見的表情、互動、人群密度、舞台正式感、青春氛圍、手作專注或幕後準備狀態，足以支撐宣傳感受，就應提出 1 到 2 個候選值。
- `mood_tags` 的 reason 要寫可見依據，例如「多人舉手互動」、「志工在地上整理物資」、「講者站在正式背板前說明」；不要只寫「看起來專業」、「氣氛友善」。
- `recommended_uses` 應選最有區辨度的 1 到 3 個用途；不要把 `活動回顧` 當成所有照片的預設答案。
- `活動回顧` 不是「這是活動照片」的同義詞。只有照片能代表流程、重要場面、互動狀態、活動成果或現場特色時才使用。
- 用途判斷應看「這張照片能服務哪個工作」而不是「這張照片有哪些 tag」。例如 `網站橫幅` 要有留白與版面可裁切性；`志工招募` 要看得到工作或協作狀態；`投稿宣傳` 要看得到發表、討論或工作坊脈絡；`報名宣傳` 要能代表參與者體驗；`講者宣傳` 要能看出講者或發表場景；`簡報` 要能當成清楚視覺佐證；贊助相關用途要有曝光、品項或贊助價值證據。
- 若只能勉強推論，寧可少填，不要填滿。

### 畫面描述

- `visual_description` 是自然語言搜尋與人工找圖輔助欄位，不是照片標題，也不是某個欄位的 reason。
- 請寫 1 到 2 句中立描述，只描述照片中可見內容。
- 優先描述 taxonomy 欄位難以涵蓋的長尾細節，例如物件、文字、姿勢、動作、表情、空間位置、構圖關係。
- 優先使用能幫助搜尋的具體詞：桌面物、衣著或配件、看板文字、舞台/背板/投影幕、手勢、表情、前景/背景/左側/右側/中央、留白位置與遮擋關係。
- `畫面`、`可見`、`呈現`、`有人`、`人物`、`參與者`、`互動`、`交流` 這類詞如果沒有搭配具體物件、動作、文字或位置，搜尋價值很低。
- 不要接受「第 N 張」、「同批」、「鄰近照片」、「相近照片」或和其他照片比較的描述；應改成本張照片可見內容。
- 不要重複機械欄位，例如「橫式照片」、「有 5 人」，除非這些資訊對理解畫面構圖有必要。
- 不要自行補活動名稱、年份、身份、單位或贊助商推論；若照片中清楚可見文字，可寫成「畫面可見文字……」。
- 避免空泛句，例如「畫面有人在交流」或「活動現場照片」。不同照片不可套用完全或近似相同的描述。

### 設計取用欄位

- `has_negative_space` 是照片中是否有明顯留白可放標題、活動資訊或贊助訊息。只要圖片可讀，AI 通常應提出 `true` 或 `false` 候選值。
- `has_negative_space = true` 的 reason 要說出位置與背景，例如左側白牆、上方投影旁、右側背板空區或大片地面；只寫「有留白」不足以人工採用。
- `safe_crop` 是常見版型是否能安全裁切。判斷時要確認裁切後主體、臉部、重要文字與主要物件不會被切掉。
- `safe_crop` 可用值以 `data/tag-taxonomy.json` 為準；目前常見用途是 `1:1`、`16:9`、`9:16`。
- 若照片沒有安全裁切比例，省略 `safe_crop`，不要用空泛 reason 勉強提出。
- 橫式照片不等於 `16:9` 安全。若上下裁切會切到人臉、投影片文字、背板 Logo、桌面物件或重要手勢，就不要輸出該比例。
- 但若照片是橫式、已有留白，或描述中有牆面、背板、舞台、講台、投影幕、前景/背景等版面線索，應主動檢查 `16:9`，不要整批漏標。
- `safe_crop` 的 reason 要說明裁切後保留什麼，例如人物臉部、講者與投影幕、桌上物件、背板文字或 Logo。只寫「橫式照片」或「構圖適合」應退回修正。
- 這兩個欄位對社群宣傳、網站橫幅、簡報與設計素材很重要，不只是攝影描述。

### reason 寫法

- `reason` 只描述圖片中看得見的線索，或 `photos.json` 已提供的 metadata。
- 不要自行補上未確認的活動名稱、身份、單位、年份或組別。
- 可以寫「畫面中可見多人在背板前合照」。
- 不要寫「年會掛繩」、「某組得獎者」這類圖片或 metadata 沒有明確支持的內容。
- 若 taxonomy 無法描述照片，例如獎項、物件特寫或展示板，寧可省略不精準欄位，並在人工檢查時另外記錄 taxonomy gap。

### 贊助欄位

- `sponsorship_items` 必須對齊 `data/sponsorship-items.json`。
- 只有畫面或相簿脈絡足以支持時才建議 `sponsorship_items`。
- 不要因為看到 logo、旗幟、背板，就自動推論某個具體贊助品項。
- `sponsorship_tags` 是贊助價值或佐證用途，例如 `品牌露出`、`贊助成果佐證`。
- 不確定時先省略贊助欄位，讓行銷組在 Google Sheets 補充。

### 狀態與使用提醒

- AI 最多把 `curation_status` 建議為 `ai_labeled`。
- AI 不得建議 `reviewed`。
- AI 不得建議 `public_use_status = approved`。
- 沒有明確不建議推薦或需整理判斷時，省略 `public_use_status`。
- 明顯不適合一般推薦時可建議 `avoid`，但理由要寫清楚。

### 信心分數

`confidence` 是輔助人類審核的相對信心，不是模型品質分數。

建議使用：

- `0.9` 左右：畫面非常清楚，幾乎不需推論。
- `0.7` 到 `0.8`：可合理判斷，但仍有少量不確定。
- `0.5` 到 `0.6`：可作為候選，但需要人類特別確認。

低於 `0.5` 的內容通常應省略，除非操作者明確要求保留弱訊號。

若模型提供 `confidence`，不要求每個欄位必填，但應避免只在少數欄位零散出現。`ai:review` 的 `Confidence By Field` 會顯示每欄 proposal 數、confidence 覆蓋率、平均值與 `confidence = 1` 次數；未校準或覆蓋不穩定的 confidence 不應直接拿來排序。

## 回歸測試

範例 proposal 放在 `fixtures/ai-proposals/`。驗證所有範例：

```bash
pnpm eval:validate-fixtures
```

這個指令會確認 valid example 必須通過，invalid examples 必須被 validator 擋下。若未來調整 `metadata-proposals.json` 格式、taxonomy 或 AI 邊界，應同步更新範例與此測試。
