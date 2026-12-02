import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getRoomInfo, parseUser, resolveShortURL } from "../src/douyin_api.js";
import { describeFailure } from "../src/loadBalancer/errors.js";

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("axios", () => ({ default: { create: () => ({ get }) } }));
vi.mock("../src/sign.js", () => ({
  ABogus: class {
    generateAbogus() {
      return ["query", "", "ua"];
    }
  },
}));

beforeEach(() => {
  get.mockReset();
});
afterEach(() => {
  vi.restoreAllMocks();
});

it.each(["web", "webHTML", "mobile", "userHTML"] as const)(
  "%s 请求使用可取消的实际传输",
  async (api) => {
    const controller = new AbortController();
    let stopped = false;
    get.mockImplementationOnce(
      (_url, options) =>
        new Promise((_, reject) => {
          expect(options.signal).toBe(controller.signal);
          options.signal.addEventListener(
            "abort",
            () => {
              stopped = true;
              reject(options.signal.reason);
            },
            { once: true },
          );
        }),
    );
    const call = getRoomInfo("123", { api, uid: "uid", auth: "cookie", signal: controller.signal });
    controller.abort();
    await expect(call).rejects.toBe(controller.signal.reason);
    expect(stopped).toBe(true);
    expect(get).toHaveBeenCalledTimes(1);
  },
);

it("获取匿名 Cookie 的预请求也可取消", async () => {
  const controller = new AbortController();
  get.mockImplementationOnce(
    (_url, options) =>
      new Promise((_, reject) => {
        expect(options.signal).toBe(controller.signal);
        options.signal.addEventListener("abort", () => reject(options.signal.reason), {
          once: true,
        });
      }),
  );
  const call = getRoomInfo("123", { api: "web", signal: controller.signal });
  controller.abort();
  await expect(call).rejects.toBe(controller.signal.reason);
  expect(get).toHaveBeenCalledTimes(1);
});

it("nonce 成功后用户页请求继续使用同一个取消信号", async () => {
  const signal = new AbortController().signal;
  get.mockResolvedValueOnce({ headers: { "set-cookie": ["__ac_nonce=test"] } });
  get.mockRejectedValueOnce(new Error("No match found in HTML"));
  await expect(
    getRoomInfo("123", { api: "userHTML", uid: "uid", auth: "cookie", signal }),
  ).rejects.toThrow();
  expect(get).toHaveBeenCalledTimes(2);
  for (const [, options] of get.mock.calls) expect(options.signal).toBe(signal);
});

it("resolveShortURL 与 parseUser 正确传递取消信号", async () => {
  const shortController = new AbortController();
  get.mockImplementationOnce(
    (_url, options) =>
      new Promise((_, reject) => {
        expect(options.signal).toBe(shortController.signal);
        options.signal.addEventListener("abort", () => reject(options.signal.reason), {
          once: true,
        });
      }),
  );
  const shortCall = resolveShortURL("https://v.douyin.com/test/", shortController.signal);
  shortController.abort();
  await expect(shortCall).rejects.toBe(shortController.signal.reason);

  const userController = new AbortController();
  get.mockImplementationOnce(
    (_url, options) =>
      new Promise((_, reject) => {
        expect(options.signal).toBe(userController.signal);
        if (options.signal.aborted) {
          reject(options.signal.reason);
          return;
        }
        options.signal.addEventListener("abort", () => reject(options.signal.reason), {
          once: true,
        });
      }),
  );
  const userCall = parseUser("https://www.douyin.com/user/test", userController.signal);
  await vi.waitFor(() => expect(get).toHaveBeenCalledTimes(2));
  userController.abort();
  await expect(userCall).rejects.toBe(userController.signal.reason);
});

it.each([
  [new SyntaxError("secret HTML"), { kind: "parse" }],
  [new Error("No match found in HTML"), { kind: "parse" }],
  [new Error("No room match found in HTML"), { kind: "parse" }],
  [new Error("userHTML页面没有正常加载"), { kind: "parse" }],
  [new Error("需要验证码，请在浏览器中打开链接获取"), { kind: "parse" }],
  [new Error("No room data, id 123"), { kind: "parse" }],
  [
    Object.assign(new Error("secret"), { response: { status: 444 } }),
    { kind: "http", upstreamStatus: 444 },
  ],
  [Object.assign(new Error("secret"), { response: { status: 302 } }), { kind: "unknown" }],
  [Object.assign(new Error("secret"), { response: { status: 600 } }), { kind: "unknown" }],
  [Object.assign(new Error("secret"), { code: "ECONNRESET" }), { kind: "network" }],
  [Object.assign(new Error("secret"), { code: "ENOTFOUND" }), { kind: "network" }],
  [Object.assign(new Error("secret"), { code: "EHOSTUNREACH" }), { kind: "network" }],
  [Object.assign(new Error("secret"), { code: "ECONNABORTED" }), { kind: "timeout" }],
  [Object.assign(new Error("secret"), { code: "ETIMEDOUT" }), { kind: "timeout" }],
  [
    new Error("解析抖音短链接失败: wrapped", {
      cause: Object.assign(new Error("secret"), { response: { status: 444 } }),
    }),
    { kind: "http", upstreamStatus: 444 },
  ],
  [new Error("secret"), { kind: "unknown" }],
  [undefined, { kind: "unknown" }],
])("只提取稳定错误分类：%s", (error, expected) => {
  expect(describeFailure(error)).toEqual(expected);
});
