import { isRecord } from '@/lib/isRecord';
import { BASE_STAT_KEYS, PERSISTED_KEYS, sanitizeSave, type PersistedGame } from '@/lib/sanitizeSave';
import { BUILDINGS_FLAG } from '@/config/buildings';
import { upgradeBody } from '@/lib/saveUpgrade';
import { MAX_OWNED_TILES, inRange, ownedRowMajor, tileKey, type World } from '@/utils/world';

/**
 * The save format: one plain text line that is the same in browser storage and in the cloud upload.
 *
 *     IDLZ2.<base64 of the UTF-8 JSON>.<8 hex check code>
 *
 * The JSON is `{ v, t, s }`: `v` the schema version, `t` the time it was written (ms), `s` the game. The check code
 * only catches a copy that was cut off or mangled (it is not a secret); what keeps a hand-edited save honest is
 * `sanitizeSave`, which rejects anything the game cannot produce and recomputes everything derived.
 *
 * The game inside is stored compactly and without derived values:
 *   - the map is only the OWNED tiles, as runs: `land` is a list of `[y, x0, letters]` (one letter per biome, for the
 *     tiles x0, x0 + 1, ... of row y) and `extra` lists the tiles that carry more than a biome, `[x, y, { level?, chest? }]`. A 50,000-tile map is about 60 KB of text. Coordinates may be negative.
 *   - level, activeChests, previousLevel, tile upgrade costs and combat stats are left out (rebuilt on load).
 *
 * A save of a newer schema than this game's is refused ("update the game"). An older one is upgraded by the chain in `src/lib/saveUpgrade.ts` (a pure step per version, run on read) and refused only when no path up exists.
 * When the format changes in a way an additive change cannot express (a renamed, moved or reinterpreted field), bump SAVE_SCHEMA and add the step; every other change (a new optional field, a new id, a new resource, a changed
 * number) needs no bump: add the field to PERSISTED_KEYS and let `sanitizeSave` accept it with a default. See `docs/plan/save-compatibility.md`.
 */

/**
 * The save in the browser. **Text format**: `IDLZ2.` + base64(UTF-8 JSON) + `.` + 8-digit FNV check. Not encrypted; the check only catches cut-off text. A newer schema is refused, an older one is upgraded by `SAVE_UPGRADES` (empty today: every older save is refused). Max text 3,000,000 characters.
 * The map is compact (only owned tiles, as runs per row, plus `extra` for tiles with a level or chest); derived values (level, combat stats, tile upgrade costs, active chest count) are rebuilt on load.
 * Not saved: monsters and the open fight (the server's).
 *
 * @category Saves & Server/The save
 * @order 1
 * @see PERSISTED_KEYS, sanitizeSave
 */
export const SAVE_SCHEMA = 7;
export const SAVE_PREFIX = 'IDLZ2.';

/** Longer than any real save by far; stops a pasted novel from freezing the page. */
const MAX_SAVE_CHARS = 3_000_000;

/** Values that are recomputed from the rest of the game on load, so they are not written. */
const NOT_WRITTEN = new Set<string>(['tiles', 'level', 'previousLevel', 'activeChests', 'characterStats']);

export type SaveBody = Record<string, unknown>;

/** One letter per biome in the compact land. Frozen: never change or reuse a letter (a test checks every biome has one). */
export const BIOME_CODES: Readonly<Record<string, string>> = {
	castle: 'K',
	forest: 'f',
	plains: 'p',
	hills: 'h',
	swamp: 's',
	tundra: 't',
	lake: 'l',
	coast: 'c',
	// the rebirth biomes (`BIOME_CODES`); all live since IDL-258 (config/biomeStage.ts), the letters are frozen
	jungle: 'j',
	fields: 'd',
	orchard: 'o',
	blight: 'b',
	battlefield: 'w',
	lava: 'v', // IDL-371, rebirth 6
};
const CODE_BIOMES = new Map(Object.entries(BIOME_CODES).map(([biome, code]) => [code, biome]));

/** The map as it is written (see the header): runs per row plus the tiles with extras. */
export interface PackedLand {
	land: [number, number, string][];
	extra: [number, number, SaveBody][];
}

interface LandCell {
	x: number;
	y: number;
	biome: string;
	level?: unknown;
	chest?: boolean;
	building?: string;
	buildingLevel?: number;
}

/** Packs cells that are already ordered by row, then column. */
const packCells = (cells: Iterable<LandCell>): PackedLand => {
	const land: [number, number, string][] = [];
	const extra: [number, number, SaveBody][] = [];
	let runY = 0;
	let runX0 = 0;
	let runNext = 0;
	let letters = '';
	for (const cell of cells) {
		const code = BIOME_CODES[cell.biome];
		if (!code) throw new Error(`the biome ${cell.biome} has no save letter`);
		if (letters && cell.y === runY && cell.x === runNext) {
			letters += code;
			runNext++;
		} else {
			if (letters) land.push([runY, runX0, letters]);
			runY = cell.y;
			runX0 = cell.x;
			runNext = cell.x + 1;
			letters = code;
		}
		if (cell.level !== undefined || cell.chest || cell.building) {
			const props: SaveBody = {};
			if (cell.level !== undefined) props.level = cell.level;
			if (cell.chest) props.chest = true;
			// the building system (flag on only): `building` is the catalog id and `bl` its level, written only above level 1
			if (cell.building) {
				props.building = cell.building;
				if (cell.buildingLevel !== undefined && cell.buildingLevel > 1) props.bl = cell.buildingLevel;
			}
			extra.push([cell.x, cell.y, props]);
		}
	}
	if (letters) land.push([runY, runX0, letters]);
	return { land, extra };
};

const packedCache = new WeakMap<World, PackedLand>();

/** The map of a World in the save layout. Cached per World: autosaves that only change resources do not repack it. */
export const packLand = (world: World): PackedLand => {
	let packed = packedCache.get(world);
	if (!packed) {
		packed = packCells(
			(function* () {
				for (const { x, y, tile } of ownedRowMajor(world)) {
					yield {
						x,
						y,
						biome: tile.biome,
						level: tile.level,
						chest: tile.hasChest,
						...(BUILDINGS_FLAG.enabled && tile.building ? { building: tile.building, buildingLevel: tile.buildingLevel } : {}),
					};
				}
			})(),
		);
		packedCache.set(world, packed);
	}
	return packed;
};

// ---- text helpers ------------------------------------------------------------------------------------------

const toBase64 = (bytes: Uint8Array): string => {
	let binary = '';
	for (let i = 0; i < bytes.length; i += 0x8000) {
		binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	}
	return btoa(binary);
};

const fromBase64 = (text: string): Uint8Array => {
	const binary = atob(text);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
	return bytes;
};

/** FNV-1a, 32 bit: enough to notice a truncated or garbled copy. */
const checkCode = (text: string): string => {
	let hash = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		hash ^= text.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193) >>> 0;
	}
	return hash.toString(16).padStart(8, '0');
};

// ---- game <-> compact body --------------------------------------------------------------------------------------

export const packBody = (state: PersistedGame): SaveBody => {
	const body: SaveBody = {};
	for (const key of PERSISTED_KEYS) if (!NOT_WRITTEN.has(key)) body[key] = state[key];

	const stats = state.characterStats as unknown as Record<string, number>;
	const characterStats: Record<string, number> = { availablePoints: stats.availablePoints };
	for (const key of BASE_STAT_KEYS) characterStats[key] = stats[key];
	body.characterStats = characterStats;

	if (BUILDINGS_FLAG.enabled) {
		body.buildingUpgrades = state.buildingUpgrades ?? [];
		// the Idols' levels (kept across rebirths); written only once one was learned
		if (state.idolLevels && Object.keys(state.idolLevels).length > 0) body.idolLevels = state.idolLevels;
	}

	// the biomes the account has met: written only once there is one, so a save without it is unchanged
	if (state.discovered && state.discovered.length > 0) body.discovered = state.discovered;

	const { land, extra } = packLand(state.tiles);
	body.land = land;
	body.extra = extra;
	return body;
};

// `building` and `bl` are always read, but kept only while the building system is on (BUILDINGS_FLAG): saves written before the old buildings were removed (IDL-259), and saves written with the flag on, load with the flag off minus their buildings
const EXTRA_KEYS = new Set(['level', 'building', 'bl', 'chest']);

/**
 * The body as `sanitizeSave` reads it: the runs are expanded to one `{ x, y, biome, level?, chest? }` entry per
 * tile (sanitizeSave checks those: duplicates, the castle, connectivity, what a tile may carry). Only the layout is checked
 * here; a layout error is returned as text.
 */
export const unpackBody = (body: SaveBody): { raw: SaveBody } | { error: string } => {
	const rows = body.land;
	if (!Array.isArray(rows)) return { error: 'the land list is missing' };
	const entries: SaveBody[] = [];
	const byKey = new Map<number, SaveBody>();
	for (const row of rows) {
		if (!Array.isArray(row) || row.length !== 3) return { error: 'a land row is malformed' };
		const [y, x0, letters] = row;
		if (!Number.isInteger(y) || !Number.isInteger(x0) || typeof letters !== 'string' || letters.length === 0) {
			return { error: 'a land row is malformed' };
		}
		if (entries.length + letters.length > MAX_OWNED_TILES) return { error: 'too many tiles' };
		if (!inRange(x0, y) || !inRange(x0 + letters.length - 1, y)) return { error: 'a land row is off the map' };
		for (let i = 0; i < letters.length; i++) {
			const biome = CODE_BIOMES.get(letters[i]);
			if (!biome) return { error: 'a land row has an unknown biome letter' };
			const entry: SaveBody = { x: x0 + i, y, biome };
			entries.push(entry);
			byKey.set(tileKey(x0 + i, y), entry);
		}
	}
	const extra = body.extra === undefined ? [] : body.extra;
	if (!Array.isArray(extra)) return { error: 'the extra list is malformed' };
	for (const item of extra) {
		if (!Array.isArray(item) || item.length !== 3 || !isRecord(item[2])) return { error: 'an extra entry is malformed' };
		const [x, y, props] = item;
		if (!Number.isInteger(x) || !Number.isInteger(y) || !inRange(x, y)) return { error: 'an extra entry is off the map' };
		const entry = byKey.get(tileKey(x, y));
		if (!entry) return { error: 'an extra entry is for a tile that is not there' };
		// a key this version does not know (a property a later release put on a tile) is ignored, never a reason to refuse the save
		for (const [key, value] of Object.entries(props)) if (EXTRA_KEYS.has(key)) entry[key] = value;
	}
	const { land: _land, extra: _extra, ...rest } = body;
	void _land;
	void _extra;
	return { raw: { ...rest, land: entries } };
};

// ---- encode / decode ---------------------------------------------------------------------------------------------

/** Wraps any `{ v, t, s }` object as save text. Only encodeSave, the cloud pipeline and tests (older / newer schemas) need this. */
export const sealWire = (wire: unknown): string => {
	const payload = toBase64(new TextEncoder().encode(JSON.stringify(wire)));
	return `${SAVE_PREFIX}${payload}.${checkCode(payload)}`;
};

export const encodeSave = (state: PersistedGame, now: number = Date.now()): string => sealWire({ v: SAVE_SCHEMA, t: now, s: packBody(state) });

export type DecodeResult = { ok: true; state: PersistedGame; savedAt: number | null; schema: number } | { ok: false; reason: string };

const bad = (reason: string): DecodeResult => ({ ok: false, reason });

/** Everything that can go wrong with a pasted or stored save becomes a readable reason, never an exception. */
export const decodeSave = (text: string): DecodeResult => {
	// Pasting often adds line breaks, spaces or quotes around the text
	const clean = text.replace(/\s+/g, '').replace(/^["'`]+|["'`]+$/g, '');
	if (clean.length > MAX_SAVE_CHARS) return bad('This text is far too long to be a save.');
	if (!clean.startsWith(SAVE_PREFIX)) return bad('This is not an idlarz save (it should start with IDLZ2.).');

	const rest = clean.slice(SAVE_PREFIX.length);
	const dot = rest.lastIndexOf('.');
	const payload = dot < 0 ? '' : rest.slice(0, dot);
	if (!payload || checkCode(payload) !== rest.slice(dot + 1)) {
		return bad('The save text is damaged or was cut off. Copy it again completely.');
	}

	let wire: unknown;
	try {
		wire = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(fromBase64(payload)));
	} catch {
		return bad('The save text is damaged and cannot be read.');
	}
	if (!isRecord(wire) || !Number.isInteger(wire.v) || (wire.v as number) < 1 || !isRecord(wire.s)) {
		return bad('The save has an unknown layout.');
	}
	const schema = wire.v as number;
	if (schema > SAVE_SCHEMA) return bad('This save was made by a newer version of the game. Update the game first.');
	let body: SaveBody = wire.s;
	if (schema < SAVE_SCHEMA) {
		// an older schema is upgraded step by step (src/lib/saveUpgrade.ts); with no path up it is the old "older season" refusal
		const upgraded = upgradeBody(wire.s, schema, SAVE_SCHEMA);
		if (!upgraded.ok) return bad('This save is from an older season of the game and can no longer be loaded. Start a new game.');
		body = upgraded.body;
	}

	const unpacked = unpackBody(body);
	if ('error' in unpacked) return bad(`The save contains impossible data (${unpacked.error}).`);

	const result = sanitizeSave(unpacked.raw);
	if (!result.ok) return bad(`The save contains impossible data (${result.reason}).`);
	return {
		ok: true,
		state: result.state,
		savedAt: typeof wire.t === 'number' && Number.isFinite(wire.t) ? wire.t : null,
		schema,
	};
};
