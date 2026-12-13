import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getRoomInfo } from "../src/douyin_api.js";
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

let fakeNow = Date.UTC(2026, 8, 25, 0, 0, 0);

beforeEach(() => {
  get.mockReset();
  // 每次前进超过 6 小时，隔离模块级 nonceCache 避免跨用例污染。
  fakeNow += 7 * 60 * 60 * 1000;
  vi.useFakeTimers();
  vi.setSystemTime(fakeNow);
});

afterEach(() => {
  vi.useRealTimers();
});

it("用户页正常下播且没有 room 时仍返回成功状态", async () => {
  get.mockResolvedValue({
    headers: { "set-cookie": ["__ac_nonce=test"] },
    data: "抖音号：test 主播已下播",
  });
  await expect(
    getRoomInfo("123", { api: "userHTML", uid: "uid", auth: "cookie" }),
  ).resolves.toMatchObject({
    living: false,
    isLiveRadio: false,
    roomId: "123",
    streams: [],
    sources: [],
  });
});

it("用户页异常未正常加载时抛 parse 类错误且不拼接整页 HTML", async () => {
  get.mockResolvedValueOnce({ headers: { "set-cookie": ["__ac_nonce=test"] } });
  get.mockResolvedValueOnce({ data: "<html>SECRET_HTML_PAYLOAD</html>" });
  const error = await getRoomInfo("123", { api: "userHTML", uid: "uid", auth: "cookie" }).catch(
    (e) => e,
  );
  expect(error).toBeInstanceOf(Error);
  expect(error.message).not.toContain("SECRET_HTML_PAYLOAD");
  expect(describeFailure(error)).toEqual({ kind: "parse" });
});

it("webHTML 页面中 roomInfo 缺失时抛 parse 类错误，不伪装为正常下播", async () => {
  const payload = JSON.stringify({ state: { roomStore: {}, streamStore: {} } }).replace(
    /"/g,
    '\\"',
  );
  get.mockResolvedValue({
    data: `self.__pace_f.push([1,"${payload}]\\n"])`,
  });
  const error = await getRoomInfo("123", { api: "webHTML", auth: "cookie" }).catch((e) => e);
  expect(error).toBeInstanceOf(Error);
  expect(describeFailure(error)).toEqual({ kind: "parse" });
});

it("webHTML 页面存在 roomInfo 但下播无流数据时正常返回未开播", async () => {
  const payload = JSON.stringify({
    state: {
      roomStore: { roomInfo: { room: { status: 4 }, anchor: { nickname: "主播A" } } },
      streamStore: {},
    },
  }).replace(/"/g, '\\"');
  get.mockResolvedValue({
    data: `self.__pace_f.push([1,"${payload}]\\n"])`,
  });
  await expect(getRoomInfo("123", { api: "webHTML", auth: "cookie" })).resolves.toMatchObject({
    living: false,
    isLiveRadio: false,
    owner: "主播A",
    roomId: "123",
    streams: [],
    sources: [],
  });
});

it("web 接口返回异常 status_code 时错误消息不泄漏 cookie", async () => {
  get.mockResolvedValue({
    data: { status_code: 4, data: { secret: "token" } },
  });
  const error = await getRoomInfo("123", { api: "web", auth: "ttwid=secret-cookie" }).catch(
    (e) => e,
  );
  expect(error).toBeInstanceOf(Error);
  expect(error.message).not.toContain("secret-cookie");
  expect(error.message).not.toContain("token");
});

it("getNonce 响应缺少 __ac_nonce 时不把默认 nonce 覆盖为 undefined", async () => {
  get.mockResolvedValueOnce({ headers: { "set-cookie": ["other=1"] } });
  get.mockResolvedValueOnce({ data: "抖音号：test 主播已下播" });
  await getRoomInfo("123", { api: "userHTML", uid: "uid" });
  expect(get).toHaveBeenCalledTimes(2);
  expect(get.mock.calls[1][1].headers.cookie).not.toContain("__ac_nonce=undefined");
});

it("从音频档派生真原画时只移除音频参数，保留签名及原始音频地址", async () => {
  const flv = "https://test/live.flv?only_audio=1&sign=a%2fb+1";
  const hls = "https://test/live.m3u8?sign=test&only_audio=1";
  const pull = {
    options: {
      qualities: [{ sdk_key: "origin", name: "原画", v_codec: "h264", v_bit_rate: 2048000 }],
    },
    stream_data: JSON.stringify({
      data: { ao: { main: { flv, hls } }, origin: { main: { flv: "https://test/origin.flv" } } },
    }),
  };
  get.mockResolvedValue({
    data: {
      status_code: 0,
      data: {
        room_status: 0,
        data: [
          {
            stream_url: {
              extra: { width: 1088, height: 1920 },
              live_core_sdk_data: { pull_data: pull },
            },
          },
        ],
      },
    },
  });

  const info = await getRoomInfo("123", { auth: "test" });
  expect(info.streams[0]).toMatchObject({ codec: "h264", bitRate: 2048000 });
  expect(info.sources[0].streams).toMatchObject([
    { quality: "origin" },
    { quality: "ao", flv, hls },
    {
      quality: "real_origin",
      roomResolution: "1088x1920",
      flv: "https://test/live.flv?sign=a%2fb+1",
      hls: "https://test/live.m3u8?sign=test",
    },
  ]);
});

it.each([
  undefined,
  { width: 720 },
  { width: 0, height: 1280 },
  { width: 1080, height: -1 },
  { width: 1.5, height: 1920 },
])("房间宽高缺失或无效时保留真原画地址，省略标称分辨率 %j", async (extra) => {
  const pull_data = {
    options: { qualities: [] },
    stream_data: JSON.stringify({
      data: { ao: { main: { flv: "https://test/live.flv?only_audio=1" } } },
    }),
  };
  get.mockResolvedValue({
    data: {
      status_code: 0,
      data: {
        room_status: 0,
        data: [{ stream_url: { extra, live_core_sdk_data: { pull_data } } }],
      },
    },
  });
  const info = await getRoomInfo("123", { auth: "test" });
  expect(info.sources[0].streams.find((s) => s.quality === "real_origin")).toEqual({
    quality: "real_origin",
    name: "真原画",
    flv: "https://test/live.flv",
  });
});
