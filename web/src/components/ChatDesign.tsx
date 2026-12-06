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
  LoaderCircle,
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

function newTaskID() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (value) =>
    value.toString(16).padStart(2, "0"),
  ).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function ChatDesign({ getCampaign, onApply, disabled }: Props) {
  const [providers, setProviders] = useState<DesignProvider[]>([]);
  const [provider, setProvider] = useState("");
  const [model, setModel] = useState("");
  const messages = useRef<HTMLDivElement>(null);
  const scrollTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const [scrolling, setScrolling] = useState(false);
  const composer = useRef<HTMLTextAreaElement>(null);
  const [providerLoading, setProviderLoading] = useState(true);
  const [providerError, setProviderError] = useState("");
  const [prompt, setPrompt] = useState("");
  const [history, setHistory] = useState<DesignMessage[]>([]);
  const historyRef = useRef<DesignMessage[]>([]);
  const [tips, setTips] = useState<Tip[]>([]);
  const [busy, setBusy] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const task = useRef<{
    id: string;
    ready: Promise<boolean>;
    resolveReady: (ready: boolean) => void;
    queue: Promise<void>;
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
      clearTimeout(scrollTimer.current);
      controller.current?.abort();
      controller.current = null;
    };
  }, []);
  useEffect(() => {
    if (disabled) controller.current?.abort();
  }, [disabled]);

  useEffect(() => {
    const el = messages.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [history, tips, error, notice]);

  function appendHistory(...items: DesignMessage[]) {
    const next = [...historyRef.current, ...items].slice(-20);
    historyRef.current = next;
    setHistory(next);
  }

  async function generate() {
    if (disabled || !provider || !model || !prompt.trim()) return;
    if (controller.current && task.current) {
      const active = task.current;
      const signal = controller.current.signal;
      const addition = prompt.trim();
      appendHistory({ role: "user", content: addition });
      setPrompt("");
      setError("");
      composer.current?.focus({ preventScroll: true });
      active.queue = active.queue.then(async () => {
        try {
          if (!(await active.ready) || signal.aborted)
            throw new Error("本轮任务已结束，补充想法尚未发送。");
          await api(`/templates/design/${active.id}/messages`, {
            method: "POST",
            body: JSON.stringify({ prompt: addition }),
            signal,
          });
          if (task.current === active)
            setNotice("已收到补充想法，将合并到当前设计。");
        } catch (err) {
          if (signal.aborted) return;
          setPrompt((draft) => draft || addition);
          setError(
            err instanceof Error ? err.message : "补充想法发送失败，请重试",
          );
        }
      });
      return;
    }
    const abort = new AbortController();
    controller.current = abort;
    let resolveReady!: (ready: boolean) => void;
    const ready = new Promise<boolean>((resolve) => {
      resolveReady = resolve;
    });
    const active = {
      id: newTaskID(),
      ready,
      resolveReady,
      queue: Promise.resolve(),
    };
    task.current = active;
    setBusy(true);
    setError("");
    setNotice("");
    setTips([]);
    setCompleted(false);
    const requestPrompt = prompt.trim();
    const context = historyRef.current.slice(-20);
    appendHistory({ role: "user", content: requestPrompt });
    setPrompt("");
    composer.current?.focus({ preventScroll: true });
    try {
      const campaign = currentCampaign.current();
      const snapshot = JSON.stringify(campaign);
      await streamDesign(
        {
          task_id: active.id,
          provider,
          model,
          prompt: requestPrompt,
          campaign,
          history: context,
        },
        abort.signal,
        (event) => {
          if (controller.current !== abort || abort.signal.aborted) return;
          if (event.type === "ready" && event.task_id === active.id)
            active.resolveReady(true);
          if (event.type === "tip" && event.step && event.message) {
            const next = { step: event.step, message: event.message };
            setTips((items) => [
              ...items.filter((item) => item.step !== next.step),
              next,
            ]);
          }
          if (event.type === "result" && event.html && event.message) {
            if (JSON.stringify(currentCampaign.current()) !== snapshot) {
              throw new Error(
                "活动配置或模板已更改，本次生成未自动填入。请基于最新内容重新生成。",
              );
            }
            onApply(event.html);
            setNotice("已自动填入模板，预览将自动更新；可撤销本次替换。");
          }
          if (
            (event.type === "result" || event.type === "reply") &&
            event.message
          ) {
            setCompleted(true);
            appendHistory({ role: "assistant", content: event.message });
          }
        },
      );
    } catch (err) {
      if (controller.current !== abort) return;
      // Keep a new draft typed while the request was running.
      setPrompt((draft) => draft || requestPrompt);
      if (abort.signal.aborted) setNotice("已停止生成，可以修改要求后重试。");
      else setError(err instanceof Error ? err.message : "生成失败，请重试");
    } finally {
      active.resolveReady(false);
      if (controller.current === abort) {
        controller.current = null;
        task.current = null;
        setBusy(false);
      }
    }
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
          data-scrolling={scrolling}
          onScroll={() => {
            setScrolling(true);
            clearTimeout(scrollTimer.current);
            scrollTimer.current = setTimeout(() => setScrolling(false), 800);
          }}
          role="log"
          aria-label="设计对话"
        >
          {!history.length && (
            <div className="chat-design-welcome">
              <div className="chat-welcome-copy">
                <span className="chat-assistant-mark">
                  <WandSparkles size={18} />
                </span>
                <div>
                  <p>把想法，变成活动页面。</p>
                  <span>
                    可以先讨论设计；明确要求生成或修改页面时，我才会生成模板。
                  </span>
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
          {busy && !tips.length && (
            <p className="chat-design-pending" role="status">
              <LoaderCircle size={12} aria-hidden="true" />
              正在回复…
            </p>
          )}
          {!!tips.length && (
            <ol
              className="chat-design-tips"
              aria-label="设计进度"
              aria-live="polite"
            >
              {tips.map((item, index) => {
                const active = busy && index === tips.length - 1;
                return (
                  <li key={item.step} data-active={active}>
                    {active && <LoaderCircle size={12} aria-hidden="true" />}
                    <span>
                      {active
                        ? "进行中"
                        : completed || index < tips.length - 1
                          ? "已完成"
                          : error
                            ? "未完成"
                            : "已停止"}{" "}
                      · {item.message}
                    </span>
                  </li>
                );
              })}
            </ol>
          )}
          {error && (
            <p className="chat-design-error" role="alert">
              {error}
            </p>
          )}
          {notice && <p role="status">{notice}</p>}
          {!busy && !!history.length && (
            <button
              className="chat-design-clear"
              type="button"
              disabled={disabled}
              onClick={() => {
                setHistory([]);
                historyRef.current = [];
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
            ref={composer}
            aria-label="设计要求"
            placeholder="讨论设计，或明确要求生成、修改页面…"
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
            disabled={disabled}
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
              {busy
                ? "发送新想法，介入当前生成"
                : "Enter 发送 · Shift + Enter 换行"}
            </span>
            {busy && (
              <button
                className="chat-design-stop"
                type="button"
                onClick={() => {
                  controller.current?.abort();
                  composer.current?.focus({ preventScroll: true });
                }}
                aria-label="停止生成"
                title="停止生成"
              >
                <Square size={14} fill="currentColor" />
              </button>
            )}
            <button
              className="chat-design-send"
              type="button"
              onClick={() => void generate()}
              disabled={disabled || !provider || !model || !prompt.trim()}
              aria-label="发送消息"
              title={busy ? "发送并介入当前生成" : "发送"}
            >
              <ArrowUp size={18} />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
