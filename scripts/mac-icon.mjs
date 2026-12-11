// macOS icon with padding per the icon grid; the other sizes stay full-bleed.
import { copyFileSync, rmSync } from 'node:fs';
copyFileSync('src-tauri/icons/mac/icon.icns', 'src-tauri/icons/icon.icns');
rmSync('src-tauri/icons/mac', { recursive: true, force: true });
