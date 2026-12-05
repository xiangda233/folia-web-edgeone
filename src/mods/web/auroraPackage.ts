import activate from '../../../mods/sample-aurora-visualizer/client.mjs';
import source from '../../../mods/sample-aurora-visualizer/client.mjs?raw';
import manifest from '../../../mods/sample-aurora-visualizer/mod.json';
import type { FoliumVisualizerDef } from '../folium/contract';
import { FOLIUM_THEME_HELPERS } from '../folium/sharedHelpers';
import { visualizersRegistry } from '../folium/registries/visualizers';

export const version = manifest.version;
export { source };

/** Only this bundled, reviewed entry runs. Never import a URL or evaluate bytes from browser storage. */
export const register = (id: string): (() => void) => {
    try {
        activate({
            theme: FOLIUM_THEME_HELPERS,
            registries: { visualizers: { register: (def: FoliumVisualizerDef) => visualizersRegistry.register(id, def) } },
        });
        if (!visualizersRegistry.get(`${id}:aurora-text`)) throw new Error('Aurora did not register');
        return () => visualizersRegistry.unregisterAll(id);
    } catch (error) {
        visualizersRegistry.unregisterAll(id);
        throw error;
    }
};
