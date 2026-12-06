import "./chat-design.css";
import { ModelPicker } from "./ModelPicker";
import {
  ArrowUp,
  Square,
  Sparkles,
  WandSparkles,
  PanelTop,
  Palette,
  MoveHorizontal,
  CheckCircle2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  api,
  streamDesign,
  type DesignMessage,
  type DesignProvider,
} from "../api";

type Props = {
  getCampaign: () => unknown;
  onApply: (html: string) => void;
  disabled: boolean;
};
type Tip = { step: string; message: string };

export function ChatDesign({ getCampaign, onApply, disabled }: Props) {
  const [providers, setProviders] = useState<DesignProvider[]>([]);
  const [provider, setProvider] = useState("");
  const [model, setModel] = useState("");
  const [submitted, setSubmitted] = useState("");
  const messages = useRef<HTMLDivElement>(null);
  const [providerLoading, setProviderLoading] = useState(true);
  const [providerError, setProviderError] = useState("");
  const [prompt, setPrompt] = useState("");
  const [history, setHistory] = useState<DesignMessage[]>([]);
  const [tips, setTips] = useState<Tip[]>([]);
  const [busy, setBusy] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [candidate, setCandidate] = useState<{
    html: string;
    snapshot: string;
  } | null>(null);
  const controller = useRef<AbortController | null>(null);
  const currentCampaign = useRef(getCampaign);
  currentCampaign.current = getCampaign;

  async function loadProviders(signal?: AbortSignal) {
    setProviderLoading(true);
    setProviderError("");
    try {
      const result = await api<{ providers: DesignProvider[] }>(
        "/templates/design/providers",
        { signal },
      );
      if (signal?.aborted) return;
      if (!Array.isArray(result.providers))
        throw new Error("模型列表加载失败，请重试");
      setProviders(result.providers);
      const selected =
        result.providers.find((p) => p.id === provider && p.available) ||
        result.providers.find((p) => p.available);
      setProvider(selected?.id || "");
      setModel((previous) =>
        selected && (selected.models || [selected.model]).includes(previous)
          ? previous
          : selected?.model || "",
      );
    } catch (err) {
      if (!signal?.aborted)
        setProviderError(
          err instanceof Error ? err.message : "模型列表加载失败",
        );
    } finally {
      if (!signal?.aborted) setProviderLoading(false);
    }
  }
  useEffect(() => {
    const loading = new AbortController();
    void loadProviders(loading.signal);
    return () => {
      loading.abort();
      controller.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (disabled) controller.current?.abort();
  }, [disabled]);

  useEffect(() => {
    const el = messages.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [history, submitted, tips, error, notice, candidate]);

  async function generate() {
    if (controller.current || disabled || !provider || !prompt.trim()) return;
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    setError("");
    setNotice("");
    setCandidate(null);
    setTips([]);
    setCompleted(false);
    const requestPrompt = prompt.trim();
    setSubmitted(requestPrompt);
    setPrompt("");
    try {
      const campaign = currentCampaign.current();
      const snapshot = JSON.stringify(campaign);
      await streamDesign(
        {
          provider,
          model,
          prompt: requestPrompt,
          campaign,
          history: history.slice(-20),
        },
        abort.signal,
        (event) => {
          if (abort.signal.aborted) return;
          if (event.type === "tip" && event.step && event.message) {
            const next = { step: event.step, message: event.message };
            setTips((items) => [
              ...items.filter((item) => item.step !== next.step),
              next,
            ]);
          }
          if (event.type === "result" && event.html && event.message) {
            setCompleted(true);
            setCandidate({ html: event.html, snapshot });
            setHistory(
              (items) =>
                [
                  ...items,
                  { role: "user", content: requestPrompt },
                  { role: "assistant", content: event.message! },
                ].slice(-20) as DesignMessage[],
            );
            setSubmitted("");
          }
        },
      );
    } catch (err) {
      setCandidate(null);
      setPrompt(requestPrompt);
      if (abort.signal.aborted) setNotice("已停止生成，可以修改要求后重试。");
      else setError(err instanceof Error ? err.message : "生成失败，请重试");
    } finally {
      controller.current = null;
      setBusy(false);
    }
  }
  function apply() {
    if (!candidate || disabled || busy) return;
    if (JSON.stringify(currentCampaign.current()) !== candidate.snapshot) {
      setError("活动配置或模板已更改，请基于最新内容重新生成。");
      return;
    }
    onApply(candidate.html);
    setCandidate(null);
    setNotice("已应用到编辑器，预览将自动更新；可撤销模板替换。");
  }
  return (
    <section className="chat-design" aria-label="对话设计模板">
      <header className="chat-design-header">
        <Sparkles size={15} aria-hidden="true" />
        <span className="chat-design-title">
          Chat Design<span>对话设计模板</span>
        </span>
        <span className="chat-design-context">
          <PanelTop size={13} />
          当前活动页面
        </span>
      </header>
      <div className="chat-design-body">
        <div
          ref={messages}
          className="chat-design-messages"
          role="log"
          aria-label="设计对话"
        >
          {!history.length && !submitted && (
            <div className="chat-design-welcome">
              <div className="chat-welcome-copy">
                <span className="chat-assistant-mark">
                  <WandSparkles size={18} />
                </span>
                <div>
                  <p>把想法，变成活动页面。</p>
                  <span>告诉我你想调整什么，我会结合活动和奖品生成模板。</span>
                </div>
              </div>
              <div className="chat-design-suggestions">
                {[
                  {
                    icon: MoveHorizontal,
                    label: "奖品横向滑动",
                    prompt: "将奖品展示改为可横向滑动的卡片，保留原有参与功能",
                  },
                  {
                    icon: Palette,
                    label: "调整页面配色",
                    prompt: "优化页面配色，让活动更有节日氛围，保持文字清晰",
                  },
                  {
                    icon: PanelTop,
                    label: "优化移动端布局",
                    prompt: "优化移动端布局、按钮和文字层级，方便手机操作",
                  },
                ].map(({ icon: Icon, label, prompt: example }) => (
                  <button
                    type="button"
                    key={label}
                    disabled={disabled || busy}
                    onClick={() => setPrompt(example)}
                  >
                    <Icon size={14} />
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}
          {history.map((message, index) => (
            <div
              className="chat-design-message"
              data-role={message.role}
              key={index}
            >
              <span>{message.role === "user" ? "你" : "设计助手"}</span>
              <p>{message.content}</p>
            </div>
          ))}
          {submitted && (
            <div className="chat-design-message" data-role="user">
              <span>你</span>
              <p>{submitted}</p>
            </div>
          )}
          {!!tips.length && (
            <ol
              className="chat-design-tips"
              aria-label="设计进度"
              aria-live="polite"
            >
              {tips.map((item, index) => (
                <li
                  key={item.step}
                  data-active={busy && index === tips.length - 1}
                >
                  {busy && index === tips.length - 1
                    ? "进行中"
                    : completed || index < tips.length - 1
                      ? "已完成"
                      : error
                        ? "未完成"
                        : "已停止"}{" "}
                  · {item.message}
                </li>
              ))}
            </ol>
          )}
          {error && (
            <p className="chat-design-error" role="alert">
              {error}
            </p>
          )}
          {notice && <p role="status">{notice}</p>}
          {candidate && !busy && (
            <div className="chat-design-result">
              <p role="status">
                <CheckCircle2 size={17} />
                模板已生成并通过渲染校验，等待应用。
              </p>
              <button type="button" onClick={apply} disabled={disabled}>
                应用生成模板
              </button>
            </div>
          )}
          {!busy && (!!history.length || !!submitted) && (
            <button
              className="chat-design-clear"
              type="button"
              disabled={disabled}
              onClick={() => {
                setHistory([]);
                setSubmitted("");
                setCandidate(null);
                setTips([]);
                setError("");
                setNotice("");
              }}
            >
              清空对话
            </button>
          )}
        </div>
        {providerLoading ? (
          <p className="chat-design-model-status" role="status">
            正在加载模型…
          </p>
        ) : providerError ? (
          <p className="chat-design-model-status" role="alert">
            {providerError}{" "}
            <button type="button" onClick={() => void loadProviders()}>
              重新加载
            </button>
          </p>
        ) : (
          !providers.some((item) => item.available) && (
            <p className="chat-design-model-status">
              暂无可用模型，请先在「设置 → AI 供应商与模型」中完成配置。
            </p>
          )
        )}
        <div className="chat-design-composer">
          <textarea
            aria-label="设计要求"
            placeholder="描述你想要的页面，或继续修改…"
            value={prompt}
            maxLength={2000}
            onChange={(event) => setPrompt(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                !event.shiftKey &&
                !event.ctrlKey &&
                !event.metaKey &&
                !event.altKey &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                void generate();
              }
            }}
            disabled={busy || disabled}
            rows={2}
          />
          <div className="chat-design-composer-footer">
            <ModelPicker
              providers={providers}
              provider={provider}
              model={model}
              disabled={busy || disabled || providerLoading}
              onSelect={(nextProvider, nextModel) => {
                setProvider(nextProvider);
                setModel(nextModel);
              }}
            />
            <span className="chat-design-keyboard-hint">
              Enter 发送 · Shift + Enter 换行
            </span>
            {busy ? (
              <button
                className="chat-design-send"
                type="button"
                onClick={() => controller.current?.abort()}
                aria-label="停止生成"
                title="停止生成"
              >
                <Square size={14} fill="currentColor" />
              </button>
            ) : (
              <button
                className="chat-design-send"
                type="button"
                onClick={() => void generate()}
                disabled={disabled || !provider || !model || !prompt.trim()}
                aria-label={history.length ? "继续设计" : "生成模板"}
                title="发送"
              >
                <ArrowUp size={18} />
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
