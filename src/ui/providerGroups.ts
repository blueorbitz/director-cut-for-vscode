// Grouping of models by provider for the two-step pickers (providerPick.ts). Pure, no VS Code.
import type { ChatModel } from '../agent/modelClient';

export interface ProviderGroup {
  vendor: string;
  models: ChatModel[];
}

/** Models grouped by vendor, vendors sorted by name. Pure. */
export function groupByVendor(models: readonly ChatModel[]): ProviderGroup[] {
  const map = new Map<string, ChatModel[]>();
  for (const m of models) map.set(m.vendor, [...(map.get(m.vendor) ?? []), m]);
  return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([vendor, list]) => ({ vendor, models: list }));
}

/** "copilot" -> "Copilot". A vendor id is shown as the provider name. */
export const providerLabel = (vendor: string): string => (vendor ? vendor.charAt(0).toUpperCase() + vendor.slice(1) : 'Unknown');
