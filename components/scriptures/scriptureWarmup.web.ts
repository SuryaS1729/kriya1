// Web pre-warmer: caches parsed .glb model meshes before Scriptures opens.
import { loadScriptureModels } from './scriptureModels';

export function warmScriptureStage(
  models: readonly (number | null)[],
  _initialIndex = 0,
): void {
  void loadScriptureModels(models).catch(() => {});
}
