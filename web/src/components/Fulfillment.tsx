import { FulfillmentBadge } from "./RecordControls";
import { useEffect, useState } from "react";
import {
  api,
  ApiError,
  date,
  deliveryNames,
  type Prize,
  type DrawRecord,
  type Delivery,
  type Fulfillment,
} from "../api";
import "./fulfillment.css";

export { PrizeClaimEditor } from "./PrizeClaimEditor";

export function PrizeInstructions({
  campaignId,
  prize,
  onChanged,
}: {
  campaignId: string;
  prize: Prize;
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState(false),
    [value, setValue] = useState(prize.claim_instructions || ""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function save() {
    setBusy(true);
    setError("");
    try {
      await api(`/campaigns/${campaignId}/prize-instructions`, {
        method: "PUT",
        body: JSON.stringify({ prize_id: prize.id, instructions: value }),
      });
      setEditing(false);
      onChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="prize-instructions">
      <small>
        {deliveryNames[prize.delivery_method || "onsite"]} ·{" "}
        {prize.claim_fields?.length || 0} 个领奖字段
      </small>
      {editing ? (
        <>
          <textarea
            aria-label="领奖说明"
            maxLength={1200}
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
          <button disabled={busy} onClick={save}>
            保存说明
          </button>
          <button disabled={busy} onClick={() => setEditing(false)}>
            取消
          </button>
        </>
      ) : (
        <>
          <p>{prize.claim_instructions || "未填写领奖说明"}</p>
          <button onClick={() => setEditing(true)}>修改说明</button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

function ClaimValues({
  prize,
  values,
}: {
  prize?: Prize;
  values?: Record<string, string>;
}) {
  return (
    <dl className="fulfillment-values">
      {prize?.claim_fields?.map((field) => (
        <div key={field.id}>
          <dt>{field.label}</dt>
          <dd>
            {field.type === "address"
              ? ["recipient", "phone", "address"]
                  .map((key) => values?.[`${field.id}.${key}`])
                  .filter(Boolean)
                  .join("\n") || "—"
              : values?.[field.id] || "—"}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function FulfillmentPanel({
  record: initialRecord,
  onChanged,
  onBusy,
}: {
  record: DrawRecord;
  onChanged: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const [record, setRecord] = useState(initialRecord);
  const [loading, setLoading] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [delivery, setDelivery] = useState<Delivery>(
    initialRecord.fulfillment?.delivery || {},
  );
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const p = record.fulfillment_prize;
  const f: Fulfillment = record.fulfillment || { revision: 0 };
  const method = p?.delivery_method || "onsite";
  const completed = !!record.claimed_at;
  const ready = record.fulfillment_status === "awaiting_delivery";
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    api<DrawRecord>(`/records/${initialRecord.id}`, {
      signal: controller.signal,
    })
      .then((next) => {
        setRecord(next);
        setDelivery(next.fulfillment?.delivery || {});
        setLoading(false);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError((e as Error).message);
      });
    return () => controller.abort();
  }, [initialRecord.id]);
  async function act(action: string) {
    setBusy(true);
    onBusy(true);
    setError("");
    try {
      await api(`/records/${record.id}/fulfillment`, {
        method: "POST",
        body: JSON.stringify({
          action,
          reason,
          delivery,
          expected_revision: record.fulfillment?.revision ?? 0,
        }),
      });
      onChanged();
    } catch (e) {
      setConfirming(false);
      setError((e as Error).message);
      if (e instanceof ApiError && e.code === "record_changed") {
        setLoading(true);
        try {
          const latest = await api<DrawRecord>(`/records/${record.id}`);
          setRecord(latest);
          setConfirming(
            action === "complete" &&
              !latest.claimed_at &&
              latest.fulfillment_status === "awaiting_delivery",
          );
          setLoading(false);
        } catch {
          setError("无法读取最新记录，请关闭后重新进入核对。");
        }
      }
    } finally {
      setBusy(false);
      onBusy(false);
    }
  }
  return (
    <div className="fulfillment-panel">
      <div className="fulfillment-overview">
        <div>
          <p className="fulfillment-campaign">{record.campaign_name}</p>
          <h3>{record.prize_name}</h3>
          <small>{deliveryNames[method]}</small>
        </div>
        <FulfillmentBadge record={record} />
      </div>
      <div className="fulfillment-identity">
        <label>
          获奖记录编号
          <input
            readOnly
            value={record.id}
            onFocus={(e) => e.target.select()}
          />
        </label>
        <p>
          <span>中奖用户</span>
          <code>{record.user_id}</code>
        </p>
      </div>
      {loading && (
        <p className="fulfillment-message" role="status">
          正在读取最新记录，请稍候…
        </p>
      )}
      {p?.claim_instructions && (
        <p className="claim-note">{p.claim_instructions}</p>
      )}
      <div className="fulfillment-columns">
        <section className="fulfillment-section" aria-label="领奖资料">
          <div className="fulfillment-section-heading">
            <h4>领奖资料</h4>
            <span>
              {!p?.claim_fields?.length
                ? "无需提交"
                : f.submitted_at
                  ? date(f.submitted_at)
                  : "尚未提交"}
            </span>
          </div>
          {!p?.claim_fields?.length ? (
            <p className="fulfillment-empty">此奖品无需提交资料。</p>
          ) : (
            <ClaimValues prize={p} values={f.values} />
          )}
          {f.return_reason && (
            <p className="claim-note">退回原因：{f.return_reason}</p>
          )}
          {!completed && f.submitted_at && !f.return_reason && (
            <div className="claim-return">
              <label>
                退回原因
                <textarea
                  disabled={busy || loading || confirming}
                  value={reason}
                  maxLength={600}
                  placeholder="说明需要用户补充或修改的内容"
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
              <button
                type="button"
                className="claim-secondary"
                disabled={busy || loading || confirming || !reason.trim()}
                onClick={() => act("return")}
              >
                退回补充资料
              </button>
            </div>
          )}
        </section>
        <section className="fulfillment-section" aria-label="交付信息">
          <div className="fulfillment-section-heading">
            <h4>{completed ? "交付结果" : "交付信息"}</h4>
            <span>{deliveryNames[method]}</span>
          </div>
          {method === "shipping" && (
            <>
              <label>
                物流公司
                <input
                  disabled={busy || loading || confirming}
                  value={delivery.carrier || ""}
                  maxLength={60}
                  placeholder="例如：顺丰速运"
                  onChange={(e) =>
                    setDelivery({ ...delivery, carrier: e.target.value })
                  }
                />
              </label>
              <label>
                物流单号
                <input
                  disabled={busy || loading || confirming}
                  value={delivery.tracking_number || ""}
                  maxLength={100}
                  placeholder="填写实际寄出的物流单号"
                  onChange={(e) =>
                    setDelivery({
                      ...delivery,
                      tracking_number: e.target.value,
                    })
                  }
                />
              </label>
            </>
          )}
          {method === "online" && (
            <label>
              交付内容
              <textarea
                disabled={busy || loading || confirming}
                value={delivery.content || ""}
                maxLength={2500}
                placeholder="填写兑换码、领取链接或开通结果，仅获奖本人可查看。"
                onChange={(e) =>
                  setDelivery({ ...delivery, content: e.target.value })
                }
              />
            </label>
          )}
          {method === "onsite" && (
            <p className="fulfillment-onsite">
              请核对用户展示的获奖记录编号，确认奖品已当面交付后再核销。
            </p>
          )}
          {!completed && !ready && (
            <p className="fulfillment-message">
              用户提交完整领奖资料后才能交付。
            </p>
          )}
          {completed && (
            <p className="fulfillment-completed-at">
              完成时间：{date(record.claimed_at)}
            </p>
          )}
          {(!completed || method !== "onsite") && (
            <div className="fulfillment-actions">
              <button
                type="button"
                className="claim-primary"
                disabled={
                  busy ||
                  loading ||
                  confirming ||
                  (!completed && !ready) ||
                  (method === "shipping" &&
                    (!delivery.carrier?.trim() ||
                      !delivery.tracking_number?.trim())) ||
                  (method === "online" && !delivery.content?.trim())
                }
                onClick={() => (completed ? act("correct") : act("complete"))}
              >
                {busy
                  ? "正在保存…"
                  : completed
                    ? "保存更正"
                    : method === "onsite"
                      ? "确认领取并核销"
                      : "保存交付并完成"}
              </button>
            </div>
          )}
        </section>
      </div>
      {confirming && (
        <section className="claim-confirmation" aria-label="交付核对">
          <div className="fulfillment-section-heading">
            <h4>资料已更新，请重新核对</h4>
            <span>{deliveryNames[method]}</span>
          </div>
          <p>
            {record.campaign_name} · {record.prize_name}
          </p>
          <p className="claim-confirmation-id">获奖记录编号：{record.id}</p>
          <ClaimValues prize={p} values={f.values} />
          <p className="claim-confirmation-delivery">
            {method === "shipping"
              ? `物流公司：${delivery.carrier}\n物流单号：${delivery.tracking_number}`
              : method === "online"
                ? `交付内容：${delivery.content}`
                : "请确认奖品已交给当前获奖记录对应的用户。"}
          </p>
          <p className="claim-confirmation-warning">
            完成后用户不能修改领奖资料，此操作不可撤销。
          </p>
          <div className="claim-confirmation-actions">
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirming(false)}
            >
              返回修改
            </button>
            <button
              type="button"
              className="claim-primary"
              disabled={busy}
              onClick={() => act("complete")}
            >
              {busy ? "正在确认…" : "确认本次交付"}
            </button>
          </div>
        </section>
      )}
      {error && (
        <p className="fulfillment-error" role="alert">
          {error}
        </p>
      )}
      <section className="fulfillment-history" aria-label="操作记录">
        <div className="fulfillment-section-heading">
          <h4>操作记录</h4>
          <span>{f.history?.length || 0} 条</span>
        </div>
        {!f.history?.length && (
          <p className="fulfillment-empty">暂时没有操作记录。</p>
        )}
        <ol>
          {f.history?.map((event, i) => (
            <li key={i}>
              <div className="fulfillment-event-title">
                <strong>
                  {{
                    submit: "提交资料",
                    return: "退回补充",
                    complete: "完成交付",
                    correct: "更正交付",
                  }[event.action] || event.action}
                </strong>
                <time>{date(event.at)}</time>
                <span title={event.actor}>
                  {event.actor === "admin" ? "主办方" : "获奖用户"}
                </span>
              </div>
              {event.reason && <p>{event.reason}</p>}
              {event.delivery && (
                <p>
                  {[
                    event.delivery.carrier,
                    event.delivery.tracking_number,
                    event.delivery.content,
                  ]
                    .filter(Boolean)
                    .join(" / ")}
                </p>
              )}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
