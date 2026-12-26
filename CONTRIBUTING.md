# 協作方式

這個專案會以開源方式釋出，歡迎用 issue 或 pull request 協助改善照片索引方法、資料流程、AI 標記規則、文件與公開搜尋前端。

## 可以協助的方向

- 修正文件，讓非技術背景的整理者更容易理解流程。
- 改善 `data/photo-schema.json`、`data/tag-taxonomy.json`、AI prompt 或 validator。
- 改善 Flickr intake、Google Sheets dry-run/write、AI review/report 或 GitHub Pages 前端工具。
- 回報實際找圖時遇到的搜尋困難，協助調整欄位與 taxonomy。

## 開發前檢查

使用與 CI 相同的 Node.js 26，以及 [package.json](package.json) 指定的 pnpm 版本。

```bash
pnpm install --frozen-lockfile
pnpm project:check
```

如果只改文件，可以視情況只跑和變更相關的檢查。

### JavaScript 規則與格式

`pnpm lint` 會對 Finder、Apps Script、Node.js 工具、測試與根目錄的 `*.config.mjs` 執行 ESLint 建議規則。CI 透過 `pnpm project:check` 執行相同檢查。規則與各執行環境的全域名稱在 [eslint.config.mjs](eslint.config.mjs) 維護。Apps Script 跨檔共用全域名稱，該目錄略過未定義名稱檢查，並只檢查區域變數是否使用。自動產生的 `GeneratedConfig.js` 由產生器比對內容。

Prettier 負責排版，換行寬度在 [.prettierrc.json](.prettierrc.json) 設定。本機與 CI 的 `pnpm project:check` 都會執行 `pnpm format:check`，檢查全專案的 `.js`、`.mjs` 與 `.css` 檔案。工具產生且需逐字比對的檔案列在 [.prettierignore](.prettierignore)。

### 提交前檢查

安裝開發依賴時，pnpm 會透過 Husky 啟用 [.husky](.husky) 的 hooks。已裝好依賴的工作樹可執行 `pnpm prepare` 重新啟用。`git add` 後可用 `git hook run pre-commit` 執行與提交時相同的檢查。檢查直接讀取 Git 暫存內容，工作樹裡的編輯可繼續保留。ESLint 檢查 JavaScript，Prettier 檢查 JavaScript 與 CSS。檔案範圍與執行順序由 [lint-staged.config.mjs](lint-staged.config.mjs) 管理。

Prettier 會檢查暫存版本的整份檔案。可用 `pnpm exec prettier --write <檔案>` 排版指定檔案，再用 `git diff` 確認變更。追查程式碼歷史時，可用 `git blame --ignore-revs-file .git-blame-ignore-revs -- <檔案>` 略過整批排版的提交。

若檢查期間另有編輯觸發 `--fail-on-changes`，請先檢視暫存區與工作樹，再重新提交。若 lint-staged 提示有 `git add -N` 的檔案，可將該檔案正式暫存，或用 `git restore --staged -- <檔案>` 保留工作檔並取消預先登記。

提交標題使用 Conventional Commits，例如 `fix(finder): preserve selection after sorting`。合併分支時可保留 Git 預設訊息，或沿用專案的 `merge: integrate …` 格式。內文和尾註可依段落書寫，較長的合併理由可由閱讀工具折行。commit-msg hook 與 PR 的 CI 共用 [commitlint.config.mjs](commitlint.config.mjs)。CI 依 PR 的目標分支檢查這次帶入的 commits，變更目標分支時也會重新檢查。

緊急修補可用 `HUSKY=0 git commit -m "fix(finder): restore photo loading"` 略過該次本機 hooks。送出 PR 前可補跑 `pnpm project:check`。若目標分支是 `master`，可用 `pnpm exec commitlint --from origin/master --to HEAD` 檢查這個分支的提交訊息。

### 漸進導入 JavaScript 型別檢查

執行 `pnpm typecheck` 可檢查 Finder 與 CLI 共用的 CSV 解析與輸出函式。它也是 `pnpm project:check` 的一環。第一階段在 [data-utils.js](app/data-utils.js) 以 JSDoc 描述輸入與回傳值，並檢查 CLI 的轉匯出入口。TypeScript 只用於開發時檢查，Pages 直接執行原有 JavaScript。

受檢查的呼叫端若執行 `parseCsv(42)`，或把單一字串當成 `toCsvLine` 的表頭陣列，編譯器會指出傳錯參數的位置。要擴大覆蓋時，逐一選擇有呼叫端與測試的共用模組，將路徑加入 [tsconfig.json](tsconfig.json) 的 `files`。CSV 表頭由資料決定，目前以字串表示。若要檢查特定照片欄位，再評估由 [photo-schema.json](data/photo-schema.json) 產生宣告所需的產生與同步檢查成本。

## 資料與 credential 邊界

- 不要 commit `credentials.json`、OAuth token、AI API key、`.clasp.json` 或 `tmp/` 內的工作產物。
- `fixtures/*.csv` 是 sample 與測試資料，不是正式資料。
- 正式照片索引以 Google Sheets 為準；寫入工具預設 dry-run，加上 `--write` 才會修改正式 Sheets。
- AI 候選值必須先通過 validator 與人工檢查，不能直接把照片標成 `reviewed` 或 `approved`。

## 授權

提交 pull request 代表你同意將貢獻內容依本專案的 Apache-2.0 授權釋出。
