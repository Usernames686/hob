import loreExtension from "../../vendor/lore-pi-extension/index.ts";
export { pickPluginConfig, registerSkillResourceDiscovery } from "../../vendor/lore-pi-extension/index.ts";

export default function (pi) {
  pi.pluginConfig = { ...pi.pluginConfig, injectPromptGuidance: false };
  return loreExtension(pi);
}
