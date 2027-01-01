// B站直播取流
//
// 端点是 B站网页播放器自己调用的公开接口（api.live.bilibili.com）。以下端点
// 2027-01 实测未登录可用（需按浏览器样式带全请求头）：
//   1. room/v1/Room/room_init        短号/长号 → 真实 room_id、live_status、uid
//   2. room/v1/Room/get_info         标题、封面、分区、live_status
//   3. live_user/v1/Master/info      主播昵称
//   4. xlive/web-room/v2/index/getRoomPlayInfo  取流地址 + 清晰度档位
// 注意：
//   • 风控：请求头要带 accept / accept-language / origin 等（浏览器样式），否则 -352。
//     getInfoByRoom、second/getList 等接口风控更严，这里不使用。
//   • 清晰度 qn：80 流畅 / 150 高清 / 250 全高清 / 400 蓝光 / 10000 原画 / 20000 4K /
//     30000 杜比（以返回的 qn_desc ∩ accept_qn 为准）。原画、4K、杜比需要登录
//     Cookie —— 用观众自己的 SESSDATA（在插件设置里填写，仅存本机钥匙串）。
//   • B站对非官方接口态度严厉（bilibili-API-collect 仓库 2026-01 因律师函关停），
//     这里只做"观众本来就免费可看"的公开直播，不绕过登录。

import { BROWSER_UA, sortQualities, type Quality, type RoomDetail, type StreamUrl } from './types';

const API = 'https://api.live.bilibili.com';
const WEB_HEADERS = {
  'user-agent': BROWSER_UA,
  referer: 'https://live.bilibili.com/',
  origin: 'https://live.bilibili.com',
  accept: 'application/json, text/plain, */*',
  'accept-language': 'zh-CN,zh;q=0.9',
};

async function getJson(url: string, sessdata?: string): Promise<any> {
  const cookie = sessdata ? `SESSDATA=${sessdata}` : undefined;
  const res = await fetch(url, cookie ? { headers: { ...WEB_HEADERS, cookie } } : { headers: WEB_HEADERS });
  const json: any = await res.json();
  if (json.code !== 0) throw new Error(String(json.message ?? `code ${json.code}`));
  return json;
}

interface BiliRoom {
  roomId: string;
  uid?: string;
}

async function roomOf(input: string): Promise<BiliRoom> {
  const json = await getJson(`${API}/room/v1/Room/room_init?id=${encodeURIComponent(input)}`);
  return { roomId: String(json.data.room_id), uid: json.data.uid ? String(json.data.uid) : undefined };
}

const FALLBACK_QN_LABEL: Record<number, string> = {
  30000: '杜比',
  20000: '4K',
  15000: '2K',
  10000: '原画',
  400: '蓝光',
  250: '超清',
  150: '高清',
  80: '流畅',
};

function collectQualities(playurl: any): Quality[] {
  const descs: { qn: number; desc: string }[] = playurl?.g_qn_desc ?? playurl?.qn_desc ?? [];
  const accept = new Set<number>();
  for (const stream of playurl?.stream ?? []) {
    for (const format of stream.format ?? []) {
      for (const codec of format.codec ?? []) {
        for (const qn of codec.accept_qn ?? []) {
          if (typeof qn === 'number') accept.add(qn);
        }
      }
    }
  }
  if (descs.length) {
    return descs
      .filter((x) => !accept.size || accept.has(x.qn))
      .map((x) => ({ id: String(x.qn), label: String(x.desc) }));
  }
  return [...accept].map((qn) => ({ id: String(qn), label: FALLBACK_QN_LABEL[qn] ?? String(qn) }));
}

function buildBiliUrl(codec: any): string | undefined {
  const base = codec?.base_url;
  if (!base) return undefined;
  const candidates: { host?: string; extra?: string }[] =
    Array.isArray(codec.url_info) && codec.url_info.length
      ? codec.url_info
      : codec.host
        ? [{ host: codec.host, extra: codec.extra ?? '' }]
        : [];
  if (!candidates.length) return undefined;

  // 优先挑在 mediaHosts 白名单内的标准 bilivideo 线路，避开 PCDN / mcdn 节点
  const picked =
    candidates.find(
      (u) =>
        u.host &&
        /\.(?:bilivideo\.(?:com|cn)|hdslb\.com|hdslive\.com)(?:[:/]|$)/i.test(u.host) &&
        !/mcdn/i.test(u.host),
    ) ??
    candidates.find((u) => u.host && !/mcdn|szbdyd/i.test(u.host)) ??
    candidates.find((u) => Boolean(u.host));
  if (!picked?.host) return undefined;

  const rawHost = String(picked.host).trim().replace(/\/+$/, '');
  const origin = /^https?:\/\//i.test(rawHost) ? rawHost.replace(/^http:/i, 'https:') : `https://${rawHost}`;
  const extra = String(picked.extra ?? '').replace(/^\?/, '');
  const joiner = !extra ? '' : base.includes('?') ? (base.endsWith('?') || base.endsWith('&') ? '' : '&') : '?';
  return `${origin}${base}${joiner}${extra}`;
}

function pickStream(playurl: any, qualityId: string, prefer: 'flv' | 'hls' = 'flv'): StreamUrl | undefined {
  const wantedQn = Number(qualityId) || 0;
  const protoOrder = prefer === 'hls' ? ['http_hls', 'http_stream'] : ['http_stream', 'http_hls'];
  const fmtRank = (name: string) => (name === 'flv' ? 0 : name === 'ts' ? 1 : name === 'fmp4' ? 2 : 3);

  for (const proto of protoOrder) {
    const streams = (playurl?.stream ?? []).filter((s: any) => s.protocol_name === proto);
    const entries: { codec: any; url: string; rank: number; qn: number }[] = [];
    for (const stream of streams) {
      for (const format of stream.format ?? []) {
        const rank = fmtRank(String(format.format_name ?? ''));
        for (const codec of format.codec ?? []) {
          const url = buildBiliUrl(codec);
          if (!url) continue;
          entries.push({ codec, url, rank, qn: Number(codec.current_qn ?? 0) || 0 });
        }
      }
    }
    if (!entries.length) continue;
    entries.sort((a, b) => {
      if (wantedQn > 0) {
        const ma = a.qn === wantedQn ? 0 : 1;
        const mb = b.qn === wantedQn ? 0 : 1;
        if (ma !== mb) return ma - mb;
      }
      if (b.qn !== a.qn) return b.qn - a.qn;
      return a.rank - b.rank;
    });
    const best = entries[0];
    return {
      url: best.url,
      headers: { 'user-agent': BROWSER_UA, referer: 'https://live.bilibili.com/' },
      quality: String(best.codec.current_qn ?? ''),
    };
  }
  return undefined;
}

interface BiliLoad {
  detail: RoomDetail;
  stream?: StreamUrl;
}

async function biliLoad(
  input: string,
  qualityId: string,
  sessdata?: string,
  format: 'flv' | 'hls' = 'flv',
): Promise<BiliLoad> {
  const { roomId, uid } = await roomOf(input);
  const info = await getJson(`${API}/room/v1/Room/get_info?room_id=${roomId}`, sessdata);
  const d = info.data ?? {};
  const live = Number(d.live_status) === 1;

  let streamer = '';
  if (uid) {
    try {
      const master = await getJson(`${API}/live_user/v1/Master/info?uid=${uid}`, sessdata);
      streamer = String(master?.data?.info?.uname ?? '');
    } catch {
      // 主播名拿不到不影响播放
    }
  }

  let qualities: Quality[] = [];
  let stream: StreamUrl | undefined;
  if (live) {
    try {
      const play = await getJson(
        `${API}/xlive/web-room/v2/index/getRoomPlayInfo?room_id=${roomId}&protocol=0,1&format=0,1,2&codec=0,1&qn=${encodeURIComponent(qualityId)}&platform=web&ptype=8`,
        sessdata,
      );
      const playurl = play?.data?.playurl_info?.playurl;
      qualities = collectQualities(playurl);
      stream = pickStream(playurl, qualityId, format);
    } catch (e) {
      // 房间在播但取流被拒：仅在观众明确选了清晰度时抛错，否则只给详情
      if (qualityId !== '0') throw e;
    }
  }

  const cover = d.cover || d.keyframe;
  return {
    detail: {
      platform: 'bili',
      roomId,
      title: String(d.title ?? ''),
      streamer,
      cover: cover ? String(cover).replace(/^http:/, 'https:') : undefined,
      category: [d.parent_area_name, d.area_name].filter(Boolean).map(String).join(' · ') || undefined,
      live,
      qualities: sortQualities('bili', qualities),
    },
    stream,
  };
}

export interface PlayResult {
  stream: StreamUrl;
  detail: RoomDetail;
}

/** 一次解析同时拿到详情 + 指定清晰度（qn）的播放地址 */
export async function biliPlay(
  input: string,
  qualityId = '0',
  sessdata?: string,
  format: 'flv' | 'hls' = 'flv',
): Promise<PlayResult> {
  const { detail, stream } = await biliLoad(input, qualityId, sessdata, format);
  if (!stream) throw new Error(detail.live ? '返回里没有可用直播流' : '房间未开播');
  return { stream, detail };
}

/** 房间详情 + 可用清晰度档位 */
export async function biliDetail(input: string, sessdata?: string): Promise<RoomDetail> {
  return (await biliLoad(input, '0', sessdata)).detail;
}

/** 只取播放地址 */
export async function biliStream(
  input: string,
  qualityId = '0',
  sessdata?: string,
  format: 'flv' | 'hls' = 'flv',
): Promise<StreamUrl> {
  const { stream, detail } = await biliLoad(input, qualityId, sessdata, format);
  if (!stream) throw new Error(detail.live ? '返回里没有可用直播流' : '房间未开播');
  return stream;
}
