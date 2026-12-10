import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createSheetsService, quoteSheetName } from "./google-sheets-client.mjs";
import { googleSheetsSpreadsheetId } from "../core/project-config.mjs";
import { parseCsv } from "../core/csv-utils.mjs";
import { albumPhotoCountColumn, expectedSheetHeaders, fixedSheetNames, sheetWriteValue } from "./sheets-format.mjs";

export function normalizeSheetRow(row, length) {
  return Array.from({ length }, (_, index) => row[index] ?? "");
}

export function headersMatch(actual, expected) {
  return actual.length === expected.length && expected.every((header, index) => actual[index] === header);
}

export function rowsToRecords(rows, expectedHeaders) {
  const [headers, ...dataRows] = rows;
  if (!headers) {
    return [];
  }

  const normalizedHeaders = normalizeSheetRow(headers, expectedHeaders.length);
  if (!headersMatch(normalizedHeaders, expectedHeaders)) {
    throw new Error("sheet header does not match repo schema");
  }

  return dataRows.map((row) =>
    Object.fromEntries(expectedHeaders.map((header, index) => [header, String(row[index] ?? "")])),
  );
}

export async function readSheetRows(sheets, spreadsheetId, sheetName) {
  if (sheetName === "albums") {
    // Read the native count and the displayed IDs, dates and other fields in one snapshot.
    const { data } = await sheets.spreadsheets.get({
      spreadsheetId,
      ranges: [quoteSheetName(sheetName)],
      fields: "sheets(data(rowData(values(formattedValue,effectiveValue))))",
    });
    const grid = data.sheets?.[0]?.data?.[0]?.rowData ?? [];
    const rows = grid.map(({ values = [] }) => {
      const lastCell = values.findLastIndex((cell) => cell.effectiveValue || cell.formattedValue !== undefined);
      return values.slice(0, lastCell + 1).map((cell, column) => {
        if (column === albumPhotoCountColumn) return cell.effectiveValue?.numberValue ?? cell.formattedValue ?? "";
        return cell.formattedValue ?? "";
      });
    });
    while (rows.at(-1)?.length === 0) rows.pop();
    return rows;
  }
  const response = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${quoteSheetName(sheetName)}!A:ZZ`,
  });
  return response.data.values ?? [];
}

export async function readInputSheets(inputDir) {
  const sheets = [];
  for (const sheetName of fixedSheetNames) {
    const path = join(inputDir, `${sheetName}.csv`);
    const rows = parseCsv(await readFile(path, "utf8"));
    const headers = expectedSheetHeaders[sheetName];
    if (!rows.length) throw new Error(`${path} is empty`);
    if (!headersMatch(rows[0], headers)) throw new Error(`${path} headers do not match expected ${sheetName} headers`);

    if (sheetName === "albums") {
      for (const row of rows.slice(1)) {
        row[albumPhotoCountColumn] = sheetWriteValue(sheetName, "photo_count", row[albumPhotoCountColumn]) ?? "";
      }
    }
    sheets.push({ dataRows: rows.length - 1, path, rows, sheetName });
  }
  return sheets;
}

export async function verifyWrittenSheets(sheets, spreadsheetId, inputSheets) {
  const failures = [];
  for (const { sheetName, rows: expected } of inputSheets) {
    const rows = await readSheetRows(sheets, spreadsheetId, sheetName);
    if (rows.length !== expected.length || !headersMatch(rows[0] ?? [], expected[0])) {
      failures.push(sheetName);
    } else if (
      sheetName === "albums" &&
      rows
        .slice(1)
        .some((row, index) => (row[albumPhotoCountColumn] ?? "") !== (expected[index + 1][albumPhotoCountColumn] ?? ""))
    ) {
      failures.push("albums.photo_count");
    }
  }
  if (failures.length) throw new Error(`write verification failed for: ${failures.join(", ")}`);
}

export async function readSheetRecords({ sheets, sheetName, spreadsheetId = googleSheetsSpreadsheetId } = {}) {
  if (!spreadsheetId) {
    throw new Error("Set googleSheets.spreadsheetId in config/project.json or pass --spreadsheet-id");
  }
  const expectedHeaders = expectedSheetHeaders[sheetName];
  if (!expectedHeaders) {
    throw new Error(`Unknown fixed sheet name: ${sheetName}`);
  }

  const sheetsService = sheets ?? (await createSheetsService());
  const rows = await readSheetRows(sheetsService, spreadsheetId, sheetName);
  if (rows.length === 0) {
    throw new Error(`${sheetName} is empty; expected a header row`);
  }

  try {
    return rowsToRecords(rows, expectedHeaders);
  } catch (error) {
    throw new Error(`${sheetName} ${error.message}`, { cause: error });
  }
}
