export type FailureKind = "http" | "timeout" | "parse" | "network" | "unknown";

// 仅传递稳定分类，不复制可能含 Cookie、签名 URL 或 HTML 的上游 message。
export function describeFailure(
  error: unknown,
  depth = 0,
): {
  kind: FailureKind;
  upstreamStatus?: number;
} {
  const value = error as {
    response?: { status?: number };
    code?: string;
    message?: string;
    cause?: unknown;
  };
  const status = value?.response?.status;
  if (typeof status === "number" && Number.isInteger(status) && status >= 400 && status <= 599) {
    return { kind: "http", upstreamStatus: status };
  }
  if (["ECONNABORTED", "ETIMEDOUT"].includes(value?.code ?? "")) return { kind: "timeout" };
  if (
    error instanceof SyntaxError ||
    /No (?:room )?match found in HTML|userHTML页面没有正常加载|需要验证码|No room data/.test(
      value?.message ?? "",
    )
  ) {
    return { kind: "parse" };
  }
  if (
    [
      "ECONNRESET",
      "ECONNREFUSED",
      "ENOTFOUND",
      "EAI_AGAIN",
      "ERR_NETWORK",
      "EHOSTUNREACH",
      "ENETUNREACH",
      "EPIPE",
      "ERR_FR_TOO_MANY_REDIRECTS",
    ].includes(value?.code ?? "")
  ) {
    return { kind: "network" };
  }
  if (value?.cause !== undefined && value.cause !== error && depth < 3) {
    return describeFailure(value.cause, depth + 1);
  }
  return { kind: "unknown" };
}

function formatBalanceMessage(
  code: "BGO_BALANCE_COOLDOWN" | "BGO_BALANCE_BUSY" | "BGO_BALANCE_UPSTREAM",
  details: {
    api?: string;
    kind?: FailureKind;
    upstreamStatus?: number;
  },
): string {
  const base = {
    BGO_BALANCE_COOLDOWN: "所有可用的抖音 API 端点正在冷却",
    BGO_BALANCE_BUSY: "抖音 API 端点正在恢复探测，请稍后重试",
    BGO_BALANCE_UPSTREAM: "抖音上游查询失败",
  }[code];
  if (code !== "BGO_BALANCE_UPSTREAM") return base;
  const parts = [
    details.api,
    details.kind
      ? details.upstreamStatus !== undefined
        ? `${details.kind} ${details.upstreamStatus}`
        : details.kind
      : undefined,
  ].filter(Boolean);
  return parts.length > 0 ? `${base}（${parts.join("/")}）` : base;
}

export class BalanceError extends Error {
  constructor(
    public readonly code: "BGO_BALANCE_COOLDOWN" | "BGO_BALANCE_BUSY" | "BGO_BALANCE_UPSTREAM",
    public readonly details: {
      api?: string;
      kind?: FailureKind;
      upstreamStatus?: number;
      retryAt?: string;
    } = {},
  ) {
    super(formatBalanceMessage(code, details));
    this.name = "BalanceError";
  }
}
