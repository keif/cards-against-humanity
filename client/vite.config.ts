import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';
import svgrPlugin from 'vite-plugin-svgr';
import viteTsconfigPaths from 'vite-tsconfig-paths';
import { visualizer } from 'rollup-plugin-visualizer';
import { scriptTag } from '@fullybakedlabs/analytics';
import { analyticsConfig } from './src/utils/analyticsConfig';

// https://vitejs.dev/config/
export default defineConfig(({ command, mode }) => {
	// Load env file based on `mode` in the current working directory.
	// Set the third parameter to '' to load all env regardless of the `VITE_` prefix.
	const env = loadEnv(mode, process.cwd(), '');

	return {
		build: {
			outDir: 'dist',
			rollupOptions: {
				output: {
					manualChunks: {
						'react-vendor': ['react', 'react-dom', 'react-router-dom'],
						'dnd-vendor': ['react-dnd'],
						// socket.io-client is lazy-loaded via dynamic import, so no manual chunk needed
					},
				},
			},
		},
		// vite config
		define: {
			__VITE_SERVER_URL__: JSON.stringify(env.VITE_SERVER_URL),
		},
		plugins: [
			// Umami analytics: injected in production builds when a website ID is set.
			{
				name: 'umami-analytics',
				transformIndexHtml() {
					const tag = command === 'build' ? scriptTag(analyticsConfig(env)) : null;
					if (!tag) return;
					return [
						{
							tag: 'script',
							attrs: {
								...tag.attrs,
								src: tag.src,
								// Party codes are scrubbed from page addresses (see utils/analytics.ts).
								'data-before-send': 'umamiBeforeSend',
								'data-exclude-search': 'true',
								'data-exclude-hash': 'true',
							},
							injectTo: 'head',
						},
					];
				},
			},
			react({
				include: ['**/*.tsx', '**/*.ts'],
			}),
			viteTsconfigPaths(),
			svgrPlugin(),
			visualizer({
				filename: './dist/stats.html',
				open: false,
				gzipSize: true,
				brotliSize: true,
			}) as any,
		],
		server: {
			open: true,
			port: 3000,
			proxy: {
				// Proxying websockets or socket.io: ws://localhost:5173/socket.io -> ws://localhost:5174/socket.io
				'/socket.io': {
					target: `ws://${JSON.stringify(env.VITE_SERVER_URL)}`,
					ws: true,
				},
			},
		},
		test: {
			globals: true,
			environment: 'jsdom',
			setupFiles: './src/test/setup.ts',
			css: true,
		}
	}
});
