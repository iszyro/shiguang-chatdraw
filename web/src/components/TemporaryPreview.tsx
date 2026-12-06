import { useEffect, useRef, useState } from "react";
import {
  Copy,
  ExternalLink,
  LoaderCircle,
  QrCode,
  RefreshCw,
  X,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { api } from "../api";

type Link = { url: string; expires_at: string; snapshot: string };
type Props = {
  getCampaign: () => unknown;
  phase: string;
  result: string;
  snapshotKey: string;
  disabled: boolean;
};

export function TemporaryPreview({
  getCampaign,
  phase,
  result,
  snapshotKey,
  disabled,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef<AbortController | null>(null);
  const [link, setLink] = useState<Link | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [now, setNow] = useState(Date.now);
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    if (!link) return;
    const timer = window.setTimeout(
      () => setNow(Date.now()),
      Math.max(0, Date.parse(link.expires_at) - Date.now()) + 10,
    );
    return () => clearTimeout(timer);
  }, [link]);
  const expired = !!link && Date.parse(link.expires_at) <= now;
  const outdated = !!link && link.snapshot !== snapshotKey;

  async function create() {
    if (pending.current || disabled) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const snapshot = snapshotKey;
      const value = await api<{ url: string; expires_at: string }>(
        "/templates/preview-links",
        {
          method: "POST",
          signal: controller.signal,
          body: JSON.stringify({ campaign: getCampaign(), phase, result }),
        },
      );
      const url = new URL(value.url, window.location.origin);
      if (
        url.origin !== window.location.origin ||
        !url.pathname.startsWith("/api/previews/") ||
        !Number.isFinite(Date.parse(value.expires_at))
      )
        throw new Error("临时预览链接不合法，请重试");
      setNow(Date.now());
      setLink({ url: url.href, expires_at: value.expires_at, snapshot });
    } catch (err) {
      if (!controller.signal.aborted)
        setError(
          err instanceof Error ? err.message : "临时预览生成失败，请重试",
        );
    } finally {
      pending.current = null;
      setBusy(false);
    }
  }
  function open() {
    setNow(Date.now());
    setNotice("");
    dialog.current?.showModal();
    if (
      !link ||
      link.snapshot !== snapshotKey ||
      Date.parse(link.expires_at) <= Date.now()
    )
      void create();
  }
  async function copy() {
    if (!link || expired) return;
    try {
      await navigator.clipboard.writeText(link.url);
      setNotice("链接已复制");
    } catch {
      input.current?.focus();
      input.current?.select();
      setNotice("请手动复制已选中的链接");
    }
  }

  return (
    <>
      <button
        ref={trigger}
        className="template-share-trigger"
        type="button"
        disabled={disabled}
        onClick={open}
      >
        <QrCode size={14} aria-hidden="true" />
        手机预览
      </button>
      <dialog
        ref={dialog}
        className="template-share-dialog"
        aria-labelledby="temporary-preview-title"
        onClose={() => trigger.current?.focus({ preventScroll: true })}
        onClick={(event) => {
          if (event.target === dialog.current) dialog.current.close();
        }}
      >
        <div className="template-share-heading">
          <h3 id="temporary-preview-title">临时预览</h3>
          <button
            type="button"
            aria-label="关闭临时预览"
            onClick={() => dialog.current?.close()}
          >
            <X size={18} />
          </button>
        </div>
        <p className="template-share-description">
          手机扫码查看当前页面，有效期 1 小时。
        </p>
        {["localhost", "127.0.0.1", "[::1]"].includes(
          window.location.hostname,
        ) && (
          <p className="template-share-hint">
            手机扫码需通过局域网或公网地址打开后台。
          </p>
        )}
        {busy ? (
          <div className="template-share-loading" role="status">
            <LoaderCircle size={20} />
            正在生成临时预览…
          </div>
        ) : link && !expired ? (
          <div className="template-share-qr">
            <QRCodeSVG
              value={link.url}
              size={192}
              level="M"
              marginSize={4}
              title="临时预览二维码"
              role="img"
              aria-label="临时预览二维码"
            />
          </div>
        ) : null}
        {error && (
          <p className="template-share-error" role="alert">
            {error}
          </p>
        )}
        {expired && (
          <p className="template-share-error" role="status">
            链接已过期，请重新生成。
          </p>
        )}
        {outdated && !busy && (
          <p className="template-share-hint" role="status">
            页面已更改，重新生成后可查看最新内容。
          </p>
        )}
        {link && !expired && !busy && (
          <>
            <label className="template-share-link">
              预览链接
              <input
                ref={input}
                aria-label="临时预览链接"
                readOnly
                value={link.url}
                onFocus={(event) => event.currentTarget.select()}
              />
            </label>
            <div className="template-share-actions">
              <button type="button" onClick={() => void copy()}>
                <Copy size={14} />
                复制链接
              </button>
              <a href={link.url} target="_blank" rel="noopener noreferrer">
                <ExternalLink size={14} />
                打开预览
              </a>
            </div>
            <p className="template-share-expiry">
              {new Date(link.expires_at).toLocaleTimeString("zh-CN", {
                hour: "2-digit",
                minute: "2-digit",
              })}{" "}
              到期 · 仅模拟预览
            </p>
          </>
        )}
        {notice && (
          <p className="template-share-hint" role="status">
            {notice}
          </p>
        )}
        <div className="template-share-footer">
          <span>展示生成链接时的页面快照</span>
          <button
            type="button"
            disabled={busy || disabled}
            onClick={() => void create()}
          >
            <RefreshCw size={13} />
            {link ? "重新生成" : "重试"}
          </button>
        </div>
      </dialog>
    </>
  );
}
