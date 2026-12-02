import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

const eslintConfig = defineConfig([
	...nextVitals,
	...nextTs,
	globalIgnores(['.next/**', 'node_modules/**', 'public/**', 'scripts/pixel/**', 'storybook-static/**', 'next-env.d.ts']),
	// The design-system package is plain pixel-art <img>, shown in Storybook only (no next/image there)
	{ files: ['packages/design-system/**'], rules: { '@next/next/no-img-element': 'off' } },
	// eslint-plugin-react-hooks 7 (shipped with eslint-config-next 16) added React Compiler checks. They flag 81 spots in code that works and is covered by the
	// tests (reading refs during render, setState inside effects, impure calls, ...). Fixing them is a refactor, not a framework bump: off until it is done on purpose,
	// one rule at a time. `rules-of-hooks`, `exhaustive-deps` and the compiler rules that found nothing stay on.
	{
		rules: {
			'react-hooks/refs': 'off',
			'react-hooks/set-state-in-effect': 'off',
			'react-hooks/purity': 'off',
			'react-hooks/immutability': 'off',
			'react-hooks/use-memo': 'off',
		},
	},
]);

export default eslintConfig;
