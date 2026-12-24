import { defineConfig } from 'vite';

export default defineConfig({ base: './', server: { fs: { allow: ['../..'] } }, worker: { format: 'es' } });
