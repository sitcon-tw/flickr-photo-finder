import { albumHeaders, importBatchHeaders, photoHeaders } from "../core/photo-schema.mjs";

export const albumPhotoCountColumn = albumHeaders.indexOf("photo_count");

export function sheetWriteValue(sheetName, field, value) {
  const text = String(value ?? "");
  if (sheetName !== "albums" || field !== "photo_count") return text;
  if (text === "") return null;

  const count = Number(text);
  if (!Number.isSafeInteger(count) || count < 0 || String(count) !== text) {
    throw new Error(`albums.photo_count must be a non-negative integer representable in Sheets, got "${text}"`);
  }
  return count;
}

export const fixedSheetNames = ["photos", "albums", "import_batches", "taxonomy", "sponsorship_items"];

export const taxonomyHeaders = ["taxonomy_key", "value", "label_zh", "order"];

export const sponsorshipItemHeaders = [
  "item_id",
  "name_zh",
  "name_en",
  "category",
  "order",
  "quantity",
  "unit",
  "deadline",
  "talent_recruitment_zh",
  "brand_exposure_zh",
  "product_promotion_zh",
  "sub_item_name_zh",
  "sub_item_name_en",
  "sub_item_price",
  "sub_item_remaining",
];

export const expectedSheetHeaders = {
  photos: photoHeaders,
  albums: albumHeaders,
  import_batches: importBatchHeaders,
  taxonomy: taxonomyHeaders,
  sponsorship_items: sponsorshipItemHeaders,
};
