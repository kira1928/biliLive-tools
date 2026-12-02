import type { Context } from "koa";
import {
  BalanceError,
  describeFailure,
} from "@bililive-tools/douyin-recorder/loadBalancer/errors.js";

// 为 Go 的 15 秒 HTTP 超时预留响应时间，预算覆盖全部端点回退和实际上游请求。
export const bgoRequestTimeout = 12_000;

export function parseBgoRoomId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "." || trimmed === ".." || !/^[A-Za-z0-9_.-]{1,64}$/.test(trimmed)) {
    return null;
  }
  return trimmed;
}

export function parseBgoUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export async function bgoRequest<T>(ctx: Context, request: (signal: AbortSignal) => Promise<T>) {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException("抖音查询超时", "TimeoutError"));
  }, bgoRequestTimeout);
  const onClose = () => {
    if (!ctx.res.writableEnded) controller.abort(new DOMException("调用方已断开", "AbortError"));
  };
  ctx.res.once("close", onClose);
  try {
    const result = await request(controller.signal);
    controller.signal.throwIfAborted();
    ctx.body = result;
  } catch (error) {
    if (controller.signal.aborted) {
      const timedOut = controller.signal.reason?.name === "TimeoutError";
      const code = timedOut ? "BGO_REQUEST_TIMEOUT" : "BGO_REQUEST_CANCELED";
      ctx.status = timedOut ? 504 : 408;
      ctx.body = {
        code,
        error: timedOut ? "抖音查询超时" : "调用方已取消查询",
      };
      console.warn("BGO 抖音查询中止", {
        path: ctx.path,
        status: ctx.status,
        code,
      });
    } else if (error instanceof BalanceError) {
      ctx.status = error.code === "BGO_BALANCE_UPSTREAM" ? 502 : 503;
      ctx.body = { code: error.code, error: error.message, ...error.details };
      if (ctx.status === 503) {
        const delay = error.details.retryAt
          ? Math.max(1, Math.ceil((Date.parse(error.details.retryAt) - Date.now()) / 1000))
          : 1;
        ctx.set("Retry-After", String(delay));
      }
    } else {
      const failure = describeFailure(error);
      ctx.status = 502;
      ctx.body = { code: "BGO_UPSTREAM", error: "抖音上游查询失败", ...failure };
      console.warn("BGO 抖音上游查询失败", {
        path: ctx.path,
        status: ctx.status,
        code: "BGO_UPSTREAM",
        errorName: error instanceof Error ? error.name : undefined,
        ...failure,
      });
    }
  } finally {
    clearTimeout(timer);
    ctx.res.off("close", onClose);
  }
}
