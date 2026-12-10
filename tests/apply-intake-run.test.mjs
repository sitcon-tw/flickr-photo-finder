import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  assertPhotoRowsMatchExpected,
  buildPlan,
  buildSheetRequests,
  verifyApplied,
} from "../scripts/commands/apply-intake-run.mjs";
import { albumHeaders, importBatchHeaders, photoHeaders } from "../scripts/lib/core/photo-schema.mjs";
import { photoStateSha256 } from "../scripts/lib/flickr/photo-reconciliation.mjs";

function row(headers, values) {
  return headers.map((header) => values[header] ?? "");
}

function record(headers, values) {
  return Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ""]));
}

function fakeSheets({ albums = [], batches = [], photos = [] } = {}) {
  const rows = {
    albums: [albumHeaders, ...albums],
    import_batches: [importBatchHeaders, ...batches],
    photos: [photoHeaders, ...photos],
  };
  return {
    spreadsheets: {
      async get({ ranges }) {
        assert.deepEqual(ranges, ["'albums'"]);
        const rowData = rows.albums.map((row) => ({
          values: row.map((value) =>
            typeof value === "number"
              ? { effectiveValue: { numberValue: value }, formattedValue: value.toLocaleString("en-US") }
              : { formattedValue: value },
          ),
        }));
        return { data: { sheets: [{ data: [{ rowData }] }] } };
      },
      values: {
        async get({ range }) {
          const sheetName = Object.keys(rows).find((name) => range.includes(name));
          return { data: { values: rows[sheetName] } };
        },
      },
    },
  };
}

const albumRecord = {
  album_id: "album-1",
  album_title: "New album",
  album_url: "https://www.flickr.com/photos/sitcon/albums/album-1",
  last_processed_at: "2026-07-15T00:00:00.000Z",
  photo_count: "1",
};

function artifacts({ albums = [albumRecord], photos = [] } = {}) {
  const photoRecords = photos.map((values) => record(photoHeaders, values));
  return {
    albumRecords: albums.filter((album) => album.album_id === albumRecord.album_id),
    albumRows: albums.map((album) => row(albumHeaders, album)),
    importBatchRecords: [{ batch_id: "batch-1" }],
    importBatchRows: [row(importBatchHeaders, { batch_id: "batch-1" })],
    photoRows: [],
    reconciliation: {
      album_photos: [{ album_id: "album-1", photo_ids: photoRecords.map((photo) => photo.photo_id) }],
      deleted_photo_ids: [],
      desired_photo_ids: photoRecords.map((photo) => photo.photo_id),
      membership_updates: [],
      new_photo_ids: [],
      source_state_sha256: photoStateSha256(photoRecords),
    },
    summary: {
      album_id: "album-1",
      reordered_photo_count: 0,
      run_id: "run-1",
      scope: "album",
    },
  };
}

describe("intake Sheets reconciliation plan", () => {
  it("adds a missing album and positions it in catalog order", async () => {
    const emptyAlbum = { ...albumRecord, photo_count: "0" };
    const existingAlbum = { album_id: "album-2", album_title: "Older album" };
    const input = artifacts({ albums: [emptyAlbum, existingAlbum] });
    const plan = await buildPlan(fakeSheets({ albums: [row(albumHeaders, existingAlbum)] }), "spreadsheet-1", input);

    assert.deepEqual(plan.blockers, []);
    assert.deepEqual(plan.albumRowsToAppend, [row(albumHeaders, { ...emptyAlbum, photo_count: 0 })]);
    assert.deepEqual(plan.desiredAlbumIds, ["album-1", "album-2"]);
    const requests = buildSheetRequests(plan, { albums: 2, import_batches: 3, photos: 1 });
    const album = requests.find((request) => request.appendCells?.sheetId === 2).appendCells;
    assert.deepEqual(album.rows[0].values[albumHeaders.indexOf("photo_count")], {
      userEnteredValue: { numberValue: 0 },
    });
    assert.equal(album.fields, "userEnteredValue");
  });

  it("updates existing album counts and preserves current photos", async () => {
    const photo = row(photoHeaders, { album_ids: "album-1", photo_id: "photo-1" });
    const input = artifacts({ photos: [photo] });
    input.reconciliation.membership_updates = [{ after_album_ids: ["album-1", "album-2"], photo_id: "photo-1" }];
    const plan = await buildPlan(
      fakeSheets({
        albums: [row(albumHeaders, { ...albumRecord, last_processed_at: "", photo_count: "0" })],
        photos: [photo],
      }),
      "spreadsheet-1",
      input,
    );

    assert.deepEqual(plan.blockers, []);
    assert.deepEqual(plan.albumUpdates, [
      {
        albumId: "album-1",
        lastProcessedAt: albumRecord.last_processed_at,
        photoCount: 1,
        rowNumber: 2,
      },
    ]);
    assert.deepEqual(plan.desiredPhotoIds, ["photo-1"]);
    assert.equal(plan.expectedPhotoRecords[0].album_ids, "album-1;album-2");
    const requests = buildSheetRequests(plan, { albums: 2, import_batches: 3, photos: 1 });
    const count = requests.find(
      (request) =>
        request.updateCells?.range.sheetId === 2 &&
        request.updateCells.range.startColumnIndex === albumHeaders.indexOf("photo_count"),
    ).updateCells;
    assert.deepEqual(count.rows[0].values[0], { userEnteredValue: { numberValue: 1 } });
    assert.equal(count.fields, "userEnteredValue");
  });

  it("verifies the native count after writing even when thousands separators are displayed", async () => {
    const album = { ...albumRecord, photo_count: "1083" };
    const input = artifacts({ albums: [album] });
    const plan = await buildPlan(fakeSheets(), "spreadsheet-1", input);
    const readBack = (photo_count) =>
      fakeSheets({
        albums: [row(albumHeaders, { ...album, photo_count })],
        batches: input.importBatchRows,
      });
    await verifyApplied(readBack(1083), "spreadsheet-1", input, plan);
    await assert.rejects(
      verifyApplied(readBack("1083"), "spreadsheet-1", input, plan),
      /photo_count expected 1083, got "1083"/,
    );
  });

  it("blocks a stale photo membership snapshot", async () => {
    const sourcePhoto = row(photoHeaders, { album_ids: "album-1", photo_id: "photo-1" });
    const livePhoto = row(photoHeaders, { album_ids: "album-2", photo_id: "photo-1" });
    const plan = await buildPlan(
      fakeSheets({ albums: [row(albumHeaders, albumRecord)], photos: [livePhoto] }),
      "spreadsheet-1",
      artifacts({ photos: [sourcePhoto] }),
    );

    assert.ok(plan.blockers.some((blocker) => blocker.includes("state changed")));
  });

  it("uses a temporary native sort key and removes orphan rows", async () => {
    const photos = [
      row(photoHeaders, { album_ids: "album-1", photo_id: "photo-2" }),
      row(photoHeaders, { album_ids: "album-1", photo_id: "photo-1" }),
    ];
    const input = artifacts({ photos });
    input.reconciliation.desired_photo_ids = ["photo-1"];
    input.reconciliation.deleted_photo_ids = ["photo-2"];
    input.summary.reordered_photo_count = 1;
    const plan = await buildPlan(
      fakeSheets({ albums: [row(albumHeaders, albumRecord)], photos }),
      "spreadsheet-1",
      input,
    );
    const requests = buildSheetRequests(plan, { albums: 2, import_batches: 3, photos: 1 });

    assert.ok(requests.some((request) => request.sortRange));
    assert.ok(requests.some((request) => request.deleteDimension?.range?.dimension === "ROWS"));
    assert.equal(requests.filter((request) => request.deleteDimension?.range?.dimension === "COLUMNS").length, 1);
  });

  it("detects labeled content attached to the wrong photo after sorting", async () => {
    const expected = [
      record(
        photoHeaders,
        row(photoHeaders, { album_ids: "album-1;album-2", photo_id: "photo-1", scene_tags: "講者" }),
      ),
      record(photoHeaders, row(photoHeaders, { album_ids: "album-1", photo_id: "photo-2", scene_tags: "攤位" })),
    ];

    assert.doesNotThrow(() => assertPhotoRowsMatchExpected(expected, expected));
    assert.throws(
      () => assertPhotoRowsMatchExpected([{ ...expected[0], scene_tags: "攤位" }, expected[1]], expected),
      /scene_tags changed for photo photo-1/,
    );
  });
});
