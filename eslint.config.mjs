import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

const eslintConfig = defineConfig([
	...nextVitals,
	...nextTs,
	globalIgnores(['.next/**', 'node_modules/**', 'public/**', 'scripts/pixel/**', 'storybook-static/**', 'next-env.d.ts']),
	// The design-system package is plain pixel-art <img>, shown in Storybook only (no next/image there)
	{ files: ['packages/design-system/**'], rules: { '@next/next/no-img-element': 'off' } },
	// eslint-plugin-react-hooks 7 (shipped with eslint-config-next 16) added React Compiler checks. `refs`, `purity`, `immutability` and `use-memo` are on (the two
	// deliberate ref caches in Grid.tsx and CombatWidget.tsx carry a scoped disable with the reason). `set-state-in-effect` stays off: its 25 findings are mostly
	// intended patterns (read localStorage after mount so the first client render matches the server, reset a form when its dialog opens, start from an async load),
	// and rewriting each one is churn with a regression risk for no behaviour change. Turn it on only together with a decision on those patterns.
	{ rules: { 'react-hooks/set-state-in-effect': 'off' } },
]);

export default eslintConfig;
