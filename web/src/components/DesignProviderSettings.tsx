import { useEffect, useRef, useState } from "react";
import {
  Eye,
  EyeOff,
  KeyRound,
  Globe2,
  Layers3,
  Save,
  ShieldCheck,
  Check,
  Activity,
  LoaderCircle,
} from "lucide-react";
import { ModelPicker } from "./ModelPicker";
import { ProviderLogo } from "./ProviderLogo";
import { api, type DesignProvider } from "../api";
import "./design-provider-settings.css";

type Props = { disabled?: boolean; onSaved?: () => void };

export function DesignProviderSettings({ disabled = false, onSaved }: Props) {
  const [providers, setProviders] = useState<DesignProvider[]>([]);
  const [selected, setSelected] = useState("");
  const [baseURL, setBaseURL] = useState("");
  const [models, setModels] = useState("");
  const [defaultModel, setDefaultModel] = useState("");
  const [apiKey, setAPIKey] = useState("");
  const [clearKey, setClearKey] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [enabled, setEnabled] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [health, setHealth] = useState<{ ok: boolean; message: string } | null>(
    null,
  );
  const healthController = useRef<AbortController | null>(null);
  useEffect(() => {
    setHealth(null);
  }, [selected, baseURL, models, defaultModel, apiKey, clearKey]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const modelNames = [
    ...new Set(
      models
        .split(/\r?\n/)
        .map((name) => name.trim())
        .filter(Boolean),
    ),
  ];

  function edit(provider: DesignProvider) {
    setSelected(provider.id);
    setBaseURL(provider.base_url || "");
    setModels((provider.models || [provider.model]).join("\n"));
    setDefaultModel(provider.model);
    setEnabled(provider.enabled);
    setAPIKey("");
    setShowKey(false);
    setClearKey(false);
    setError("");
    setNotice("");
  }
  async function load(signal?: AbortSignal) {
    setLoading(true);
    setError("");
    try {
      const result = await api<{ providers: DesignProvider[] }>(
        "/templates/design/providers",
        { signal },
      );
      if (signal?.aborted) return;
      if (!Array.isArray(result.providers))
        throw new Error("供应商加载失败，请重试");
      setProviders(result.providers);
      if (result.providers.length) edit(result.providers[0]);
    } catch (err) {
      if (!signal?.aborted)
        setError(err instanceof Error ? err.message : "供应商加载失败");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => {
      controller.abort();
      healthController.current?.abort();
    };
  }, []);

  async function testConnection() {
    if (testing || saving || disabled) return;
    if (!modelNames.length || !modelNames.includes(defaultModel)) {
      setHealth({ ok: false, message: "请先填写模型列表并选择默认模型。" });
      return;
    }
    const controller = new AbortController();
    healthController.current = controller;
    setTesting(true);
    setHealth(null);
    try {
      const result = await api<{
        ok: boolean;
        message: string;
        latency_ms: number;
      }>(`/templates/design/providers/${selected}/healthz`, {
        method: "POST",
        body: JSON.stringify({
          base_url: baseURL.trim(),
          models: modelNames,
          default_model: defaultModel,
          api_key: apiKey.trim(),
          clear_api_key: clearKey,
          enabled,
        }),
        signal: controller.signal,
      });
      if (!controller.signal.aborted)
        setHealth({
          ok: result.ok,
          message: `${result.message} · ${result.latency_ms} ms`,
        });
    } catch (err) {
      if (!controller.signal.aborted)
        setHealth({
          ok: false,
          message: err instanceof Error ? err.message : "连接测试失败，请重试",
        });
    } finally {
      healthController.current = null;
      setTesting(false);
    }
  }

  async function save() {
    if (saving || disabled) return;
    setError("");
    setNotice("");
    if (!modelNames.length || !modelNames.includes(defaultModel)) {
      setError("请填写模型列表，并从中选择默认模型。");
      return;
    }
    setSaving(true);
    try {
      const result = await api<{ providers: DesignProvider[] }>(
        `/templates/design/providers/${selected}`,
        {
          method: "PUT",
          body: JSON.stringify({
            base_url: baseURL.trim(),
            models: modelNames,
            default_model: defaultModel,
            api_key: apiKey.trim(),
            clear_api_key: clearKey,
            enabled,
          }),
        },
      );
      setProviders(result.providers);
      const updated = result.providers.find((p) => p.id === selected);
      if (updated) edit(updated);
      setAPIKey("");
      setNotice("供应商配置已保存，立即生效。");
      onSaved?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "供应商保存失败");
    } finally {
      setSaving(false);
    }
  }

  const current = providers.find((p) => p.id === selected);
  const dirty =
    !!current &&
    (baseURL !== current.base_url ||
      models !== (current.models || [current.model]).join("\n") ||
      defaultModel !== current.model ||
      enabled !== current.enabled ||
      !!apiKey ||
      clearKey);
  return (
    <section className="design-provider-settings" aria-label="供应商配置">
      {loading ? (
        <div className="provider-loading" role="status">
          正在加载供应商配置…
        </div>
      ) : !providers.length ? (
        <button type="button" disabled={disabled} onClick={() => void load()}>
          重新加载供应商
        </button>
      ) : (
        <div className="provider-settings-layout">
          <aside className="provider-settings-sidebar">
            <div className="provider-sidebar-heading">
              供应商<span>{providers.length}</span>
            </div>
            <div
              className="provider-tabs"
              role="tablist"
              aria-label="配置供应商"
            >
              {providers.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  id={`provider-tab-${item.id}`}
                  aria-controls="provider-config-panel"
                  aria-selected={selected === item.id}
                  aria-label={`配置 ${item.name}`}
                  disabled={disabled || saving || testing}
                  onClick={() => edit(item)}
                >
                  <span className="provider-tab-logo">
                    <ProviderLogo id={item.id} size={28} />
                  </span>
                  <span className="provider-tab-copy">
                    <strong>{item.name}</strong>
                    <small>
                      <i data-ready={item.available} />
                      {!item.enabled
                        ? "已停用"
                        : item.has_api_key
                          ? "已配置"
                          : "待配置"}
                    </small>
                  </span>
                  {selected === item.id && (
                    <Check size={16} className="provider-tab-check" />
                  )}
                </button>
              ))}
            </div>
            <div className="provider-sidebar-note">
              <ShieldCheck size={17} />
              <p>
                配置由管理员共享。
                <br />
                保存后即可在对话中选择。
              </p>
            </div>
          </aside>
          <div
            id="provider-config-panel"
            role="tabpanel"
            aria-labelledby={`provider-tab-${selected}`}
            className="provider-config-panel"
          >
            <div className="provider-config-heading">
              <div className="provider-heading-identity">
                <span className="provider-heading-logo">
                  <ProviderLogo id={selected} size={32} />
                </span>
                <div>
                  <h3>{current?.name}</h3>
                  <p>
                    {selected === "openai"
                      ? "OpenAI 及兼容接口"
                      : "DeepSeek 模型服务"}
                  </p>
                </div>
              </div>
              <span className="provider-edit-state" data-dirty={dirty}>
                {dirty ? "有未保存的修改" : "配置已同步"}
              </span>
            </div>
            <fieldset disabled={disabled || saving || testing}>
              <section className="provider-form-section">
                <div className="provider-section-title">
                  <Globe2 size={17} />
                  <h4>连接配置</h4>
                </div>
                <label className="provider-field">
                  接口地址
                  <input
                    aria-label="供应商接口地址"
                    type="text"
                    value={baseURL}
                    onChange={(event) => setBaseURL(event.target.value)}
                    placeholder={
                      selected === "deepseek"
                        ? "https://api.deepseek.com"
                        : "https://api.openai.com/v1"
                    }
                  />
                  <small>填写 Base URL，无需包含 /chat/completions。</small>
                </label>
                <div className="provider-field">
                  <label htmlFor="provider-api-key">
                    API Key{" "}
                    <span
                      className="provider-key-status"
                      data-saved={current?.has_api_key}
                    >
                      {current?.has_api_key ? "已安全保存" : "尚未配置"}
                    </span>
                  </label>
                  <div className="provider-key-input">
                    <KeyRound size={16} />
                    <input
                      id="provider-api-key"
                      aria-label="供应商 API Key"
                      type={showKey ? "text" : "password"}
                      autoComplete="new-password"
                      value={apiKey}
                      onChange={(event) => setAPIKey(event.target.value)}
                      disabled={clearKey}
                      placeholder={
                        current?.has_api_key
                          ? "留空保留现有密钥"
                          : "输入供应商 API Key"
                      }
                    />
                    <button
                      type="button"
                      aria-label={showKey ? "隐藏密钥" : "显示密钥"}
                      aria-pressed={showKey}
                      onClick={() => setShowKey((value) => !value)}
                      disabled={clearKey}
                    >
                      {showKey ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                  <small>密钥仅用于服务端调用，保存后不会回显。</small>
                </div>
                {current?.has_api_key && (
                  <label className="provider-clear-key">
                    <input
                      type="checkbox"
                      checked={clearKey}
                      onChange={(event) => {
                        setClearKey(event.target.checked);
                        setAPIKey("");
                      }}
                    />
                    清除已保存的密钥
                  </label>
                )}
              </section>
              <section className="provider-form-section">
                <div className="provider-section-title">
                  <Layers3 size={17} />
                  <h4>模型管理</h4>
                  <span>{modelNames.length} 个模型</span>
                </div>
                <label className="provider-field">
                  可选模型
                  <textarea
                    aria-label="供应商模型列表"
                    rows={3}
                    value={models}
                    onChange={(event) => setModels(event.target.value)}
                    placeholder={
                      selected === "deepseek"
                        ? "deepseek-chat\ndeepseek-reasoner"
                        : "gpt-4o-mini\ngpt-4o"
                    }
                  />
                  <small>
                    每行一个模型 ID，最多 30 个；将显示在聊天区的模型选择器中。
                  </small>
                </label>
                <div className="provider-field">
                  <span>默认模型</span>
                  <ModelPicker
                    field
                    label="供应商默认模型"
                    providers={
                      current
                        ? [
                            {
                              ...current,
                              available: true,
                              models: modelNames,
                              model: defaultModel,
                            },
                          ]
                        : []
                    }
                    provider={selected}
                    model={
                      modelNames.includes(defaultModel) ? defaultModel : ""
                    }
                    disabled={
                      disabled || saving || testing || !modelNames.length
                    }
                    onSelect={(_, name) => setDefaultModel(name)}
                  />
                </div>
              </section>
              <label className="provider-enable">
                <span>
                  <strong>启用此供应商</strong>
                  <small>启用且已配置密钥后，可在 Chat Design 中选择。</small>
                </span>
                <input
                  aria-label="启用此供应商"
                  type="checkbox"
                  role="switch"
                  checked={enabled}
                  onChange={(event) => setEnabled(event.target.checked)}
                />
                <span className="provider-switch" aria-hidden="true" />
              </label>
              {error && (
                <p role="alert" className="provider-feedback is-error">
                  {error}
                </p>
              )}
              {notice && (
                <p role="status" className="provider-feedback">
                  <Check size={16} />
                  {notice}
                </p>
              )}
              {health && (
                <p
                  role={health.ok ? "status" : "alert"}
                  className={`provider-feedback${health.ok ? "" : " is-error"}`}
                >
                  {health.ok && <Check size={16} />}
                  {health.message}
                </p>
              )}
              <p className="provider-health-note">
                使用当前配置发送最小模型请求，验证接口、密钥和默认模型，无需先保存。
              </p>
              <div className="provider-save-footer">
                <span>
                  <ShieldCheck size={15} />
                  配置保存在服务端
                </span>
                <div className="provider-footer-actions">
                  <button
                    type="button"
                    className="provider-test"
                    disabled={disabled || saving || testing}
                    onClick={() => void testConnection()}
                  >
                    {testing ? (
                      <LoaderCircle size={16} className="spinner-icon" />
                    ) : (
                      <Activity size={16} />
                    )}
                    {testing ? "正在测试…" : "测试连接"}
                  </button>
                  <button
                    type="button"
                    className="provider-save"
                    disabled={saving || disabled || testing}
                    onClick={() => void save()}
                  >
                    <Save size={16} />
                    {saving ? "正在保存…" : "保存供应商配置"}
                  </button>
                </div>
              </div>
            </fieldset>
          </div>
        </div>
      )}
      {error && !providers.length && (
        <p role="alert" className="provider-feedback is-error">
          {error}
        </p>
      )}
    </section>
  );
}
