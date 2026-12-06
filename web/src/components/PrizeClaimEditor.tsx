import { useId } from "react";
import { ChevronDown, Mail, MapPin, Plus, Trash2, Truck } from "lucide-react";
import type { ClaimField, Prize } from "../api";
import "./prize-claims.css";

// Build on the admin's coral/slate palette: selection uses fill, fields use a
// steady two-column rhythm, and keyboard focus stays visible without a ring.
const methods = [
  {
    value: "shipping",
    label: "快递",
    hint: "填写物流信息完成交付",
    Icon: Truck,
  },
  {
    value: "online",
    label: "线上交付",
    hint: "发送兑换码、链接等内容",
    Icon: Mail,
  },
  {
    value: "onsite",
    label: "现场领取",
    hint: "用户到场后核对并核销",
    Icon: MapPin,
  },
] as const;
const fieldTypes = [
  ["text", "单行文本"],
  ["textarea", "多行文本"],
  ["phone", "手机号"],
  ["email", "邮箱"],
  ["address", "收货地址"],
];
let nextClaimFieldID = 0;

export function PrizeClaimEditor({
  prize,
  onChange,
}: {
  prize: Prize;
  onChange: (prize: Prize) => void;
}) {
  const groupID = useId();
  const fields = prize.claim_fields || [];
  const update = (index: number, patch: Partial<ClaimField>) =>
    onChange({
      ...prize,
      claim_fields: fields.map((f, i) =>
        i === index ? { ...f, ...patch } : f,
      ),
    });
  const addField = () =>
    onChange({
      ...prize,
      claim_fields: [
        ...fields,
        {
          id: `field_${Date.now().toString(36)}_${++nextClaimFieldID}`,
          label: "",
          type: "text",
          required: true,
        },
      ],
    });
  return (
    <div className="claim-editor">
      <fieldset className="claim-methods">
        <legend>交付方式</legend>
        <div className="claim-method-options">
          {methods.map(({ value, label, hint, Icon }) => (
            <label className="claim-method" key={value}>
              <input
                type="radio"
                name={`delivery-${groupID}`}
                aria-label={`交付方式：${label}`}
                value={value}
                checked={(prize.delivery_method || "onsite") === value}
                onChange={() => onChange({ ...prize, delivery_method: value })}
              />
              <span className="claim-method-icon">
                <Icon size={18} strokeWidth={1.7} aria-hidden="true" />
              </span>
              <span className="claim-method-copy">
                <strong>{label}</strong>
                <small>{hint}</small>
              </span>
              <span className="claim-method-dot" aria-hidden="true" />
            </label>
          ))}
        </div>
      </fieldset>
      <label className="claim-control claim-instructions-control">
        领奖说明{" "}
        <span className="claim-optional" aria-hidden="true">
          选填
        </span>
        <textarea
          maxLength={1200}
          value={prize.claim_instructions || ""}
          placeholder="例如：请填写可收件的地址，或说明现场领取地点与时间"
          onChange={(e) =>
            onChange({ ...prize, claim_instructions: e.target.value })
          }
        />
      </label>
      <section className="claim-fields-section" aria-label="领奖字段设置">
        <div className="claim-fields-heading">
          <div>
            <h4>
              领奖字段 <span>{fields.length}</span>
            </h4>
            <p>只收集交付这份奖品所需的信息。</p>
          </div>
          <button
            className="claim-add-field"
            type="button"
            disabled={fields.length >= 20}
            onClick={addField}
          >
            <Plus size={15} aria-hidden="true" />
            添加领奖字段
          </button>
        </div>
        {fields.length === 0 && (
          <div className="claim-fields-empty">
            <span className="claim-empty-mark" aria-hidden="true" />
            <p>
              无需提交资料
              <small>用户中奖后直接进入待交付，按需添加字段即可。</small>
            </p>
          </div>
        )}
        <div className="claim-field-list">
          {fields.map((field, index) => (
            <div className="claim-field-row" key={field.id}>
              <div className="claim-field-heading">
                <span className="claim-field-number">
                  字段 {String(index + 1).padStart(2, "0")}
                </span>
                <div className="claim-field-actions">
                  <label className="claim-required">
                    <input
                      type="checkbox"
                      checked={field.required}
                      onChange={(e) =>
                        update(index, { required: e.target.checked })
                      }
                    />
                    <span className="claim-required-track" aria-hidden="true" />
                    <span>必填</span>
                  </label>
                  <button
                    className="claim-delete-field"
                    type="button"
                    aria-label={`删除字段 ${index + 1}`}
                    title="删除字段"
                    onClick={() =>
                      onChange({
                        ...prize,
                        claim_fields: fields.filter((_, i) => i !== index),
                      })
                    }
                  >
                    <Trash2 size={15} aria-hidden="true" />
                  </button>
                </div>
              </div>
              <div className="claim-field-controls">
                <label className="claim-control">
                  字段名称
                  <input
                    required
                    maxLength={60}
                    value={field.label}
                    placeholder="例如：收货地址、联系邮箱"
                    onChange={(e) => update(index, { label: e.target.value })}
                  />
                </label>
                <label className="claim-control">
                  字段类型
                  <span className="claim-select-wrap">
                    <select
                      value={field.type}
                      onChange={(e) =>
                        update(index, {
                          type: e.target.value as ClaimField["type"],
                        })
                      }
                    >
                      {fieldTypes.map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                    <ChevronDown size={15} aria-hidden="true" />
                  </span>
                </label>
                <label className="claim-control claim-field-hint">
                  填写提示{" "}
                  <span className="claim-optional" aria-hidden="true">
                    选填
                  </span>
                  <input
                    maxLength={150}
                    value={field.hint || ""}
                    placeholder={
                      field.type === "address"
                        ? "例如：请填写详细门牌号，方便快递送达"
                        : "给用户一句简短的填写指引"
                    }
                    onChange={(e) => update(index, { hint: e.target.value })}
                  />
                </label>
              </div>
            </div>
          ))}
        </div>
        <p className="claim-schema-note">
          活动发布后，领奖字段和交付方式将锁定。
        </p>
      </section>
    </div>
  );
}
