import { expect, it, vi } from "vitest";
import { getRoomInfo } from "../src/douyin_api.js";

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("axios", () => ({ default: { create: () => ({ get }) } }));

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

it("webHTML 页面中 roomInfo 缺失时不抛空指针异常", async () => {
  const payload = JSON.stringify({ state: { roomStore: {}, streamStore: {} } }).replace(
    /"/g,
    '\\"',
  );
  get.mockResolvedValue({
    data: `self.__pace_f.push([1,"${payload}]\\n"])`,
  });
  await expect(getRoomInfo("123", { api: "webHTML", auth: "cookie" })).resolves.toMatchObject({
    living: false,
    isLiveRadio: false,
    roomId: "123",
    streams: [],
    sources: [],
  });
});
