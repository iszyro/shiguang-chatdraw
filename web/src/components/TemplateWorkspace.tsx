import { useEffect, useRef, useState } from "react";
import {
  Code2,
  FileCode2,
  Info,
  ChevronDown,
  Signal,
  Wifi,
  BatteryFull,
  Smartphone,
  Undo2,
  MessageSquare,
} from "lucide-react";
import "./template-workspace.css";
import { previewDocument } from "./preview-document";
import { ChatDesign } from "./ChatDesign";
import { TemplateGuide } from "./TemplateGuide";
import { TemporaryPreview } from "./TemporaryPreview";

export const blankTemplate = `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <script src="/h5/v1/sdk.js"></script>
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>{{.Campaign.Name}}</title>
  </head>
  <body>
  </body>
</html>
`;

type Props = {
  source: string;
  getCampaign: () => unknown;
  getPreviewCampaign: () => unknown;
  onDesignApply: (source: string) => void;
  onSource: (source: string) => void;
  onBlank: () => void;
  onDefault: () => void;
  onUndo: () => void;
  canUndo: boolean;
  loading: boolean;
  disabled: boolean;
  html: string;
  revision: number;
  previewStatus: string;
  previewPending: boolean;
  previewError: string;
  phase: string;
  onPhase: (phase: string) => void;
  result: string;
  onResult: (result: string) => void;
  scheduled: boolean;
};

export function TemplateWorkspace(props: Props) {
  const [panel, setPanel] = useState<"chat" | "artifact">("chat");
  const [view, setView] = useState<"preview" | "source">("preview");
  const lines = useRef<HTMLPreElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const [deviceScale, setDeviceScale] = useState(1);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      const { width, height } = el.getBoundingClientRect();
      if (!width || !height) return;
      const style = getComputedStyle(el);
      const availableWidth =
        el.clientWidth -
        parseFloat(style.paddingLeft) -
        parseFloat(style.paddingRight);
      const caption = el.querySelector<HTMLElement>(".template-device-caption");
      const availableHeight =
        el.clientHeight -
        parseFloat(style.paddingTop) -
        parseFloat(style.paddingBottom) -
        14 -
        (caption?.offsetHeight || 16);
      setDeviceScale(
        Math.max(
          0.01,
          Math.min(1, availableWidth / 410, availableHeight / 860),
        ),
      );
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const lineCount = props.source.split("\n").length;
  const bytes = new TextEncoder().encode(props.source).length;
  return (
    <div className="template-page">
      <div className="template-page-heading">
        <div>
          <h3>页面模板工作台</h3>
          <p>左侧对话设计，右侧查看预览或编辑源码。</p>
        </div>
        <span className="template-autosync">
          <span />
          更改自动同步预览
        </span>
      </div>
      <div
        className="template-mobile-tabs"
        role="tablist"
        aria-label="模板工作台视图"
      >
        <button
          type="button"
          role="tab"
          aria-selected={panel === "chat"}
          aria-controls="template-chat-panel"
          onClick={() => setPanel("chat")}
        >
          <MessageSquare size={16} />
          Chat Design
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={panel === "artifact"}
          aria-controls="template-artifact-panel"
          onClick={() => setPanel("artifact")}
        >
          <Smartphone size={16} />
          模板
        </button>
      </div>
      <div className="template-workspace" data-mobile-panel={panel}>
        <section
          className="template-chat-panel"
          id="template-chat-panel"
          aria-label="Chat Design 工作区"
        >
          <ChatDesign
            getCampaign={props.getCampaign}
            onApply={props.onDesignApply}
            disabled={props.disabled || props.loading}
          />
        </section>
        <section
          className="template-artifact-panel"
          id="template-artifact-panel"
          aria-label="模板源码与预览"
        >
          <div
            className="template-artifact-tabs"
            role="tablist"
            aria-label="模板视图"
          >
            <button
              type="button"
              role="tab"
              id="template-preview-tab"
              aria-controls="template-preview-panel"
              aria-selected={view === "preview"}
              onClick={() => setView("preview")}
            >
              <Smartphone size={15} />
              预览
            </button>
            <button
              type="button"
              role="tab"
              id="template-source-tab"
              aria-controls="template-code-panel"
              aria-selected={view === "source"}
              onClick={() => setView("source")}
            >
              <Code2 size={15} />
              源码
            </button>
          </div>
          <div className="template-artifact-actions">
            <div>
              <button
                type="button"
                onClick={props.onBlank}
                disabled={props.disabled || props.loading}
              >
                新建空白页面
              </button>
              <button
                type="button"
                onClick={props.onDefault}
                disabled={props.disabled || props.loading}
              >
                填入默认模板
              </button>
            </div>{" "}
            {props.canUndo && (
              <button
                type="button"
                onClick={props.onUndo}
                disabled={props.disabled || props.loading}
              >
                <Undo2 size={14} />
                撤销模板替换
              </button>
            )}
          </div>
          <section
            className="template-code-panel"
            id="template-code-panel"
            role="tabpanel"
            aria-labelledby="template-source-tab"
            hidden={view !== "source"}
            aria-label="模板代码"
          >
            <div className="template-code-header">
              <span>
                <FileCode2 size={18} />
                campaign.design
              </span>
            </div>
            <div className="template-code-input">
              <pre ref={lines} aria-hidden="true">
                {Array.from({ length: lineCount }, (_, i) => i + 1).join("\n")}
              </pre>
              <textarea
                aria-label="模板 HTML"
                className="template-source"
                value={props.source}
                onChange={(e) => props.onSource(e.target.value)}
                onScroll={(e) => {
                  if (lines.current)
                    lines.current.scrollTop = e.currentTarget.scrollTop;
                }}
                onKeyDown={(e) => {
                  if (
                    e.key !== "Tab" ||
                    e.shiftKey ||
                    e.ctrlKey ||
                    e.metaKey ||
                    e.altKey
                  )
                    return;
                  e.preventDefault();
                  const el = e.currentTarget;
                  const start = el.selectionStart;
                  props.onSource(
                    props.source.slice(0, start) +
                      "  " +
                      props.source.slice(el.selectionEnd),
                  );
                  requestAnimationFrame(() => {
                    el.selectionStart = el.selectionEnd = start + 2;
                  });
                }}
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                wrap="off"
                maxLength={256 * 1024}
                disabled={props.disabled}
                placeholder="粘贴或编辑完整 HTML，修改会自动同步预览。"
              />
            </div>
            <div className="template-code-meta">
              <span>
                {lineCount.toLocaleString("zh-CN")} 行 ·{" "}
                {(bytes / 1024).toFixed(1)} / 256 KiB
              </span>
              <details className="template-syntax">
                <summary>
                  模板与 SDK 使用说明<span>收起说明</span>
                </summary>
                <div className="template-sdk-note">
                  <p>
                    SDK 需在 &lt;head&gt;
                    中显式引用；默认及空白模板已包含，发布时不会自动添加。
                  </p>
                </div>
                <TemplateGuide />
              </details>
              <span>HTML · UTF-8</span>
            </div>
          </section>
          <section
            className="template-preview-panel"
            id="template-preview-panel"
            role="tabpanel"
            aria-labelledby="template-preview-tab"
            hidden={view !== "preview"}
            aria-label="移动页面预览"
          >
            <div className="template-preview-header">
              <span className="template-preview-label">
                <Smartphone size={16} />
                预览
              </span>
              <TemporaryPreview
                getCampaign={props.getPreviewCampaign}
                phase={props.phase}
                result={props.scheduled ? "won" : props.result}
                snapshotKey={JSON.stringify([
                  props.source,
                  props.html,
                  props.phase,
                  props.result,
                ])}
                disabled={
                  props.disabled ||
                  props.previewPending ||
                  !props.source.trim() ||
                  !!props.previewError
                }
              />
              <div className="template-simulation-controls">
                <label
                  className="template-phase-control"
                  data-phase={props.phase}
                >
                  <span className="template-phase-dot" aria-hidden="true" />
                  <select
                    aria-label="模拟活动状态"
                    value={props.phase}
                    onChange={(e) => props.onPhase(e.target.value)}
                    disabled={props.disabled}
                  >
                    <option value="active">进行中</option>
                    <option value="upcoming">未开始</option>
                    <option value="paused">已暂停</option>
                    <option value="ended">已结束</option>
                  </select>
                  <ChevronDown size={14} aria-hidden="true" />
                </label>
                <label className="template-result-control">
                  <select
                    aria-label="模拟抽奖结果"
                    value={props.scheduled ? "won" : props.result}
                    onChange={(e) => props.onResult(e.target.value)}
                    disabled={props.scheduled || props.disabled}
                  >
                    <option value="won">
                      {props.scheduled ? "报名成功" : "中奖"}
                    </option>
                    <option value="lost">未中奖</option>
                  </select>
                  <ChevronDown size={14} aria-hidden="true" />
                </label>
              </div>
            </div>
            {props.previewError && (
              <p className="template-preview-error" role="alert">
                {props.previewError}
              </p>
            )}
            <div
              ref={canvas}
              className="template-preview-canvas"
              aria-busy={props.previewPending}
            >
              <div className="template-device">
                <div
                  className="template-phone-stage"
                  style={{
                    width: 410 * deviceScale,
                    height: 860 * deviceScale,
                  }}
                >
                  <div
                    className="template-phone"
                    style={{ transform: `scale(${deviceScale})` }}
                  >
                    <div
                      className="template-phone-statusbar"
                      aria-hidden="true"
                    >
                      <span>9:41</span>
                      <span className="template-phone-island" />
                      <span className="template-phone-signals">
                        <Signal size={14} />
                        <Wifi size={14} />
                        <BatteryFull size={18} />
                      </span>
                    </div>
                    {props.html ? (
                      <iframe
                        key={props.revision}
                        title="H5 模拟预览"
                        src="/h5/preview"
                        sandbox="allow-scripts allow-forms allow-modals"
                        referrerPolicy="no-referrer"
                        onLoad={(e) =>
                          e.currentTarget.contentWindow?.postMessage(
                            {
                              type: "chatdraw-preview",
                              html: previewDocument(props.html),
                            },
                            "*",
                          )
                        }
                      />
                    ) : (
                      <div className="template-preview-empty">
                        <Smartphone size={32} />
                        <strong>从模板开始预览</strong>
                        <p>
                          填入默认模板，或创建空白页面，
                          <br />
                          内容变更后会自动预览。
                        </p>
                        <button type="button" onClick={() => setView("source")}>
                          编辑模板代码
                        </button>
                      </div>
                    )}
                    <div className="template-phone-home" aria-hidden="true">
                      <span />
                    </div>
                  </div>
                </div>
                <span className="template-device-caption">
                  移动端 · 按住拖动浏览
                </span>
              </div>
            </div>
            <p className="template-preview-disclaimer">
              <Info size={14} />
              <span role="status">{props.previewStatus}</span>
              <span className="template-preview-safety">
                · 模拟数据，不产生真实记录
              </span>
            </p>
          </section>
        </section>
      </div>
    </div>
  );
}
