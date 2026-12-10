import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { albumHeaders } from "../scripts/lib/core/photo-schema.mjs";
import { toCsvLine } from "../scripts/lib/core/csv-utils.mjs";
import { albumPhotoCountColumn, expectedSheetHeaders, sheetWriteValue } from "../scripts/lib/sheets/sheets-format.mjs";
import {
  readInputSheets,
  readSheetRows,
  rowsToRecords,
  verifyWrittenSheets,
} from "../scripts/lib/sheets/sheets-records.mjs";

it("prepares native counts before initialization and practice reset, including zero and unknown counts", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "sheet-count-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const [name, headers] of Object.entries(expectedSheetHeaders)) {
    await writeFile(join(dir, `${name}.csv`), headers.join(","));
  }
  const albumId = "72177720329615498";
  const rows = ["1083", "0", ""].map((photo_count) => toCsvLine(albumHeaders, { album_id: albumId, photo_count }));
  await writeFile(join(dir, "albums.csv"), [albumHeaders.join(","), ...rows].join("\n"));
  const input = (await readInputSheets(dir)).find((table) => table.sheetName === "albums");
  assert.deepEqual(
    input.rows.slice(1).map((row) => row[albumPhotoCountColumn]),
    [1083, 0, ""],
  );
  assert.equal(input.rows[1][albumHeaders.indexOf("album_id")], albumId);

  for (const invalid of ["-1", "1.5", "1,083", "9007199254740993", "unknown"]) {
    assert.throws(() => sheetWriteValue("albums", "photo_count", invalid), /albums\.photo_count/);
  }
  assert.equal(sheetWriteValue("import_batches", "found_photo_count", "1083"), "1083");
});

it("exports the underlying count while preserving neighboring display values and verifies its storage type", async () => {
  const countCell = { formattedValue: "1,083", effectiveValue: { numberValue: 1083 } };
  const rowData = [
    { values: [...albumHeaders.map((formattedValue) => ({ formattedValue })), {}] },
    {
      values: [
        { formattedValue: "72177720329615498" },
        {},
        {},
        {},
        {},
        countCell,
        { formattedValue: "2026-12-11", effectiveValue: { numberValue: 46367 } },
      ],
    },
    { values: [{}] },
  ];
  const sheets = { spreadsheets: { get: async () => ({ data: { sheets: [{ data: [{ rowData }] }] } }) } };
  const rows = await readSheetRows(sheets, "test", "albums");
  assert.deepEqual(rows, [albumHeaders, ["72177720329615498", "", "", "", "", 1083, "2026-12-11"]]);
  const [album] = rowsToRecords(rows, albumHeaders);
  assert.equal(album.photo_count, "1083");
  assert.equal(toCsvLine(albumHeaders, album), "72177720329615498,,,,,1083,2026-12-11,");

  const input = [{ sheetName: "albums", rows }];
  await verifyWrittenSheets(sheets, "test", input);
  Object.assign(countCell, { formattedValue: "1083", effectiveValue: { stringValue: "1083" } });
  await assert.rejects(verifyWrittenSheets(sheets, "test", input), /albums\.photo_count/);
});
