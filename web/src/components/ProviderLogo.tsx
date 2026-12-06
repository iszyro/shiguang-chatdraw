import "./provider-logo.css";
export function ProviderLogo({ id, size = 24 }: { id: string; size?: number }) {
  return (
    <span
      className="provider-logo"
      data-provider={id}
      style={{ width: size, height: size }}
    >
      <img
        src={`/brands/${id === "deepseek" ? "deepseek" : "openai"}.svg`}
        width={size}
        height={size}
        alt=""
        aria-hidden="true"
      />
    </span>
  );
}
