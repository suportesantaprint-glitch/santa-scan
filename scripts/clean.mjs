import { rm } from 'node:fs/promises';
// Only these generated paths, resolved relative to the project root.
await Promise.all(['../dist/', '../build/'].map((path) => rm(new URL(path, import.meta.url), { recursive: true, force: true })));
