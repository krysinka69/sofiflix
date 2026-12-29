import type { AddonEntry, EngineConfig, ListRule } from '@sofiflix/shared';

/** Points every mention of an add-on at its new id, and drops the ones that were not found. */
export function withIds(config: EngineConfig, ids: Map<string, string>): EngineConfig {
  const known = (list: string[]) => list.flatMap((id) => ids.get(id) ?? []);
  const { addon, ...others } = config.filters.attributes;
  const rule: ListRule = { require: known(addon.require), exclude: known(addon.exclude), prefer: known(addon.prefer), keep: known(addon.keep) };
  const seen = new Set<string>();
  return {
    ...config,
    addons: config.addons.flatMap((entry): AddonEntry[] => {
      const id = ids.get(entry.id);
      return id && !seen.has(id) && seen.add(id) ? [{ ...entry, id }] : [];
    }),
    filters: { ...config.filters, attributes: { ...others, addon: rule } },
    sorting: { ...config.sorting, scores: config.sorting.scores.flatMap((score) => (score.attribute !== 'addon' ? [score] : ids.has(score.value) ? [{ ...score, value: ids.get(score.value)! }] : [])) },
    dedupe: { ...config.dedupe, exempt: known(config.dedupe.exempt) },
  };
}

/** Forgets removed add-ons everywhere, so nothing keeps their stored link alive. */
export const withoutStrays = (config: EngineConfig): EngineConfig => withIds(config, new Map(config.addons.map(({ id }) => [id, id])));
