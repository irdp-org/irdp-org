import "server-only";
import type { docs_v1 } from "googleapis";
import { driveClient, docsClient } from "./google-sa";
import { DRIVE_FOLDER_ID, shareByLink } from "./google-drive";

/** Extracts the document id from a generated `docs.google.com/document/d/<id>/edit` URL. */
export function docIdFromUrl(url: string): string | null {
  return url.match(/\/d\/([^/]+)/)?.[1] ?? null;
}

/**
 * Generate a document from a Google Docs template:
 *   1. copy the template into the shared Drive folder (or `folderId`, if given)
 *   2. replace every {{placeholder}} with the provided value
 *   3. make it link-viewable and return the edit URL
 *
 * The template file must be shared with the service account (Editor).
 * Placeholders in the template use double braces, e.g. {{ผู้จอง}}.
 *
 * `folderId` defaults to the flat shared root — pass one from
 * getOrCreatePath/getOrCreateDatedFolder (lib/google-drive.ts) to keep
 * generated docs organized by module/date/person instead of all landing in
 * one undifferentiated folder.
 */
export async function generateDocFromTemplate(
  templateId: string,
  name: string,
  replacements: Record<string, string | null | undefined>,
  folderId: string = DRIVE_FOLDER_ID
): Promise<{ id: string; url: string }> {
  const drive = driveClient();

  const copy = await drive.files.copy({
    fileId: templateId,
    requestBody: { name, parents: [folderId] },
    supportsAllDrives: true,
    fields: "id",
  });
  const id = copy.data.id!;

  const requests = Object.entries(replacements).map(([key, val]) => ({
    replaceAllText: {
      containsText: { text: `{{${key}}}`, matchCase: false },
      replaceText: (val ?? "").toString(),
    },
  }));
  if (requests.length) {
    await docsClient().documents.batchUpdate({ documentId: id, requestBody: { requests } });
  }

  // Editable by link — these are internal forms meant to be filled in/corrected by
  // whoever created them, approvers, and admins. Never throws: if a Shared Drive
  // refuses outside sharing it falls back to irdp.org-only, then to members only.
  await shareByLink(id, "writer");

  return { id, url: `https://docs.google.com/document/d/${id}/edit` };
}

/**
 * Fill a 3-column item table (วันที่ | รายการ | จำนวนเงิน) that already has
 * exactly 1 header row, 1 template data row (its middle cell holding the
 * `{{markerPlaceholder}}` text), and 1 total row directly below it — no
 * spacer rows in between, which matters: duplicating/filling rows by
 * rowIndex only stays correct if row positions don't shift from something
 * else sitting between the data row and the total row.
 *
 * For N items: duplicates the data row N-1 more times (clean table, no
 * merged cells, so Docs copies the row's formatting safely), then fills
 * every row's 3 cells bottom-to-top / right-to-left so earlier text
 * insertions never invalidate indices already queued for later requests.
 */
export async function fillItemTable(
  documentId: string,
  markerPlaceholder: string,
  items: { date: string; detail: string; amount: string }[]
): Promise<void> {
  if (items.length === 0) return;
  const docs = docsClient();

  let doc = await docs.documents.get({ documentId });
  const tableEl = doc.data.body?.content?.find(
    (c) =>
      c.table &&
      c.table.tableRows?.some((row) =>
        row.tableCells?.some((cell) =>
          (cell.content ?? []).some((p) =>
            (p.paragraph?.elements ?? []).some((e) => (e.textRun?.content ?? "").includes(markerPlaceholder))
          )
        )
      )
  );
  if (!tableEl?.table || tableEl.startIndex == null) return;
  const tableStart = tableEl.startIndex;

  // Locate the marker row (data row) by scanning for the cell text.
  const dataRowIdx = tableEl.table.tableRows!.findIndex((row) =>
    row.tableCells?.some((cell) =>
      (cell.content ?? []).some((p) => (p.paragraph?.elements ?? []).some((e) => (e.textRun?.content ?? "").includes(markerPlaceholder)))
    )
  );
  if (dataRowIdx < 0) return;

  if (items.length > 1) {
    const insertReqs = Array.from({ length: items.length - 1 }, (_, i) => ({
      insertTableRow: {
        tableCellLocation: { tableStartLocation: { index: tableStart }, rowIndex: dataRowIdx + i, columnIndex: 0 },
        insertBelow: true,
      },
    }));
    await docs.documents.batchUpdate({ documentId, requestBody: { requests: insertReqs } });
  }

  doc = await docs.documents.get({ documentId });
  const refreshedTable = doc.data.body?.content?.find((c) => c.table && c.startIndex === tableStart)?.table;
  if (!refreshedTable?.tableRows) return;

  const fillReqs: object[] = [];
  for (let i = items.length - 1; i >= 0; i--) {
    const row = dataRowIdx + i;
    const it = items[i];
    const cells = refreshedTable.tableRows[row].tableCells!;

    const amountStart = cells[2].startIndex! + 1;
    fillReqs.push({ insertText: { location: { index: amountStart }, text: it.amount } });
    fillReqs.push({
      updateParagraphStyle: {
        range: { startIndex: amountStart, endIndex: amountStart + it.amount.length },
        paragraphStyle: { alignment: "END" },
        fields: "alignment",
      },
    });

    const detailStart = cells[1].startIndex! + 1;
    const detailEnd = cells[1].endIndex! - 1;
    if (detailEnd > detailStart) {
      fillReqs.push({ deleteContentRange: { range: { startIndex: detailStart, endIndex: detailEnd } } });
    }
    fillReqs.push({ insertText: { location: { index: detailStart }, text: it.detail } });

    // date is left blank by the caller for repeat rows on the same day
    // (shown once per day) — only insert/center when there's actually text.
    if (it.date) {
      const dateStart = cells[0].startIndex! + 1;
      fillReqs.push({ insertText: { location: { index: dateStart }, text: it.date } });
      fillReqs.push({
        updateParagraphStyle: {
          range: { startIndex: dateStart, endIndex: dateStart + it.date.length },
          paragraphStyle: { alignment: "CENTER" },
          fields: "alignment",
        },
      });
    }
  }
  if (fillReqs.length) {
    await docs.documents.batchUpdate({ documentId, requestBody: { requests: fillReqs } });
  }
}

/**
 * Find a literal marker (e.g. "{{ลายเซ็นผู้อนุมัติ}}") anywhere in the doc
 * body — including inside table cells — delete it, and insert an inline
 * image in its place. Template convention: style the marker text white so
 * the page still looks correct even if stamping never runs (e.g. a claim
 * that's rejected, or an approver with no signature on file yet).
 *
 * Returns false (no-op, no error) if the marker isn't found — callers may
 * call this speculatively on templates that don't define this slot.
 */
export async function stampSignatureAtMarker(
  documentId: string,
  marker: string,
  imageUrl: string,
  size: { width: number; height: number } = { width: 90, height: 36 }
): Promise<boolean> {
  const docs = docsClient();
  const doc = await docs.documents.get({ documentId });

  const findStart = (content: docs_v1.Schema$StructuralElement[] | undefined): number | null => {
    for (const el of content ?? []) {
      for (const e of el.paragraph?.elements ?? []) {
        const text = e.textRun?.content ?? "";
        const idx = text.indexOf(marker);
        if (idx >= 0 && e.startIndex != null) return e.startIndex + idx;
      }
      for (const row of el.table?.tableRows ?? []) {
        for (const cell of row.tableCells ?? []) {
          const found = findStart(cell.content);
          if (found != null) return found;
        }
      }
    }
    return null;
  };

  const start = findStart(doc.data.body?.content);
  if (start == null) return false;

  await docs.documents.batchUpdate({
    documentId,
    requestBody: {
      requests: [
        { deleteContentRange: { range: { startIndex: start, endIndex: start + marker.length } } },
        {
          insertInlineImage: {
            location: { index: start },
            uri: imageUrl,
            objectSize: { width: { magnitude: size.width, unit: "PT" }, height: { magnitude: size.height, unit: "PT" } },
          },
        },
      ],
    },
  });
  return true;
}

/** Append evidence images to the end of a Google Doc (best-effort — a failed
 * fetch of one image won't abort the rest or the doc). imageUrls must be
 * publicly fetchable image URLs (e.g. Drive thumbnail links). */
export async function appendImagesToDoc(documentId: string, imageUrls: string[]): Promise<void> {
  const docs = docsClient();
  for (const uri of imageUrls) {
    try {
      const doc = await docs.documents.get({ documentId });
      const content = doc.data.body?.content ?? [];
      const endIndex = content.length ? (content[content.length - 1].endIndex ?? 1) : 1;
      const at = Math.max(1, endIndex - 1);
      await docs.documents.batchUpdate({
        documentId,
        requestBody: {
          requests: [
            { insertText: { location: { index: at }, text: "\n" } },
            {
              insertInlineImage: {
                location: { index: at + 1 },
                uri,
                objectSize: { width: { magnitude: 350, unit: "PT" }, height: { magnitude: 260, unit: "PT" } },
              },
            },
          ],
        },
      });
    } catch (err) {
      console.error("[google-docs] appendImage failed", err);
    }
  }
}
