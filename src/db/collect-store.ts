// The collector's store, backed by the database (src/db/queries.ts).
// The collector itself only knows the CollectStore shape, so its tests can
// hand it an in-memory stand-in instead.

import type { CollectStore } from "../collect/collect.ts";
import {
  filingsAwaitingText,
  insertFilingDetails,
  insertFilings,
  knownAccessions,
  saveDocumentTexts,
  selectFilingDetails,
  upsertAnnouncements,
  type Database,
} from "./queries.ts";

export function createCollectStore(db: Database): CollectStore {
  return {
    knownAccessions: (cik) => knownAccessions(db, cik),
    insertFilings: (rows) => insertFilings(db, rows),
    filingsAwaitingText: (cik, since, skipForms) => filingsAwaitingText(db, cik, since, skipForms),
    saveDocumentTexts: (accession, docs) => saveDocumentTexts(db, accession, docs),
    hasFilingDetails: async (accession) => (await selectFilingDetails(db, accession)) !== null,
    insertFilingDetails: (accession, cik, details) => insertFilingDetails(db, accession, cik, details),
    upsertAnnouncements: (cik, items) => upsertAnnouncements(db, cik, items),
  };
}
