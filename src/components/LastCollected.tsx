import { getLastCollected } from "@/lib/collected";
import { CollectedLine } from "@/components/CollectedLine";

// The "last collected" line, or nothing when the collector has never run or
// there is no database.
export async function LastCollected() {
  const collectedAt = await getLastCollected();
  return collectedAt ? <CollectedLine collectedAt={collectedAt} /> : null;
}
