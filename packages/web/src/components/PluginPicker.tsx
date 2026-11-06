import { PLUGIN_CATALOG } from "../plugins/host";
import { usePlugins } from "../plugins/PluginContext";
import { WorkspaceIcon as Icon } from "./WorkspaceIcon";

/** Sidebar world card; the native select overlays it so keyboard and screen readers work. */
export function PluginPicker() {
  const { activeId, setActiveId, loading, error, plugin } = usePlugins();
  const entry = PLUGIN_CATALOG.find((p) => p.id === activeId);
  const background = plugin.scene?.background;
  return (
    <label className="world-card" title={error ?? "切换小世界"}>
      <span className="world-thumb" style={background ? { backgroundImage: `url(${background})` } : undefined} />
      <span className="world-text">
        <b>{entry?.label ?? "基础视图"}</b>
        <span>{error ? "加载失败，已切回基础视图" : "小世界 · 可切换"}</span>
      </span>
      <Icon name="chevronDown" size={16} />
      <select aria-label="切换小世界" value={activeId} disabled={loading} onChange={(e) => setActiveId(e.target.value)}>
        {PLUGIN_CATALOG.map((p) => (
          <option key={p.id} value={p.id}>{p.label}</option>
        ))}
      </select>
    </label>
  );
}
