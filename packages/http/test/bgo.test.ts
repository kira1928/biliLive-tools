import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import Koa from "koa";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getInfo: vi.fn(),
  getStream: vi.fn(),
  resolveChannelInfoFromURL: vi.fn(),
}));

vi.mock("@bililive-tools/douyin-recorder/stream.js", () => ({
  getInfo: mocks.getInfo,
  getStream: mocks.getStream,
}));
vi.mock("@bililive-tools/douyin-recorder/index.js", () => ({
  provider: { resolveChannelInfoFromURL: mocks.resolveChannelInfoFromURL },
}));

import router from "../src/routes/bgo.js";

// 使用真实 Koa 上下文和路由匹配，但不监听端口，也不访问直播平台。
async function request(path: string) {
  const app = new Koa();
  const req = new IncomingMessage(new Socket());
  req.method = "GET";
  req.url = path;
  const res = new ServerResponse(req);
  const ctx = app.createContext(req, res);
  await router.routes()(ctx, async () => {});
  return { status: ctx.status, body: ctx.body };
}

const liveInfo = {
  title: "直播标题",
  owner: "主播",
  living: true,
  roomId: "123456",
  uid: "987654",
  api: "web",
  avatar: "https://example.com/avatar.png",
};
const streamInfo = {
  ...liveInfo,
  currentStream: {
    name: "原画",
    source: "主线路",
    url: "https://example.com/live.flv?sign=a%2Bb&expire=123",
    onlyAudio: false,
  },
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getInfo.mockResolvedValue(liveInfo);
  mocks.getStream.mockResolvedValue(streamInfo);
});

describe("bgo 兼容接口", () => {
  describe("GET /bgo/channel-info", () => {
    it("透传 bgo ChannelInfo 所需字段，并解码直播间 URL", async () => {
      const channelInfo = {
        id: "123456",
        title: "直播标题",
        owner: "主播",
        avatar: "https://example.com/avatar.png",
        uid: "987654",
      };
      mocks.resolveChannelInfoFromURL.mockResolvedValue(channelInfo);
      const url = "https://live.douyin.com/123456?foo=a+b&bar=中文";
      expect(await request(`/bgo/channel-info?url=${encodeURIComponent(url)}`)).toEqual({
        status: 200,
        body: channelInfo,
      });
      expect(mocks.resolveChannelInfoFromURL).toHaveBeenCalledExactlyOnceWith(url, {
        signal: expect.any(AbortSignal),
      });
    });

    it("保留无法识别 URL 时的空响应", async () => {
      mocks.resolveChannelInfoFromURL.mockResolvedValue(null);
      expect(await request("/bgo/channel-info?url=invalid")).toEqual({
        status: 204,
        body: null,
      });
    });

    it.each(["", "url=", "url=a&url=b"])("缺失或非法 url 时返回 400：%s", async (query) => {
      expect(await request(`/bgo/channel-info?${query}`)).toEqual({
        status: 400,
        body: { error: "Invalid url" },
      });
      expect(mocks.resolveChannelInfoFromURL).not.toHaveBeenCalled();
    });

    it("解析异常返回 502 脱敏错误，不泄漏上游原文", async () => {
      mocks.resolveChannelInfoFromURL.mockRejectedValue(new Error("Cookie=secret"));
      expect(await request("/bgo/channel-info?url=https://live.douyin.com/123")).toEqual({
        status: 502,
        body: { code: "BGO_UPSTREAM", error: "抖音上游查询失败", kind: "unknown" },
      });
    });
  });

  describe("GET /bgo/live-info", () => {
    it.each([true, false])("返回 bgo 使用的标题、主播和开播状态：%s", async (living) => {
      mocks.getInfo.mockResolvedValue({ ...liveInfo, living });
      expect(await request("/bgo/live-info?platform=douyin&roomId=123456")).toEqual({
        status: 200,
        body: { title: liveInfo.title, owner: liveInfo.owner, living },
      });
      expect(mocks.getInfo).toHaveBeenCalledExactlyOnceWith("123456", {
        api: "balance",
        signal: expect.any(AbortSignal),
      });
    });
  });

  describe("GET /bgo/stream-info", () => {
    it("streams=1 一次查询返回各档位的 FLV、HLS 和音频标记，不依赖 dev", async () => {
      const url = streamInfo.currentStream.url;
      mocks.getStream.mockResolvedValue({
        ...streamInfo,
        streams: [
          { key: "origin", bitRate: 2048000, codec: "h264", resolution: "720x1270", fps: 30 },
        ],
        sources: [
          {
            streamMap: {
              origin: { main: { sdk_params: "invalid" } },
              md: { main: { sdk_params: JSON.stringify({ VCodec: "h264", vbitrate: 250000 }) } },
            },
            streams: [
              { quality: "origin", name: "原画", flv: url, hls: "https://test/live.m3u8" },
              { quality: "ao", name: "音频流", flv: "https://test/ao.flv?only_audio=1" },
              {
                quality: "real_origin",
                name: "真原画",
                flv: "https://test/ao.flv",
                roomResolution: "1088x1920",
              },
              { quality: "md", name: "未知", hls: "https://test/md.m3u8" },
              { quality: "other", name: "未知", flv: "invalid", hls: "" },
            ],
          },
        ],
      });
      const response = await request("/bgo/stream-info?platform=douyin&roomId=123456&streams=1");
      expect(response.status).toBe(200);
      expect(response.body).not.toHaveProperty("dev");
      expect(response.body).toMatchObject({
        stream: url,
        streams: [
          {
            quality: "origin",
            format: "flv",
            url,
            codec: "h264",
            bitRate: 2048000,
            resolution: "720x1270",
            fps: 30,
          },
          { quality: "origin", format: "hls", url: "https://test/live.m3u8" },
          { quality: "ao", format: "flv", onlyAudio: true },
          {
            quality: "real_origin",
            name: "真原画",
            format: "flv",
            url: "https://test/ao.flv",
            resolution: "1088x1920",
            onlyAudio: false,
          },
          { quality: "md", format: "hls", codec: "h264", bitRate: 250000 },
        ],
      });
      expect(mocks.getStream).toHaveBeenCalledTimes(1);
    });

    it("真原画有独立的分辨率时优先使用，纯音频不返回视频参数", async () => {
      mocks.getStream.mockResolvedValue({
        ...streamInfo,
        streams: [],
        sources: [
          {
            streamMap: {
              real_origin: { main: { sdk_params: JSON.stringify({ resolution: "1920x1080" }) } },
              ao: { main: { sdk_params: JSON.stringify({ resolution: "720x1280" }) } },
            },
            streams: [
              {
                quality: "real_origin",
                name: "真原画",
                hls: "https://test/real.m3u8",
                roomResolution: "1280x720",
              },
              { quality: "ao", name: "音频流", flv: "https://test/ao.flv?only_audio=1" },
            ],
          },
        ],
      });
      const { body } = await request("/bgo/stream-info?platform=douyin&roomId=123456&streams=1");
      expect(body.streams[0].resolution).toBe("1920x1080");
      expect(body.streams[1]).not.toHaveProperty("resolution");
    });

    it("保留扁平 stream 字段和完整播放 URL，并优先选择原画 FLV", async () => {
      expect(await request("/bgo/stream-info?platform=douyin&roomId=123456")).toEqual({
        status: 200,
        body: { stream: streamInfo.currentStream.url },
      });
      expect(mocks.getStream).toHaveBeenCalledExactlyOnceWith({
        signal: expect.any(AbortSignal),
        channelId: "123456",
        quality: 0,
        streamPriorities: [],
        sourcePriorities: [],
        formatPriorities: ["flv"],
      });
    });
  });

  describe.each([
    [
      "live-info",
      "getInfo",
      liveInfo,
      { title: liveInfo.title, owner: liveInfo.owner, living: true },
    ],
    ["stream-info", "getStream", streamInfo, { stream: streamInfo.currentStream.url }],
  ] as const)("GET /bgo/%s 公共行为", (route, mockName, rawInfo, publicInfo) => {
    it.each(["", "platform=bilibili", "platform=Douyin"])(
      "不支持或缺少平台时返回 400：%s",
      async (platform) => {
        expect(await request(`/bgo/${route}?roomId=123456&${platform}`)).toEqual({
          status: 400,
          body: { error: "Platform not supported" },
        });
        expect(mocks.getInfo).not.toHaveBeenCalled();
        expect(mocks.getStream).not.toHaveBeenCalled();
      },
    );

    it.each(["", "roomId=", "roomId=1&roomId=2", "roomId=a/b"])(
      "缺失或非法 roomId 时返回 400 且不触发查询：%s",
      async (roomQuery) => {
        expect(await request(`/bgo/${route}?platform=douyin&${roomQuery}`)).toEqual({
          status: 400,
          body: { error: "Invalid roomId" },
        });
        expect(mocks.getInfo).not.toHaveBeenCalled();
        expect(mocks.getStream).not.toHaveBeenCalled();
      },
    );

    it("允许抖音字母数字短号作为 roomId", async () => {
      expect(await request(`/bgo/${route}?platform=douyin&roomId=psycho187`)).toEqual({
        status: 200,
        body: publicInfo,
      });
    });

    it("上游异常返回 502 和脱敏错误结构", async () => {
      mocks[mockName].mockRejectedValue(new Error("上游请求失败"));
      expect(await request(`/bgo/${route}?platform=douyin&roomId=123456`)).toEqual({
        status: 502,
        body: { code: "BGO_UPSTREAM", error: "抖音上游查询失败", kind: "unknown" },
      });
    });

    // 旧接口按字符串真值判断，dev=false 和 dev=0 仍然开启调试信息。
    it.each(["1", "true", "false", "0"])("dev=%s 保留完整调试结构", async (dev) => {
      expect(await request(`/bgo/${route}?platform=douyin&roomId=123456&dev=${dev}`)).toEqual({
        status: 200,
        body: { ...publicInfo, dev: rawInfo },
      });
    });

    it.each(["", "&dev="])("未启用 dev 时不泄漏额外字段：%s", async (dev) => {
      expect(await request(`/bgo/${route}?platform=douyin&roomId=123456${dev}`)).toEqual({
        status: 200,
        body: publicInfo,
      });
    });
  });
});
