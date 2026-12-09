import React, { useMemo, useState } from 'react';
import { SearchInput, Tabs } from '../../../packages/design-system/src/components/primitives';
import { ITEM_CATALOG } from '@/catalog';
import { pixelIconSrc } from '@/config/pixelIcons';
import { GLOSSARY_TABS, glossaryEntries, type GlossaryEntry, type GlossaryTab } from '@/lib/glossary';
import { itemIconName } from './itemUi';
import { resourceIconUrl } from './hero/recipeUi';
import GameWindow from './GameWindow';
import '@/styles/Glossary.css';

const iconSrc = (entry: GlossaryEntry): string | null => {
	if (entry.icon.kind === 'resource') return resourceIconUrl(entry.icon.key);
	if (entry.icon.kind === 'item') {
		const def = ITEM_CATALOG[entry.icon.key];
		return def ? pixelIconSrc(itemIconName(def)) : null;
	}
	return entry.icon.key || null;
};

const matches = (entry: GlossaryEntry, query: string) => {
	if (!query) return true;
	const q = query.toLowerCase();
	return entry.name.toLowerCase().includes(q) || entry.lines.some((line) => line.text.toLowerCase().includes(q));
};

/**
 * The Glossary window (the "?" button in the top bar): what every resource, biome, building and Idol, and legendary is, generated from the catalogs (`lib/glossary.ts`), with a search over names and text. Read-only.
 * The legendaries' story (`catalog/items/lore.ts`) is shown here in full.
 */
const GlossaryWindow: React.FC = () => {
	const [tab, setTab] = useState<GlossaryTab>('resources');
	const [query, setQuery] = useState('');
	const entries = useMemo(() => glossaryEntries(tab), [tab]);
	const shown = entries.filter((entry) => matches(entry, query.trim()));

	return (
		<GameWindow
			id='glossary'
			title='Glossary'
			width={720}
			height={620}
			bar={<Tabs active={tab} onChange={(id) => setTab(id as GlossaryTab)} items={GLOSSARY_TABS.map((t) => ({ id: t.id, label: t.label }))} />}
		>
			<div className='glossary'>
				<SearchInput value={query} onChange={setQuery} placeholder='Search' label='Search the glossary' />
				{shown.length === 0 ? (
					<p className='ds-dim glossary-empty'>Nothing matches “{query}”.</p>
				) : (
					<ul className='glossary-list' data-testid='glossary-list'>
						{shown.map((entry) => {
							const src = iconSrc(entry);
							return (
								<li key={entry.id} className='glossary-entry' data-tier={entry.tier}>
									<div className='glossary-head'>
										{src ? (
											// eslint-disable-next-line @next/next/no-img-element
											<img className='glossary-icon' src={src} alt='' data-tier={entry.tier} />
										) : null}
										<h4 className='glossary-name'>{entry.name}</h4>
									</div>
									<dl className='glossary-lines'>
										{entry.lines.map((line) => (
											<React.Fragment key={line.label}>
												<dt>{line.label}</dt>
												<dd>{line.text}</dd>
											</React.Fragment>
										))}
									</dl>
									{entry.lore ? <p className='glossary-lore'>{entry.lore}</p> : null}
								</li>
							);
						})}
					</ul>
				)}
			</div>
		</GameWindow>
	);
};

export default GlossaryWindow;
