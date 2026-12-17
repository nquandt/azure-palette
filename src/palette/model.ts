import { resourceLabel } from '../shared/resourceTypes.ts';
import type { ResourceTuple } from '../shared/types.ts';
import type { SearchItem } from './search.ts';
import { detectEnv, typeSynonyms, unpackTags } from './enrich.ts';

export function toSearchItem(row: ResourceTuple, subNames: Record<string, string>): SearchItem {
  const [id, name, type, rg, sub, loc, kind, tags = ''] = row;
  const label = resourceLabel(type, kind);
  const subName = subNames[sub] ?? sub;
  const syn = typeSynonyms(type, kind);
  const tagMap = unpackTags(tags);
  return {
    id,
    name,
    type,
    typeLabel: label,
    rg,
    sub,
    subName,
    loc,
    kind,
    idL: id.toLowerCase(),
    nameL: name.toLowerCase(),
    typeL: type.toLowerCase(),
    typeLabelL: label.toLowerCase(),
    rgL: rg.toLowerCase(),
    subNameL: subName.toLowerCase(),
    locL: loc.toLowerCase(),
    env: detectEnv(name, rg, subName, tagMap),
    tagsL: tags.toLowerCase(),
    tagValsL: [...tagMap.values()].join(' ').toLowerCase(),
    syn,
    ctxKey: `${type.toLowerCase()}\u0001${kind.toLowerCase()}\u0001${rg.toLowerCase()}\u0001${subName.toLowerCase()}\u0001${loc.toLowerCase()}`,
  };
}
