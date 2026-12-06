# Enemies (hand-supplied monster art)

Generated monster images live here, **not** produced by any script in `scripts/pixel/`.

Layout: `public/pixel/enemies/<biome>/<monster-id>.png`, one folder per biome, bosses included.

- `<biome>`: lower-case `BIOMES` key (`plains forest hills swamp tundra coast lake`, later `jungle fields orchard blight battlefield`).
- `<monster-id>`: kebab-case of the catalog id in `src/catalog/monsters.ts` (`garbageOgre` -> `garbage-ogre`). Bosses start with `boss-` (`boss-mire-matriarch`).
- PNG, transparent background, one creature, full body, original generated size (about 64 px).
- Frames for a later animation: `<monster-id>@2.png`, `@3.png`.

The roster and its `enabled` flag are in `src/catalog/monsters.ts`; `tests/monsters/monsterCatalog.test.ts` checks that every entry marked `art: true` has its file here.

On-map size: `src/config/monsterArtSize.ts` (px per monster id, with a default per grade). `MonsterSprite` reads it for any monster with `art` set, so when a monster is enabled (docs/plan/20-monster-families-and-rewards.md) its in-game sprite should pass `art: <catalog id>` and keeps the size tuned in the map lab.

## Unsorted files (2026-11-16)

Drops from Sprite Fusion that still carry their tool names and are not named by the catalog: `sprite-fusion-<hash>.png` in `battlefield/`, `blight/`, `fields/`, `lava/`, `orchard/`, `swamp/` and `tundra/`; `boss.png` in `battlefield/`, `blight/`, `fields/` and `orchard/`; `blight/xas.png`. Rename each to its `<monster-id>.png` when its monster is added to `src/catalog/monsters.ts`, or delete it. (The Lava Fields shipped in 0.9.14; see below.)

## Hills, jungle and lake (2026-11-18)

The hills sheet was cut into the nine hills sprites (`hill-ogre`, `highland-gnoll`, `ridge-gryphon`, `cliff-harpy`, `crag-mantis`, `stony-kobold`, `slate-gargoyle`, `heather-drake` and the boss `boss-rock-troll`, each with a clear 1 px margin) and `mawhorn-brute.png` came in from the `monsters` pack (since removed from the repository); `jungle/boss-brainstorm.png` and `lake/tidepool-golem.png` are the two former `BRAINSTORM.png` files. The stand-in monsters they replace stay in the code as retired ids (`RETIRED_MONSTERS` in `src/config/combatConfig.ts`) and never spawn.

## Hills and blight art swap (2026-11-18)

`hills/magma-knight.png` was a byte-for-byte copy of `battlefield/boss-cinder-warlord.png` and `blight/blighted-husk.png` of `swamp/toxic-zombie.png`; both, and `hills/magma-crab.png`, were removed (the Magma Knight, Magma Crab and Blighted Husk are retired ids now, `RETIRED_MONSTERS`). New: `hills/quarry-rat-knight.png` and `blight/sporeback-ogre.png` (supplied by the owner in chat), `battlefield/frost-flame-knight.png` and `orchard/mushroom-wizard.png` (from the `monsters` pack, since removed from the repository, `). No two monsters share a picture.

## Four stand-ins replaced (2026-11-19)

Supplied by the owner in chat, each with a 1 px clear margin added: `forest/pinecone-warden.png` (a blue spiked, fanged plant), `hills/cairn-sentinel.png` (a stone watchtower with a blue brazier), `fields/millstone-golem.png` (a grey stone creature) and `swamp/bogfire-wisp.png`, which is now a sludge cyclops: the id `bogfireWisp` stays (ids are append-only) but the monster is called **Sludge Cyclops**, with new lore and tags (`catalog/monsterMeta.ts`). Its stats and loot are unchanged.

## Last sixteen stand-ins replaced (2026-12-02)

Supplied by the owner (Sprite Fusion, 64 px; a 1 px clear margin added where the picture touched the edge): `plains/gravel-quail`, `plains/stonehorn-bison`, `forest/ember-squirrel`, `hills/quarry-drake`, `hills/highland-gnoll`, `tundra/glacier-yeti`, `coast/tideglass-jelly`, `coast/barnacle-brute`, `lake/silt-eel`, `lake/lilypad-warden`, `jungle/vinewhip-panther`, `jungle/mossback-idol`, `fields/crow-marshal`, `orchard/rootbound-gardener`, `blight/spore-hound` and `battlefield/banner-wraith`. Every one of the 72 monsters that can spawn (5 normal + 1 boss in each of the 12 biomes) now has real art; `placeholder/silhouette.png` is only shown for the retired ids.

## Lava Fields (2026-12-06)

The six monsters of the Lava Fields (rebirth 6, IDL-371) are existing pictures recoloured to the lava palette (owner decision: a gradient map on the shading, so the outline and the detail stay): `lava/boss-magma-tyrant` from `tundra/boss-winter-wyrm`, `lava/cinder-hound` from `blight/spore-hound`, `lava/magma-ooze` from `swamp/bogfire-wisp`, `lava/molten-golem` from `lake/tidepool-golem`, `lava/ash-wraith` from `tundra/rime-wraith` and `lava/obsidian-brute` from `hills/mawhorn-brute`. Each is a new id; the source monsters keep their own pictures.
